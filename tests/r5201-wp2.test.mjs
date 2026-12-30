import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { evaluateRitualShare } from '../alpha-050-rules-rc/js/ritual-domain.mjs';
import { harness, pgA, pgB, scope, plain, levels, grants, profileFields, generation } from './r5201-player-fixture.mjs';

const wizard='Mago', cleric='Chierico', druid='Druido', assassin='assassino', blackguard='guardia-nera';
const white='mago-bianco-di-enndor', archmage='arcimago', mystic='cavaliere-mistico';
const theurge='teurgo-mistico', hierophant='gerofante', dragon='discepolo-dei-draghi';
const lore='maestro-del-sapere', trickster='mistificatore-arcano', thaum='taumaturgo';
const magic=h=>h.app.state.profile.magic;
const values=(h,key)=>[magic(h)[key].li,magic(h)[key].slot,h.app.limit(key)];
const base=(name,level)=>({name,level});
const step=(level,...targets)=>({level,targets});
function setup(spec,options={}){
    const h=harness();
    const attrs=options.attrs??[10,10,10,16,16,16];
    const classes=spec.map(([name,level])=>base(name,level));
    const total=classes.reduce((x,c)=>x+c.level,0);
    const profile={classes,attrs,magic:{}};
    for(const key of h.app.eligible(profile)){
        const {stage,liOnly}=h.app.magicProgress(profile,key);
        profile.magic[key]={...h.app.magicDefaults(key,stage,attrs,liOnly),...options.magic?.[key]};
    }
    h.seed(pgA,total,options.state??{},profile);
    return h;
}
async function open(h,cls,attrs={}){
    const target=h.app.state.profile.classes.reduce((sum,c)=>sum+c.level,0)+1;
    h.bind(pgA,target);
    await h.act('level');
    h.present(cls,attrs);
}
async function next(h,cls,targets=[],attrs={}){
    await open(h,cls,attrs);
    const fields=Object.fromEntries(targets.map((key,i)=>['magic-target-'+i,key]));
    if(targets.length)h.present(cls,fields);
    await h.submit();
}
function steps(h,id){return levels(h).find(c=>c.prestigeId===id)?.magicSteps??[];}
const html=(h,id)=>h.document.getElementById(id).innerHTML;

test('M02 · multiclasse Mago e Assassino, prima tradizione e tradizioni coesistenti',async()=>{
    const h=setup([['Guerriero',6]],{attrs:[10,10,10,14,10,10]});
    await next(h,wizard);
    assert.deepEqual(levels(h),[base('Guerriero',6),base(wizard,1)]);
    assert.deepEqual(values(h,wizard),[1,1,5]);
    assert.deepEqual(values(h.reload(pgA,7),wizard),[1,1,5]);
    const a=setup([['Ladro',6]],{attrs:[10,10,10,12,10,10]});
    await a.grant(assassin);
    await next(a,assassin);
    assert.deepEqual(Object.keys(magic(a)),[assassin]);
    assert.deepEqual(values(a,assassin),[1,1,2]);
    assert.match(a.app.magicView(),/Assassino/);
    await h.grant(assassin);
    await next(h,assassin);
    assert.deepEqual(Object.keys(magic(h)),[wizard,assassin]);
    assert.deepEqual(values(h,assassin),[1,1,3]);
});

test('M03 · Mago Bianco 10, Arcimago separato, limite 23 → 24 e ripresa ordinaria',async()=>{
    const h=setup([[wizard,5]],{attrs:[10,10,10,22,10,10],state:{load:3}});
    await h.grant(white);
    for(let i=1;i<=10;i++)await next(h,white);
    assert.deepEqual(values(h,wizard),[15,8,23]);
    assert.equal(h.app.state.load,3);
    assert.deepEqual(Object.keys(magic(h)),[wizard]);
    assert.deepEqual(steps(h,white),Array.from({length:10},(_,i)=>step(i+1,wizard)));
    assert.ok(!plain(h.app.levelClassOptions()).some(x=>Array.isArray(x)&&x[0]===archmage));
    await h.grant(white,archmage);
    await next(h,archmage);
    assert.deepEqual(values(h,wizard),[16,8,24]);
    assert.deepEqual(steps(h,archmage),[step(1,wizard)]);
    assert.deepEqual(levels(h).map(c=>c.level),[5,10,1]);
    const resumed=h.reload(pgA,16);
    await next(resumed,wizard);
    assert.deepEqual(values(resumed,wizard),[17,9,25]);
    assert.deepEqual(levels(resumed).map(c=>c.level),[6,10,1]);
});

