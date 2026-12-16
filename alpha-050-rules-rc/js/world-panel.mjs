import { canonical } from '../../alpha-020-b06d2-rc/js/backup.js';
import { backupManifest, manifestPanel } from './backup-manifest.mjs';
import { PRESSURE_PATH, PRICES_PATH, PLACE_PATH, PRIVATE_PATH, currentLabel, normalizeMarket, normalizePressure,
    operationalCircles, pressureCommand } from './world-domain.mjs';
import { loadWorldBackup, makeWorldBackup, worldStore, WorldRevisionConflict } from './world-store.mjs';
import { node, control, field, input, select, actionForm, panel, priceView } from './prices-panel.mjs';

const entries=Object.entries;
const amount=inputEl=>inputEl.valueAsNumber;
const changeLabels={pressure:'Pressione',load:'Carico',capacity:'Capacità',state:'Stato'};
const changeValues={collapsed:'Crollata',active:'Attivo',failed:'Ceduto',absent:'Assente'};

function download(data,name) {
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=Object.assign(node('a'),{href:url,download:name});
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
}

export function createWorld({realm,canWrite,isSession}) {
    let pressure=normalizePressure(), market=normalizeMarket(), rev=0, marketRev=0, selected='';
    let pressureStore, marketStore, active=false, busy=false, feedback='', cleanups=[];
    let catalog=[],sharedPlace=null,sharedReady=false,pressureReady=false,marketReady=false;
    let retry;
    let priceState={};
    const manifests=new Map();

    function message(text){
        feedback=text;
        for(const box of document.querySelectorAll('[data-world-feedback]'))box.textContent=text;
    }
    function indicator(){
        const available=active&&pressureReady&&navigator.onLine;
        const here=available?pressure.places[pressure.current]:undefined;
        const fields={
            location:here?.label??(available?'Non impostata':'Non disponibile'),
            locationDetail:here?'Località corrente':available?'Seleziona la località della campagna.':active&&navigator.onLine?'Contesto locale in aggiornamento o non disponibile.':'Contesto locale non disponibile.',
            pressure:here?(here.pressure===null?'Crollata':here.pressure+' / 100'):'Non disponibile',
            pressureInfo:here?.pressure>100?'Valore oltre il riferimento di 100.':'',
            circles:here?String(operationalCircles(here)):'Non disponibili',
            circlesInfo:here?'Consulta il registro per capacità e carichi.':'',
        };
        for(const [key,value] of entries(fields)){
            const output=document.querySelector('[data-field="'+key+'"]');
            if(output)output.textContent=value;
        }
        const track=document.getElementById('pressure-track');
        if(track){
            track.hidden=here?.pressure==null;
            track.firstElementChild.style.width=Math.min(100,here?.pressure??0)+'%';
        }
    }
    function addContext(target){
        if(!target)return;
        if(!active||!pressureReady){target.replaceChildren();return;}
        const choose=select([['','Seleziona località'],...entries(pressure.places).map(([id,p])=>[id,p.label])],pressure.current);
        choose.required=true;
        const block=panel('Località della campagna',actionForm([field('Località corrente',choose)],
            'Conferma località',()=>change('current',choose.value),!canWrite()||Object.keys(pressure.places).length===0),
            keepSharing(()=>choose.value),
            sharingControls());
        target.replaceChildren(block);
    }
    function keepSharing(location){
        return control('Cambia località e mantieni l’etichetta condivisa',()=>{
            const id=location();
            if(!id||id===pressure.current||!sharedPlace)return;
            if(confirm('Mantenere l’etichetta già condivisa dopo il cambio di località?'))
                void change('current',id,{},sharedPlace);
        },!canWrite()||!sharedPlace);
    }
    function sharingControls(){
        const label=input('text',sharedPlace?.label??currentLabel(pressure),{required:true,maxLength:100});
        const currentId=pressure.current;
        const expected=rev;
        const locked=!canWrite()||!pressureReady||!sharedReady;
        async function share(value){
            if(currentId!==pressure.current||expected!==rev){render(true);return;}
            await write('pressure',state=>state,expected,value);
            render(true);
        }
        return panel('Località condivisa con i Player',node('p',sharedReady?(sharedPlace?.label??'Condivisione disattivata'):'Stato non disponibile.'),
            actionForm([field('Etichetta da condividere',label)],'Condividi etichetta',()=>{
                const text=label.value.trim();
                if(text)void share({label:text});
            },locked||!currentId),
            control('Condividi il nome effettivo',()=>share({label:currentLabel(pressure)}),locked||!currentId),
            control('Ritira la condivisione',()=>share(null),locked||!sharedPlace));
    }
    function render(force=false){
        indicator();
        addContext(document.getElementById('world-session'));
        const pp=document.getElementById('world-pressure');
        const mp=document.getElementById('world-market');
        const unavailable=target=>target.replaceChildren(node('p','Contenuti Master non disponibili.','muted'));
        if(pp){
            if(!active||!pressureReady)unavailable(pp);
            else if(force||!(pp.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select')))pressurePage(pp);
        }
        if(mp){
            if(!active||!marketReady)unavailable(mp);
            else if(force||!(mp.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select')))marketPage(mp);
        }
        const restore=document.getElementById('world-backup');
        if(restore)restore.replaceChildren(...(active&&pressureReady&&marketReady?[panel('Backup dei registri 0.5.0',backup('pressure'),backup('market'))]:[]));
    }
    function status(){
        const p=node('p',feedback,'work-notice');
        p.dataset.worldFeedback='';
        p.role='status';
        return p;
    }
    async function write(type,mutate,expected=type==='pressure'?rev:marketRev,shared,verify=false){
        const store=type==='pressure'?pressureStore:marketStore;
        if(!active||!store||!canWrite()||busy)return;
        busy=true;
        const current=()=>active&&store===(type==='pressure'?pressureStore:marketStore);
        try{
            const next=await store.write(expected,mutate,shared);
            if(!current())return;
            if(verify){
                const observed=await store.read();
                if(!current())return;
                if(observed.revision!==next.revision||canonical(observed.data)!==canonical(next.data))
                    throw Error('Ripristino da verificare. Il registro riletto è diverso dal risultato confermato.');
            }
            if(type==='pressure'&&next.revision>=rev){pressure=next.data;rev=next.revision;}
            if(type==='market'&&next.revision>=marketRev){market=next.data;marketRev=next.revision;}
            message(verify?'Ripristino verificato · revisione '+next.revision+'.':'Salvataggio confermato.');
            return true;
        }catch(error){
            if(current()){
                message(error.message||'Salvataggio non confermato.');
                if(error instanceof WorldRevisionConflict)return false;
            }
        }
        finally{if(current())busy=false;}
    }
    async function submitPressure(attempt){
        if(!active||!canWrite()||busy)return;
        retry=attempt;
        const result=await write('pressure',state=>pressureCommand(state,attempt.operation),attempt.revision,attempt.shared);
        if(retry!==attempt)return;
        if(result!==undefined)retry=undefined;
        render();
    }
    function change(kind,placeId,params={},shared){
        const signature=JSON.stringify([kind,placeId,params,shared]);
        if(retry?.signature===signature)return submitPressure(retry);
        const operation={kind,placeId,id:crypto.randomUUID(),at:Date.now(),...params};
        if(kind==='circle')operation.circleId=crypto.randomUUID();
        return submitPressure({operation,revision:rev,signature,shared});
    }
    function backup(type){
        const isPressure=type==='pressure';
        const title=isPressure?'Pressione Locale e Cerchi':'Prezzi di campagna';
        const normalizer=isPressure?normalizePressure:normalizeMarket;
        const box=node('details');
        box.open=true;
        box.append(node('summary',title),
            node('p',isPressure?'Località, Cerchi, Carico confinato e storico del registro privato.':
                'Prezzi e servizi del registro privato.','muted'));
        const getStore=()=>isPressure?pressureStore:marketStore;
        box.append(control('Esporta backup',async()=>{
            const store=getStore();
            try {
                const state=await store.read();
                const data=await makeWorldBackup(state.data,type,realm);
                if(!active||store!==getStore()||!box.isConnected)return;
                manifests.set(type,backupManifest(type,data));
                download(data,'nightmares-050-'+type+'.json');
                message('Download del registro richiesto.');
                render();
            } catch {
                if(active&&store===getStore())message('Esportazione non riuscita.');
            }
        },!canWrite()));
        const file=input('file','',{accept:'.json'});
        box.append(actionForm([field('Backup JSON',file)],'Ripristina backup',async()=>{
            const store=getStore();
            const expected=isPressure?rev:marketRev;
            try{
                if(!canWrite()||isSession())throw Error('Concludi la lobby o sessione prima del ripristino.');
                const selected=file.files[0];
                const data=await loadWorldBackup(selected,type,realm,normalizer);
                const manifest=backupManifest(type,JSON.parse(await selected.text()));
                if(!active||store!==getStore()||!box.isConnected)return;
                if(!canWrite()||isSession())throw Error('Concludi la lobby o sessione prima del ripristino.');
                manifests.set(type,manifest);
                if(!confirm('Sostituire solo il registro '+title+' con il backup verificato? Esporta prima lo stato attuale.')){
                    message('Ripristino annullato.');
                    render();
                    return;
                }
                await write(type,()=>data,expected,undefined,true);
                render();
            }catch(error){if(active&&store===getStore())message(error.message);}
        },!canWrite()||isSession()),status());
        if(manifests.has(type))box.append(manifestPanel(manifests.get(type)));
        return box;
    }
    function pressurePage(target){
        const choice=select([['','Seleziona località'],...entries(pressure.places).map(([id,p])=>[id,p.label])],selected||pressure.current);
        choice.onchange=()=>{selected=choice.value;pressurePage(target);};
        const item=pressure.places[choice.value];
        const locked=!canWrite();
        const label=input('text','',{required:true,maxLength:100});
        const addition=node('details');
        addition.append(node('summary','Registra un nuovo luogo'),
            actionForm([field('Nome nuovo luogo',label)],'Aggiungi luogo',()=>{
                selected=crypto.randomUUID();
                return change('add',selected,{label:label.value});
            },locked));
        const header=panel('Pressione Locale',field('Località',choice),addition,status());
        if(retry)header.append(control('Riprova l’ultima operazione',()=>submitPressure(retry),locked));
        target.replaceChildren(header);
        if(!Object.keys(pressure.places).length){
            const file=input('file','',{accept:'.json'});
            header.append(actionForm([field('Seed privato del registro',file)],'Importa seed',async()=>{
                const store=pressureStore;
                try {
                    const source=file.files[0];
                    if(!source || source.size>100000)throw Error('Scegli un seed JSON valido.');
                    const seed=JSON.parse(await source.text());
                    if(!active||store!==pressureStore)return;
                    if(seed.kind!=='nightmares-pressure-seed'||seed.version!==1)throw Error('Formato seed incompatibile.');
                    const state=normalizePressure(seed.data);
                    const first=Object.keys(state.places)[0];
                    if(!first || Object.values(state.places).some(p=>(p.pressure!==0&&p.pressure!==null)||
                        Object.values(p.circles).some(c=>c.load!==0||c.failed)))throw Error('Il seed contiene carichi non iniziali.');
                    if(confirm('Importare le località nel registro vuoto?')){
                        selected=state.current || first;
                        await change('seed',first,{state});
                    }
                }catch{if(active&&store===pressureStore)message('Seed del registro non valido o importazione non disponibile.');}
            },locked));
        }
        if(!item){header.append(node('p','Seleziona o registra una località.','muted'));return;}
        const local=panel(item.label,node('p',item.pressure===null?'Pressione crollata':item.pressure+' / 100','world-pressure-value'));
        const meter=node('meter',undefined,'world-meter');
        meter.min=0;meter.max=100;meter.value=Math.min(100,item.pressure??0);meter.hidden=item.pressure===null;
        meter.setAttribute('aria-label','Pressione Locale su 100');
        local.append(meter,control('Imposta come località corrente',()=>change('current',choice.value),locked||choice.value===pressure.current),
            keepSharing(()=>choice.value),sharingControls());
        const manual=input('number',item.pressure??'',{min:0,step:1,required:true});
        const manualPanel=node('details');
        manualPanel.append(node('summary','Modifiche manuali'),
            actionForm([field('Pressione Locale',manual)],'Salva Pressione',()=>change('pressure',choice.value,{amount:amount(manual)}),locked));
        {
            const note=input('text',item.note,{maxLength:500});
            manualPanel.append(actionForm([field('Annotazioni riservate',note)],'Salva nota',
                ()=>change('note',choice.value,{note:note.value}),locked));
        }
        local.append(manualPanel);
        const circles=node('div',undefined,'world-circles');
        let index=0;
        for(const [id,value] of entries(item.circles)){
            index++;
            const load=input('number',value.load,{min:0,max:value.capacity,step:1,required:true});
            const state=value.failed?'failed':value.load===value.capacity?'saturated':'active';
            const label={failed:'Ceduto',saturated:'Saturo',active:'Attivo'}[state];
            const section=node('article',undefined,'world-circle');
            section.dataset.state=state;
            section.classList.toggle('is-compromised',value.compromised);
            const statuses=node('div',undefined,'world-circle-statuses');
            statuses.append(node('span',label,'world-circle-status'));
            if(value.compromised)statuses.append(node('span','Compromesso','world-circle-status world-circle-warning'));

            const display=node('div',undefined,'world-ring');
            display.style.setProperty('--circle-load',`${value.load/value.capacity*100}%`);
            const scale=node('span',undefined,'world-circle-scale');
            scale.append(node('strong',value.load),node('span',' / '+value.capacity));
            display.append(scale,node('small','Carico confinato'));
            const remaining=node('p','Capacità residua ','world-circle-remaining');
            remaining.append(node('strong',value.capacity-value.load));
            const actions=node('details',undefined,'world-circle-actions');
            actions.append(node('summary','Gestisci Cerchio'),actionForm([field('Carico confinato',load)],
                'Aggiorna Carico',()=>change('load',choice.value,{circleId:id,amount:amount(load)}),locked||value.failed),
                control(value.failed?'Ripristina Cerchio':'Conferma cedimento',()=>{
                    if(confirm(value.failed?'Ripristinare il Cerchio?':'Confermare il cedimento e riversare il Carico confinato?'))
                        void change(value.failed?'restore':'fail',choice.value,{circleId:id});
                },locked));
            section.append(node('h4','Cerchio '+index),statuses,display,remaining,actions);
            circles.append(section);
        }
        const circleSection=node('section',undefined,'world-circle-section');
        circleSection.append(node('h3','Cerchi Abiurativi'),circles,
            node('p','La saturazione non comporta automaticamente il cedimento.','muted'));
        local.append(circleSection);
        const capacity=input('number','',{min:1,step:1,required:true});
        manualPanel.append(actionForm([field('Capacità massima nuovo Cerchio',capacity)],'Aggiungi Cerchio',
            ()=>change('circle',choice.value,{amount:amount(capacity)}),locked));
        const slot=input('number','',{min:0,step:1,required:true});
        const circle=select([['','Fuori Cerchio'],...entries(item.circles).map(([id,value],n)=>[id,value.failed?'':'Cerchio '+(n+1)])
            .filter(([,label])=>label)],'');
        const cast=actionForm([field('Livello slot',slot),field('Destinazione',circle)],'Registra esercizio magico',
            ()=>change('cast',choice.value,{circleId:circle.value,amount:amount(slot)}),locked);
        const history=node('details');
        history.append(node('summary','Storico del luogo'),...Object.values(pressure.history).filter(event=>event.place===choice.value)
            .sort((a,b)=>b.at-a.at).slice(0,60).map(event=>{
                const row=node('p',new Date(event.at).toLocaleString('it-IT')+
                ' · '+({current:'Località corrente',cast:'Esercizio magico',fail:'Cedimento',restore:'Ripristino',load:'Carico',
                    pressure:'Pressione',seed:'Importazione iniziale',circle:'Nuovo Cerchio',add:'Nuovo luogo',note:'Nota'}[event.kind]||event.kind)+
                ' · Ambiente '+event.ambient+' · Confinato '+event.confined+
                entries(event.changes??{}).map(([field,{before,after}])=>
                    ` · ${changeLabels[field]??field} ${changeValues[before]??before} → ${changeValues[after]??after}`).join(''));
                if(event.noteChange){
                    const {before,after}=event.noteChange;
                    row.append(node('span',`Prima: ${before||'Nota vuota'}\nDopo: ${after||'Nota vuota'}`,'world-note-change'));
                }
                return row;
            }));
        target.append(local,panel('Esercizio magico',cast,history));
    }
    function marketPage(target){
        priceView(target,{prices:catalog,view:priceState,records:market.entries,save:canWrite()?(async(id,value)=>{
            await write('market',data=>({entries:{...data.entries,[id]:value}}));
            render();
        }):null,status:status()});
    }
    function connect(cloud){
        for(const stop of cleanups)stop();
        cleanups=[];
        pressureStore=marketStore=undefined;
        manifests.clear();
        busy=false;retry=undefined;feedback='';
        active=Boolean(cloud);
        pressure=normalizePressure();market=normalizeMarket();rev=marketRev=0;selected='';priceState={};
        catalog=[];sharedPlace=null;sharedReady=pressureReady=marketReady=false;
        if(!active){render(true);return;}
        pressureStore=worldStore(PRESSURE_PATH,normalizePressure,cloud);
        marketStore=worldStore(PRICES_PATH,normalizeMarket,cloud);
        const current=pressureStore;
        const live=()=>current===pressureStore&&cloud.ready();
        cleanups.push(pressureStore.watch(next=>{if(live()&&next.revision>=rev){pressure=next.data;rev=next.revision;pressureReady=true;render();}},
            ()=>{if(live()){pressureReady=false;render(true);}}));
        let latestMarket;
        let catalogReady=false;
        function showMarket(){if(live()&&latestMarket&&catalogReady){market=latestMarket.data;marketRev=latestMarket.revision;marketReady=true;render();}}
        cleanups.push(marketStore.watch(next=>{if(!latestMarket||next.revision>=latestMarket.revision){latestMarket=next;showMarket();}},
            ()=>{if(live()){latestMarket=undefined;marketReady=false;render(true);}}));
        cloud.read(`${PRIVATE_PATH}/catalog`).then(rows=>{
            if(live()){catalog=entries(rows??{}).map(([id,row])=>({...row,id}));catalogReady=true;showMarket();}
        }).catch(()=>{if(live())render(true);});
        let placeGeneration=0;
        cleanups.push(cloud.watch(PLACE_PATH,async()=>{
            const ticket=++placeGeneration;
            try {
                const value=await cloud.read(PLACE_PATH);
                if(live()&&ticket===placeGeneration){sharedReady=true;sharedPlace=value;render(true);}
            } catch { if(live()&&ticket===placeGeneration){sharedReady=false;sharedPlace=null;render(true);} }
        }));
    }
    return {connect,render};
}
