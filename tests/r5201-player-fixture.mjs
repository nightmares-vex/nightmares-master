import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const content = readFileSync(new URL('../player-050-rules-rc/index.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const inline = content.match(/<script>([\s\S]*?)<\/script>/)[1];
const origin = 'http://127.0.0.1:8412';
const uid = 'local-test-wp1';
const pgA = 'pg-wp1-a';
const pgB = 'pg-wp1-b';
const duellante = 'duellante';
const ombra = 'ombra-danzante';
const scope = pg => 'twotn-player-personal-document:g3:preview:pg:' + uid + ':' + pg;
const plain = x => JSON.parse(JSON.stringify(x));

class Storage {
    values = new Map();
    getItem(key) { return this.values.get(key) ?? null; }
    setItem(key, value) {
        const failure = this.failNext;
        this.failNext = null;
        if (failure === 'before') throw Error('Simulated write interruption');
        this.values.set(key, value);
        if (failure === 'after') throw Error('Simulated interruption after write');
    }
}

class Fields {
    constructor(form) { this.fields = form.fields; }
    get(key) {
        const value = this.fields[key];
        return Array.isArray(value) ? value[0] ?? null : value ?? null;
    }
    getAll(key) {
        const value = this.fields[key];
        return Array.isArray(value) ? value : value === undefined ? [] : [value];
    }
    has(key) { return this.get(key) !== null; }
}

function harness(storage = new Storage(), source = inline) {
    const listeners = new Map();
    const elements = new Map();
    const downloads = [];
    const dynamic = new Map();
    let form = null;
    let input = null;
    let modal = null;
    let toast = '';
    function element() {
        return { innerHTML:'', hidden:false, textContent:'', dataset:{}, style:{setProperty() {}},
            addEventListener() {}, scrollIntoView() {}, querySelector(){return null;}, querySelectorAll(){return [];},
            classList:{toggle() {},add() {},remove() {}} };
    }

    function control(key) {
        return {
            get value(){return form.fields[key]??'';},
            set value(value){form.fields[key]=String(value);}
        };
    }
    function mount(html,group) {
        for(const key of dynamic.get(group)??[])delete form.fields[key];
        const keys=[];
        for(const [,input,select,body] of html.matchAll(/<input\b([^>]*)>|<select\b([^>]*)>([\s\S]*?)<\/select>/g)){
            const attrs=input??select;
            const key=attrs.match(/\bname="([^"]+)"/)?.[1];
            if(!key)continue;
            keys.push(key);
            if(select!==undefined){
                const options=[...body.matchAll(/<option\b([^>]*)>/g)].map(([,attrs])=>attrs);
                const picked=options.find(attrs=>/\bselected\b/.test(attrs))??options[0];
                form.fields[key]=picked?.match(/\bvalue="([^"]*)"/)?.[1]??'';
            }else if(!attrs.includes('type="checkbox"')||attrs.includes('checked')){
                form.fields[key]=attrs.match(/\bvalue="([^"]*)"/)?.[1]??'on';
            }
        }
        dynamic.set(group,keys);
    }
    function byId(id) {
        if (form?.id === id) return form;
        if (id.startsWith('f-') && form?.id==='levelForm') {
            const key = id.slice(2);
            return { get value() { return form.fields[key]; }, set value(value) { form.fields[key]=String(value); } };
        }

        if (!elements.has(id)) {
            const node=element();
            if(['levelDestinations','levelMagic','levelGuard'].includes(id)){
                let fragment='';
                Object.defineProperty(node,'innerHTML',{
                    get:()=>fragment,
                    set(value){fragment=value; if(form?.id==='levelForm')mount(value,id);}
                });
            }
            elements.set(id,node);
        }
        const item = elements.get(id);
        if (id === 'modalRoot') item.childElementCount = modal ? 1 : 0;
        return item;
    }
    const document = {
        getElementById:byId,

        querySelector(selector){
            if(selector.includes('.formerr'))return byId('formerr');
            const key=selector.match(/^#levelForm \[name="?([^"\]]+)"?\]$/)?.[1];
            return form?.id==='levelForm'&&key&&Object.hasOwn(form.fields,key)?control(key):null;
        },
        querySelectorAll(){return [];},
        documentElement:element(),
        createElement(tag){const node={click(){}}; if(tag==='input')input=node; return node;},
        addEventListener(name, callback){
            if(!listeners.has(name))listeners.set(name,[]);
            listeners.get(name).push(callback);
        },
        dispatchEvent(event){
            for(const callback of listeners.get(event.type)??[])callback(event);
        }
    };
    const close = () => {
        if(form)form.isConnected=false;
        form=null;
        modal=null;
        dynamic.clear();
    };
    const context=vm.createContext({
        document, localStorage:storage, FormData:Fields, TextEncoder, TextDecoder, Event, CustomEvent,
        structuredClone, setTimeout, clearTimeout, queueMicrotask,
        navigator:{onLine:true,locks:{request:(_key, action)=>Promise.resolve().then(action)}},
        location:new URL(origin+'/player-050-rules-rc/?preview=1'), crypto:{randomUUID},
        window:{scrollTo() {},addEventListener() {}}
    });
    context.driver={
        close,
        modal(title, html) {
            close();
            modal={title,html};
            const id=html.match(/<form id="([^"]+)"/)?.[1];
            if(id){
                form={id,fields:{},dataset:{},isConnected:true,checkValidity:()=>true,querySelector:()=>element()};
                form.elements=new Proxy({}, {get:(_,key)=>({checked:Object.hasOwn(form.fields,key)})});
                mount(html,'modal');
            }
        },
        toast(message){toast=message;},
        download(text){downloads.push(JSON.parse(text));}
    };
    const boot='restoreLocal();render();initOffline();';
    assert.equal(source.split(boot).length,2);
    vm.runInContext(source.replace(boot, '') + [
        'render=()=>{};',
        'modal=driver.modal;closeModal=driver.close;toast=driver.toast;downloadJSON=driver.download;',
        'globalThis.app={ get state(){return S},get key(){return KEY},get selection(){return personalCharacter},',
        'selectPersonal, profileDefault, profileHTML, submitForm,',
        'withPersonalLock, handleAction, firstDocument, blank,',
        'prepareCreation(){profileDraft=profileDefault();driver.modal("Crea personaggio",profileHTML(profileDraft))},',
        ...(source===inline?[
        'nextClasses, standardSaves, levelClassOptions, validateBackup, updateLevel, levelPresentationState,',
        'PRESTIGE, validClassLevels, openSettings, campaignLevelAvailable, prestigeGrants, magicProgress, magicDefaults, eligible, usableSlot, validSpellDraft, limit, magicView, castData, inspectRitual, observedRitual, runRitualStep, validMagicSteps, magicStepSchools, advanceLocalLevel, setupCast(draft){magicDraft=draft;driver.modal("Lancio sintetico",castForm(draft.key))},'
        ]:[]),
        '};'
    ].join('\n'), context);
    const app=context.app;
    return {
        app, storage, downloads, document,
        get form(){ return form; },
        get modal(){ return modal; },
        get toast(){ return toast; },
        get error(){return byId('formerr').textContent;},
        bind(pg,level,name='PG sintetico '+pg){app.selectPersonal({uid,character:{id:pg,name,level}});},
        seed(pg, level, extras={}, character={}){
            this.bind(pg,level);
            const profile={...plain(app.profileDefault()),player:'Giocatore sintetico',name:'PG sintetico '+pg,
                hp:22, fort:5,ref:2,will:2,classes:[{name:'Guerriero',level}],...character};
            const state=app.firstDocument({...app.blank(),profile,...extras});
            storage.setItem(scope(pg),JSON.stringify(state));
            app.selectPersonal({blocked:true});
            this.bind(pg,level);
            return plain(app.state);
        },
        reload(pg,level){
            const other=harness(storage);
            other.bind(pg,level);
            return other;
        },
        act(action, data={}) {return app.withPersonalLock(()=>app.handleAction({dataset:{act:action,...data}}));},
        async campaign(){
            const detail={...app.levelPresentationState(),current:()=>true};
            document.dispatchEvent(new CustomEvent('campaign-level-request',{detail}));
            return detail.result;
        },
        async submit(fields={}){
            assert.ok(form, 'Expected open form');
            Object.assign(form.fields,fields);
            const active=form;
            return app.withPersonalLock(()=> {if(active.isConnected)app.submitForm(active,new Fields(active));});
        },
        async grant(...ids){
            await this.act('prestigeSettings');
            assert.equal(form?.id,'prestigeForm');
            await this.submit({prestige:ids});
        },
        async advance(key,more={}, entry='settings'){
            if(entry==='campaign')assert.equal(await this.campaign(),true);
            else await this.act('level');
            assert.equal(form?.id,'levelForm');
            Object.assign(form.fields,{class:key,gain:'3'},more);
            app.updateLevel(true);
            await this.submit();
        },

        present(key,fields={}){
            assert.equal(form?.id,'levelForm');
            Object.assign(form.fields,{class:key,gain:'3'},fields);
            app.updateLevel(true);
        },
        change(name,value,type='change'){
            assert.ok(form,'Expected an open form');
            if(value===null)delete form.fields[name];
            else form.fields[name]=value;
            document.dispatchEvent({type,target:{name,id:'f-'+name,form,value:form.fields[name],checked:Object.hasOwn(form.fields,name)}});
        },
        async applyStep(id,fields,ritualKey=null){
            const form={id,fields};
            const action=()=>app.submitForm(form,new Fields(form));
            return ritualKey?app.runRitualStep(ritualKey,action):app.withPersonalLock(action);
        },
        async import(copy){
            await this.act('import');
            input.files=[{size:JSON.stringify(copy).length,arrayBuffer:async()=>new TextEncoder().encode(JSON.stringify(copy)).buffer}];
            await input.onchange();
            if(modal?.title==='Importa personaggio')await this.act('confirmImport');
        }
    };
}
const levels = h => plain(h.app.state.profile.classes);
const grants = h => plain(h.app.prestigeGrants());
const generation = h => h.app.state.personal.generation;

function profileFields(level=1,index=0) {
    return {player:'Giocatore sintetico',name:'PG sintetico',sex:'Maschio',alignment:'Neutrale',
        ['class'+index]:'Guerriero',['level'+index]:String(level),hp:'22',fort:'5',ref:'2',will:'2',
        ...Object.fromEntries(Array.from({length:6},(_,i)=>['attr'+i,'10']))};
}

export { Fields, inline, content, plain, harness, pgA, pgB, scope, profileFields, levels, grants, generation, duellante, ombra };