test('M04 · tutte le complete, Cavaliere 1→2, cambi di destinazione e correzioni',async()=>{
    for(const id of [lore,trickster,thaum]){
        const h=setup([[wizard,3],[cleric,3]],{magic:{Mago:{li:5,slot:1,focus:2,leaves:4},Chierico:{anchor:false}}});
        await h.grant(id);
        await open(h,id);
        assert.match(html(h,'levelDestinations'),/Scegli la tradizione/);
        h.present(id,{'magic-target-0':wizard});
        assert.equal(Number(h.form.fields['li-Mago']),6);
        assert.equal(Number(h.form.fields['slot-Mago']),1);
        h.form.fields['li-Mago']='7';
        h.present(id,{'magic-target-0':cleric});
        assert.equal(Number(h.form.fields['li-Mago']),6);
        assert.equal(Number(h.form.fields['li-Chierico']),4);
        h.present(id,{'magic-target-0':wizard});
        assert.equal(Number(h.form.fields['li-Mago']),7);
        h.present(id,{'magic-target-0':cleric});
        await h.submit();
        assert.deepEqual(steps(h,id),[step(1,cleric)]);
        assert.deepEqual([magic(h).Mago.li,magic(h).Mago.slot,magic(h).Mago.focus,magic(h).Mago.leaves,magic(h).Chierico.li,magic(h).Chierico.anchor],[6,1,2,4,4,false]);
    }
    const h=setup([[wizard,3]]);
    await h.grant(mystic);
    await next(h,mystic);
    assert.equal(magic(h).Mago.li,3);
    assert.deepEqual(steps(h,mystic),[]);
    await next(h,mystic);
    assert.equal(magic(h).Mago.li,4);
    assert.deepEqual(steps(h,mystic),[step(2,wizard)]);
    const early=setup([[wizard,3]]);
    await early.grant(archmage);
    await open(early,archmage);
    assert.match(html(early,'levelDestinations'),/deroga concordata/);
    await early.submit();
    assert.deepEqual(steps(early,archmage),[step(1,wizard)]);
});

test('M05 · Teurgo atomico, destinazioni diverse, mancante, annullamento e ripresa',async()=>{
    const first=setup([[wizard,3],[cleric,3]],{state:{load:5}});
    await first.grant(theurge);
    await next(first,theurge);
    assert.deepEqual(levels(first).map(c=>c.level),[3,3,1]);
    assert.deepEqual([magic(first).Mago.li,magic(first).Chierico.li,first.app.state.load],[4,4,5]);
    const h=setup([[wizard,3],['Stregone',3],[cleric,3]],{state:{load:6}});
    await h.grant(theurge);
    await open(h,theurge);
    h.present(theurge,{'magic-target-0':wizard});
    await h.act('close');
    assert.deepEqual(steps(h,theurge),[]);
    await open(h,theurge);
    h.present(theurge,{'magic-target-0':wizard});
    const old=h.storage.getItem(scope(pgA));
    h.storage.failNext='before';
    await assert.rejects(h.submit(),/interruption/);
    assert.equal(h.storage.getItem(scope(pgA)),old);
    await h.submit();
    await next(h,theurge,['Stregone']);
    assert.deepEqual(steps(h,theurge),[step(1,wizard,cleric),step(2,'Stregone',cleric)]);
    assert.deepEqual(Object.values(magic(h)).map(t=>t.li),[4,4,5]);
    assert.equal(h.app.state.load,6);
    const incomplete=setup([[wizard,3],['Stregone',3]]);
    await incomplete.grant(theurge);
    await open(incomplete,theurge);
    incomplete.present(theurge,{'magic-target-0':wizard});
    const gen=generation(incomplete);
    assert.match(html(incomplete,'levelDestinations'),/Manca una tradizione divina/);
    await incomplete.submit();
    assert.match(incomplete.error,/Completa le destinazioni/);
    assert.equal(generation(incomplete),gen);
    assert.equal(incomplete.app.campaignLevelAvailable(),true);
    assert.equal(magic(incomplete).Mago.li,3);
});

test('M06 · Gerofante, recupero di due scelte e curve dimezzate Q3',async()=>{
    const h=setup([[wizard,3],[cleric,3],[druid,3]],{magic:{Druido:{eco:1}}});
    const baseline=[magic(h).Chierico.slot,magic(h).Druido.slot];
    await h.grant(hierophant);
    await next(h,hierophant,[cleric]);
    await next(h,hierophant,[druid]);
    const restored=harness();
    await h.act('export');
    restored.bind(pgA,11);
    await restored.import(h.downloads.at(-1));
    assert.deepEqual(steps(restored,hierophant),[step(1,cleric),step(2,druid)]);
    assert.deepEqual([magic(restored).Mago.li,magic(restored).Chierico.li,magic(restored).Druido.li],[3,4,4]);
    assert.deepEqual([magic(restored).Chierico.slot,magic(restored).Druido.slot],baseline);
    assert.equal(magic(restored).Druido.eco,1);
    assert.equal(restored.app.limit(druid),8);
    for(const key of ['Paladino','Ranger']){
        const a=setup([[key,2]]);
        assert.deepEqual(plain(a.app.eligible(a.app.state.profile)),[]);
        await a.grant(lore,hierophant);
        await next(a,lore);
        assert.deepEqual(plain(a.app.magicProgress(a.app.state.profile,key)),{stage:3,liOnly:0});
        assert.deepEqual(plain(a.app.eligible(a.app.state.profile)),[]);
        await next(a,lore);
        const ordinary=[magic(a)[key].li], withOnly=[];
        const slot=magic(a)[key].slot;
        await next(a,hierophant);
        withOnly.push(magic(a)[key].li);
        assert.equal(magic(a)[key].slot,slot);
        for(let stage=5;stage<=7;stage++){
            await next(a,lore);
            const progress=a.app.magicProgress(a.app.state.profile,key);
            assert.deepEqual(plain(progress),{stage,liOnly:1});
            ordinary.push(a.app.magicDefaults(key,stage,a.app.state.profile.attrs).li);
            withOnly.push(magic(a)[key].li);
        }
        assert.deepEqual(ordinary,[2,2,3,3]);
        assert.deepEqual(withOnly,[3,3,4,4]);
    }
});

test('M07 · curve autonome, 800 confronti e accesso subordinato alla concessione',async()=>{
    const h=setup([['Ladro',6]],{attrs:[10,10,10,11,10,10]});
    const positive=[0,1,1,2,2,3,3,4,4,4], bonus=[1,0,2,0,3,0,4,0,0,0];
    for(const [key,attribute] of [[assassin,3],[blackguard,4]]){
        for(let stage=1;stage<=10;stage++){
            for(let score=1;score<=40;score++){
                const attrs=[10,10,10,10,10,10];
                attrs[attribute]=score;
                const available=[];
                for(let grade=1;grade<=4;grade++){
                    if((grade<=positive[stage-1]&&score>=10+grade)||
                        (grade===bonus[stage-1]&&score>=10+2*grade))available.push(grade);
                }
                const actual=h.app.magicDefaults(key,stage,attrs);
                assert.equal(actual.slot,Math.max(-1,...available));
                assert.equal(actual.li,stage);
                if(key===blackguard)assert.equal(actual.anchor,false);
            }
        }
    }
    await h.grant(assassin);
    await next(h,assassin);
    assert.deepEqual(values(h,assassin),[1,-1,1]);
    assert.equal(h.app.validSpellDraft({key:assassin,slot:0,spellLevel:0}),false);
    assert.equal(h.app.validSpellDraft({key:assassin,slot:1,spellLevel:1}),false);
    const attrs=[10,10,10,10,13,10];
    assert.equal(h.app.magicDefaults(blackguard,3,attrs).slot,1);
    attrs[4]=14;
    assert.equal(h.app.magicDefaults(blackguard,3,attrs).slot,2);
    assert.deepEqual(plain(h.app.PRESTIGE.get(blackguard).progression),[10,1,0,0]);
    assert.ok(!plain(h.app.levelClassOptions()).flat().includes(blackguard));
});

test('M08 · Discepolo, bonus su carta e COS conteggiata una volta',async()=>{
    const h=setup([[wizard,5]],{state:{load:4}});
    await h.grant(dragon);
    for(let i=1;i<=5;i++)await next(h,dragon);
    const hp=h.app.state.profile.hp;
    const attrs=h.app.state.profile.attrs;
    await next(h,dragon,[],{gain:'9',increase:'on',...Object.fromEntries(attrs.map((a,i)=>['a'+i,String(i===2?a+2:a)]))});
    assert.equal(h.app.state.profile.hp,hp+9);
    assert.equal(h.app.state.profile.attrs[2],attrs[2]+2);
    assert.deepEqual(values(h,wizard),[5,3,10]);
    assert.deepEqual(steps(h,dragon),[]);
    assert.equal(h.app.state.load,4);
});

test('M09 · Carico condiviso, lancio, contraccolpo e ricevute rituali',async()=>{
    const h=setup([[wizard,3],[druid,3]],{state:{load:5},magic:{Druido:{eco:-1}}});
    assert.equal(h.app.limit(wizard),8);
    assert.equal(h.app.limit(druid),5);
    const frame=h.app.castData({key:wizard,slot:2,spellLevel:1,defensive:true});
    assert.deepEqual([frame.cost,frame.ord,frame.over],[2,16,0]);
    h.app.setupCast({key:wizard,slot:2,spellLevel:1});
    await h.submit();
    assert.equal(h.app.state.load,7);
    h.app.setupCast({key:druid,slot:2,spellLevel:1});
    await h.submit();
    assert.deepEqual([h.app.state.load,h.app.state.pendingCast.cost,h.app.state.pendingCast.over],[7,2,21]);
    const resumed=h.reload(pgA,6);
    await resumed.applyStep('castRollForm',{die:'1'});
    assert.equal(resumed.app.state.load,9);
    assert.equal(resumed.app.state.backlash.key,druid);
    await resumed.applyStep('backlashForm',{effect:'6'});
    assert.equal(resumed.app.state.backlash,null);
    assert.equal(resumed.app.state.load,9);

    const a=setup([['Ladro',6]],{attrs:[10,10,10,12,10,10],state:{load:1}});
    await a.grant(assassin);
    await next(a,assassin);
    const id='00000000000000000000000000000001';
    const row={seat:'celebrant',revision:1,sessionId:'sessione-sintetica',share:1,slot:1,level:1,bonus:2,spell:'Incantesimo sintetico'};
    const detail={id,pg:pgA,row:{...row,phase:'open'},read:async()=>({...row,phase:'open'}),current:()=>true};
    await a.app.observedRitual(detail);
    const resolved={...row,phase:'resolved',acceptedRevision:1};
    const read=async()=>resolved;
    const assist={id,pg:pgA,row:resolved,evaluate:evaluateRitualShare,open:true};
    a.document.dispatchEvent(new CustomEvent('ritual-notice-state',{detail:{rows:{[id]:resolved},pg:pgA,read}}));
    a.document.dispatchEvent(new CustomEvent('ritual-notice-assist',{detail:assist}));
    assert.equal(assist.result.key,assassin);
    assert.equal(assist.result.values.personalLimit,2);
    const fields={...a.form.fields,authorized:'on'};
    await a.applyStep('specialForm',fields,id+':1');
    assert.equal(a.app.state.personal.receipts[0].phase,'applied');
    assert.equal(a.app.state.load,2);
    await a.applyStep('specialForm',fields,id+':1');
    const again=a.reload(pgA,7);
    assert.equal(again.app.state.load,2);
    assert.equal(again.app.state.personal.receipts[0].phase,'applied');
    const multi={...detail,row:resolved,evaluate:evaluateRitualShare};
    const opts={...resumed.app.state.personal,receipts:[{id,revision:1,seat:'celebrant',sessionId:row.sessionId,phase:'open-observed'}]};
    const snapshot={...plain(resumed.app.state),personal:plain(opts)};
    resumed.storage.setItem(scope(pgA),JSON.stringify(snapshot));
    const two=resumed.reload(pgA,6);
    assert.match(two.app.inspectRitual(multi).message,/tradizione al tavolo/);
    assert.equal(two.app.state.load,9);
});

test('M10 · revoca, edit guardato, cambio PG e ripristino di destinazioni',async()=>{
    const h=setup([[wizard,4],[cleric,2]]);
    await h.grant(white,theurge);
    await next(h,white);
    await h.grant(theurge);
    await h.act('export');
    const copy=h.downloads.at(-1);
    const restored=harness();
    restored.bind(pgA,7);
    await restored.import(copy);
    assert.deepEqual(steps(restored,white),[step(1,wizard)]);
    assert.deepEqual(grants(restored),[theurge]);
    assert.equal(magic(restored).Mago.li,5);
    await restored.act('editProfile');
    const fields={...profileFields(4),class0:'Guerriero',class1:cleric,level1:'2'};
    await restored.submit(fields);
    assert.match(restored.error,/Conserva le classi/);
    await restored.submit({...fields,class0:wizard,player:'Corretto'});
    assert.equal(restored.app.state.profile.player,'Corretto');
    assert.equal(magic(restored).Mago.li,5);
    for(const tamper of [
        c=>{c.state.profile.classes[2].magicSteps[0].targets=[cleric];},
        c=>{c.state.profile.classes[2].magicSteps.push(step(1,wizard));},
        c=>{delete c.state.profile.magic.Mago;},
        c=>{c.state.profile.classes[2].magicSteps[0].targets=['inesistente'];}
    ]){
        const invalid=plain(copy);
        tamper(invalid);
        const target=harness();
        target.bind(pgA,7);
        await target.import(invalid);
        assert.match(target.toast,/Backup non valido/);
        assert.equal(target.storage.getItem(scope(pgA)),null);
    }
    await open(restored,theurge);
    const tab=restored.reload(pgA,8);
    await tab.grant();
    await assert.rejects(restored.submit(),/altra finestra/);
    assert.equal(tab.app.campaignLevelAvailable(),true);
    restored.bind(pgB,1);
    assert.equal(restored.form,null);
    assert.equal(restored.app.state.profile,null);
    assert.deepEqual(grants(restored),[]);
    const later=tab.reload(pgA,8);
    await next(later,wizard);
    assert.equal(magic(later).Mago.li,6);
    const half=setup([['Paladino',3],['Guerriero',2]]);
    await half.grant(lore);
    await next(half,lore);
    assert.deepEqual(plain(half.app.magicProgress(half.app.state.profile,'Paladino')),{stage:4,liOnly:0});
    const halfBefore=half.storage.getItem(scope(pgA));
    await half.act('editProfile');
    await half.submit({...profileFields(2),class0:'Paladino',class1:'Guerriero',level1:'3'});
    assert.match(half.error,/Conserva le classi/);
    assert.equal(half.storage.getItem(scope(pgA)),halfBefore);

});

test('M11 · matrice 16 CdP, 16 operative, classi e metadati corrispondenti al CSV',()=>{
    const h=harness(), ordered=[...h.app.PRESTIGE];
    assert.equal(ordered.length,16);
    assert.equal(ordered.filter(([,entry])=>entry.progression).length,16);
    if(!process.env.WP1_PROGRESSION_CSV)return;
    const rows=readFileSync(process.env.WP1_PROGRESSION_CSV,'utf8').trim().split(/\r?\n/).slice(1);
    let common=0;
    for(const row of rows){
        const [n,label,lvl,max,dv,fort,ref,will,kind,targets,positive,bonus]=row.split(';');
        const [id,entry]=ordered[Number(n)-1];
        const level=Number(lvl);
        assert.equal(entry.label.replaceAll('’',"'"),label);
        assert.equal(entry.max,Number(max));
        const schools=plain(h.app.magicStepSchools(id,level));
        assert.deepEqual(schools,({
            arcana:['arcana'],'arcana 7°':['arcana'],esistente:['esistente'],'solo LI':['divina'],'arcana e divina':['arcana','divina']
        })[kind]??[]);
        assert.equal(schools.length,Number(targets));
        if(id===assassin||id===blackguard){
            const score=grade=>{const attrs=[10,10,10,10,10,10];attrs[id===assassin?3:4]=grade;return attrs;};
            const own=grade=>h.app.magicDefaults(id,level,score(grade)).slot;
            if(positive!=='0'){
                assert.ok(own(10+Number(positive))>=Number(positive));
            }
            if(bonus){
                assert.ok(own(10+2*Number(bonus)-1)<Number(bonus));
                assert.equal(own(10+2*Number(bonus)),Number(bonus));
            }
        }
        if(!entry.progression)continue;
        common++;
        const p=h.app.profileDefault();
        const old=h.app.standardSaves(p);
        p.classes.push({prestigeId:id,level});
        const current=h.app.standardSaves(p);
        assert.equal('d'+entry.progression[0],dv);
        assert.deepEqual(['fort','ref','will'].map(key=>current[key]-old[key]),[fort,ref,will].map(Number));
    }
    assert.equal(rows.length,145);
    assert.equal(common,145);
});
