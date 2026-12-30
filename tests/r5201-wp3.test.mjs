import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {Fields,harness,pgA,pgB,scope,plain,levels,grants,profileFields,generation} from './r5201-player-fixture.mjs';

const guard='guardia-nera', pal='Paladino', cleric='Chierico', gerofante='gerofante';
const reads=(h,id)=>h.document.getElementById(id).innerHTML;
const base=(name,level)=>({name,level});
const gn=(level,paladinRenounced)=>({prestigeId:guard,level,paladinRenounced});
const total=h=>levels(h).reduce((sum,c)=>sum+c.level,0);
const magic=h=>h.app.state.profile.magic;
const saves=p=>['fort','ref','will'].map(key=>Number(p[key]));
const receiptId='00000000000000000000000000000013';

function setup(classes,opts={}){
    const h=harness();
    const attrs=[10,10,10,10,opts.wisdom??10,opts.charisma??16];
    const profile={classes,attrs,magic:{}};
    for(const key of h.app.eligible(profile)){
        const {stage,liOnly}=h.app.magicProgress(profile,key);
        profile.magic[key]={...h.app.magicDefaults(key,stage,attrs,liOnly),...opts.magic?.[key]};
    }
    Object.assign(profile,opts.saves??h.app.standardSaves(profile));
    h.seed(pgA,classes.reduce((sum,c)=>sum+c.level,0),{load:7,stress:2,...opts.state},profile);
    return h;
}

async function level(h,cls=guard,{authorize=true}={}){
    if(authorize)h.bind(pgA,total(h)+1);
    await h.act('level');
    assert.equal(h.form?.id,'levelForm');
    h.change('class',cls);
}

test('GN02 · acquisizione autonoma, autorizzazione, SAG, d10 e niente Ancora',async()=>{
    for(const wisdom of [11,12]){
        const h=setup([base('Guerriero',6)],{wisdom,charisma:16});
        await h.grant(guard);
        await h.act('level');
        assert.equal(h.form,null);
        await level(h);
        assert.match(reads(h,'levelPreview'),/Dado Vita d10/);
        assert.doesNotMatch(reads(h,'levelGuard'),/Livelli da convertire|Grazia Divina/);
        await h.submit();
        assert.deepEqual(levels(h),[base('Guerriero',6),gn(1,false)]);
        assert.deepEqual(saves(h.app.state.profile),[7,2,2+(wisdom===12?1:0)]);
        assert.equal(magic(h)[guard].li,1);
        assert.equal(h.app.usableSlot(guard),wisdom===11?-1:1);
        assert.equal(h.app.limit(guard),wisdom===11?1:2);
        assert.equal(magic(h)[guard].anchor,false);
        assert.equal(h.app.validSpellDraft({key:guard,slot:0,spellLevel:0}),false);
        assert.doesNotMatch(h.app.magicView(),/data-act="anchor"|<span class="slotnum">0°/);
        await h.act('anchor',{k:guard});
        assert.equal(magic(h)[guard].anchor,false);
        await level(h);
        await h.submit();
        assert.deepEqual(levels(h).at(-1),gn(2,false));
        assert.deepEqual(saves(h.app.state.profile),[11,5,5+(wisdom===12?1:0)]);
    }
});

test('GN03 · 10/11 livelli Paladino, rinuncia solo in conferma e scambio facoltativo',async()=>{
    for(const paladin of [10,11]){
        const h=setup([base(pal,paladin)],{wisdom:11});
        await h.grant(guard);
        const initial=h.storage.getItem(scope(pgA));
        assert.equal(magic(h).Paladino.anchor,true);
        await level(h);
        const controls=reads(h,'levelGuard');
        if(paladin===10)assert.doesNotMatch(controls,/Livelli da convertire/);
        else {
            assert.match(controls,/Nessuna conversione/);
            assert.match(controls,/value="9"/);
            assert.doesNotMatch(controls,/value="10"/);
        }
        if(paladin===11)h.change('blackguard-swap','7');
        await h.act('close');
        assert.equal(h.storage.getItem(scope(pgA)),initial);
        assert.equal(magic(h).Paladino.anchor,true);
        await level(h,guard,{authorize:false});
        await h.submit();
        assert.deepEqual(levels(h),[base(pal,paladin),gn(1,true)]);
        assert.equal(magic(h).Paladino.anchor,false);
        assert.equal(magic(h).Paladino.enabled,false);
        assert.equal(h.app.usableSlot(guard),-1);
        assert.equal(h.app.usableSlot(pal),-1);
    }
});

test('GN04 · R02-02, percorso autonomo ritirato con o senza +1, al cap o dopo revoca',async()=>{
    for(const [paladin,approved,granted] of [[12,12,true],[12,13,true],[20,20,true],[20,21,true],[12,13,false]]){
        const h=setup([base(pal,paladin)]);
        await h.grant(guard);
        if(!granted)await h.grant();
        h.bind(pgA,approved);
        const initial=h.storage.getItem(scope(pgA));
        await h.act('settings');
        assert.match(h.modal.html,/Classi di Prestigio/);
        assert.doesNotMatch(h.modal.html,/Conversione in Guardia Nera|blackguardConversion/);
        const settings=h.modal;
        await h.act('blackguardConversion');
        assert.equal(h.modal,settings);
        await h.applyStep('blackguardForm',{'blackguard-swap':'7',fort:'14',ref:'6',will:'7'});
        assert.equal(h.storage.getItem(scope(pgA)),initial);
        assert.deepEqual(levels(h),[base(pal,paladin)]);
        assert.equal(magic(h).Paladino.anchor,true);
        await h.act('close');
        await h.act('level');
        if(paladin>=20||approved===paladin){
            assert.equal(h.form,null);
        }else{
            assert.equal(h.form?.id,'levelForm');
            if(!granted){
                assert.doesNotMatch(h.modal.html,/value="guardia-nera"/);
                await h.submit({class:guard,'blackguard-swap':'7'});
                assert.equal(h.storage.getItem(scope(pgA)),initial);
            }
        }
    }
});

test('GN05 · scambio combinato, un solo +1, spunta caratteristiche e conservazione dello stato',async()=>{
    const h=setup([base(pal,12)],{state:{defects:[{
        name:'Difetto sintetico',text:'Effetto sintetico',trigger:'',bonus:''
    }]}});
    await h.act('directWound');
    await h.submit({zone:'1',dc:'15'});
    assert.equal(h.app.state.zones[1].w?.dc,15);
    await h.act('directWound');
    await h.submit({zone:'1',dc:'16'});
    assert.equal(h.app.state.zones[1].pending?.dc,16);
    await h.act('zone',{i:'1'});
    await h.act('maim');
    await h.submit({row:'0'});
    assert.equal(h.app.state.zones[1].grade,1);
    await h.act('directWound');
    await h.submit({zone:'2',dc:'17'});
    assert.equal(h.app.state.zones[2].w?.dc,17);
    await h.grant(guard);
    await level(h);
    const before=plain(h.app.state);
    h.change('blackguard-swap','7');
    assert.match(reads(h,'guardTransitionPreview'),/Paladino 12 → 5 · Guardia Nera 0 → 8 · Livello totale 12 → 13/);
    assert.deepEqual(saves(h.form.fields),[13,6,6]);
    h.change('increase','on');
    h.change('a2','12','input');
    assert.deepEqual(saves(h.form.fields),[14,6,6]);
    h.change('increase',null);
    assert.deepEqual(saves(h.form.fields),[13,6,6]);
    h.change('gain','9','input');
    await h.submit();
    assert.deepEqual(levels(h),[base(pal,5),gn(8,true)]);
    assert.equal(h.app.state.profile.hp,before.profile.hp+9);
    assert.equal(h.app.state.profile.attrs[2],10);
    assert.deepEqual(saves(h.app.state.profile),[13,6,6]);
    assert.equal(h.app.state.load,before.load);
    assert.equal(generation(h),before.personal.generation+1);
    assert.deepEqual(plain(h.app.state.history.slice(0,-1)),before.history);
    assert.match(h.app.state.history.at(-1).msg,/Level Up · Guardia Nera · \+9 PF/);
    for(const key of ['zones','stress','defects','conditions','clock']){
        assert.deepEqual(plain(h.app.state[key]),before[key]);
    }
    assert.deepEqual(grants(h),[guard]);
});

test('GN06 · R02-06, cap residuo incluso +1, scambi illegali ed editor',async()=>{
    const h=setup([base(pal,12),gn(4,true)]);
    await h.grant(guard);
    const initial=h.storage.getItem(scope(pgA));
    await level(h);
    assert.match(reads(h,'levelGuard'),/value="5"/);
    assert.doesNotMatch(reads(h,'levelGuard'),/value="6"/);
    for(const value of ['','6','-1','2.3','12']){
        h.change('blackguard-swap',value);
        assert.equal(reads(h,'guardTransitionPreview'),'');
        await h.submit();
        assert.equal(h.storage.getItem(scope(pgA)),initial);
    }
    h.change('blackguard-swap','5');
    await h.submit();
    assert.deepEqual(levels(h),[base(pal,7),gn(10,true)]);
    assert.equal(total(h),17);
    h.bind(pgA,18);
    await h.act('level');
    assert.doesNotMatch(h.modal.html,/value="guardia-nera"/);
    const capped=h.storage.getItem(scope(pgA));
    await h.submit({class:guard,'blackguard-swap':'0'});
    assert.equal(h.storage.getItem(scope(pgA)),capped);
    await h.act('editProfile');
    assert.match(h.modal.html,/Guardia Nera 10/);
    await h.submit({...profileFields(7),class0:guard,level1:'1'});
    assert.deepEqual(levels(h),[base(pal,7),gn(10,true)]);
});

test('GN07 · R02-04/05, riconciliazione, zero scambio e CAR una volta',async()=>{
    const h=setup([base(pal,12)],{wisdom:13});
    assert.deepEqual(saves(h.app.state.profile),[11,7,8]);
    await h.grant(guard);
    await level(h);
    assert.match(reads(h,'levelGuard'),/I TS attuali comprendono ancora la Grazia Divina \(\+3\)\?/);
    assert.equal(h.form.fields['grace-reconciled'],'included');
    assert.deepEqual(saves(h.form.fields),[10,4,5]);
    await h.submit();
    assert.deepEqual(levels(h),[base(pal,12),gn(1,true)]);
    assert.equal(magic(h).Paladino.anchor,false);
    assert.deepEqual(saves(h.app.state.profile),[10,4,5]);
    await level(h);
    assert.doesNotMatch(reads(h,'levelGuard'),/grace-reconciled/);
    await h.submit();
    assert.deepEqual(saves(h.app.state.profile),[14,7,8]);

    for(const charisma of [8,10]){
        const noBonus=setup([base(pal,12)],{charisma,wisdom:13});
        await noBonus.grant(guard);
        await level(noBonus);
        assert.doesNotMatch(reads(noBonus,'levelGuard'),/grace-reconciled/);
        await noBonus.submit();
        await level(noBonus);
        await noBonus.submit();
        assert.deepEqual(saves(noBonus.app.state.profile),[11,4,5]);
    }

    const edited=setup([base(pal,12)],{wisdom:13,saves:{fort:8,ref:4,will:5}});
    await edited.grant(guard);
    const initial=edited.storage.getItem(scope(pgA));
    await level(edited);
    edited.change('blackguard-swap','7');
    assert.deepEqual(saves(edited.form.fields),[10,3,4]);
    edited.change('grace-reconciled','removed');
    assert.deepEqual(saves(edited.form.fields),[13,6,7]);
    assert.match(reads(edited,'guardTransitionPreview'),/CAR \+0 → \+3/);
    edited.change('fort','14','input');
    edited.change('grace-reconciled','included');
    assert.deepEqual(saves(edited.form.fields),[11,3,4]);
    edited.change('class','Paladino');
    edited.change('class',guard);
    assert.equal(edited.form.fields['grace-reconciled'],'included');
    edited.change('blackguard-swap','7');
    edited.change('grace-reconciled','removed');
    assert.deepEqual(saves(edited.form.fields),[14,6,7]);
    assert.match(reads(edited,'guardTransitionPreview'),/Proposta 13, rettifica manuale \+1/);
    await edited.act('close');
    assert.equal(edited.storage.getItem(scope(pgA)),initial);
    await level(edited);
    edited.change('blackguard-swap','7');
    edited.change('grace-reconciled','removed');
    assert.deepEqual(saves(edited.form.fields),[13,6,7]);
    await edited.submit();
    assert.deepEqual(saves(edited.app.state.profile),[13,6,7]);
});

test('GN08 · riferimenti storici, tradizioni, focus, rituale e procedure pendenti',async()=>{
    const h=setup([base(pal,11),base(cleric,2)],{state:{focusOff:{Paladino:true,Chierico:true}},
        magic:{Paladino:{focus:2,leaves:4},Chierico:{focus:3,leaves:5,anchor:true}}});
    const receipt={id:receiptId,revision:1,sessionId:'sessione-artificiale',seat:'celebrant',phase:'applied'};
    const saved=plain(h.app.state);
    saved.personal.receipts=[receipt];
    h.storage.setItem(scope(pgA),JSON.stringify(saved));
    const a=h.reload(pgA,13);
    await a.grant(gerofante,guard);
    await level(a,gerofante);
    a.change('magic-target-0',pal);
    await a.submit();
    const before=plain(a.app.state);
    await level(a);
    await a.submit();
    assert.deepEqual(levels(a).find(c=>c.prestigeId===gerofante).magicSteps,[{level:1,targets:[pal]}]);
    assert.deepEqual(plain(magic(a).Paladino),{...before.profile.magic.Paladino,enabled:false,anchor:false});
    assert.deepEqual(plain(magic(a).Chierico),before.profile.magic.Chierico);
    assert.deepEqual(plain(a.app.state.focusOff),before.focusOff);
    assert.deepEqual(plain(a.app.state.personal.receipts),[receipt]);
    assert.equal(a.app.state.load,before.load);
    assert.equal(magic(a)[guard].li,1);
    assert.equal(a.app.validSpellDraft({key:pal,slot:1,spellLevel:1}),false);
    await a.act('anchor',{k:pal});
    assert.equal(magic(a).Paladino.anchor,false);
    await level(a,gerofante);
    const destinations=reads(a,'levelDestinations');
    assert.doesNotMatch(destinations,/value="Paladino"/);
    assert.match(destinations,/value="Chierico"/);
    a.change('magic-target-0',cleric);
    await a.submit();
    assert.deepEqual(levels(a).find(c=>c.prestigeId===gerofante).magicSteps,[{level:1,targets:[pal]},{level:2,targets:[cleric]}]);

    const blocked=setup([base(pal,12)]);
    await blocked.grant(guard);
    const plainBlocked=plain(blocked.app.state);
    plainBlocked.personal.receipts=[{...receipt,phase:'open-observed'}];
    blocked.storage.setItem(scope(pgA),JSON.stringify(plainBlocked));
    const r=blocked.reload(pgA,13);
    const row={...receipt,phase:'resolved',acceptedRevision:1};
    await level(r,guard,{authorize:false});
    r.document.dispatchEvent(new CustomEvent('ritual-notice-state',{detail:{rows:{[receiptId]:row},pg:pgA}}));
    const previous=r.storage.getItem(scope(pgA));
    await r.submit();
    assert.match(r.error,/quota in corso/);
    assert.equal(r.storage.getItem(scope(pgA)),previous);
    await r.act('close');
    assert.equal(magic(r).Paladino.anchor,true);

    const pending=setup([base(pal,12)],{wisdom:14});
    await pending.grant(guard);
    pending.app.setupCast({key:pal,slot:2,spellLevel:1,defensive:true});
    await pending.submit();
    assert.equal(pending.app.state.pendingCast.key,pal);
    pending.bind(pgA,13);
    await pending.act('close');
    const castStored=pending.storage.getItem(scope(pgA));
    await pending.act('level');
    assert.equal(pending.form,null);
    assert.match(pending.toast,/lancio/);
    assert.equal(pending.storage.getItem(scope(pgA)),castStored);
    assert.equal(magic(pending).Paladino.anchor,true);
    const backlash=plain(pending.app.state);
    backlash.pendingCast=null;
    backlash.backlash={key:pal,slot:2};
    pending.storage.setItem(scope(pgA),JSON.stringify(backlash));
    const resumed=pending.reload(pgA,13);
    const backlashStored=resumed.storage.getItem(scope(pgA));
    await resumed.act('level');
    assert.equal(resumed.form,null);
    assert.match(resumed.toast,/lancio in sospeso/);
    assert.equal(resumed.storage.getItem(scope(pgA)),backlashStored);
    assert.equal(resumed.app.state.backlash.key,pal);
});

test('GN09 · R02-08, revoca, cambio PG, autorizzazione, doppio invio e scritture interrotte',async()=>{
    const h=setup([base(pal,12)]);
    await h.grant(guard);
    await level(h);
    h.change('blackguard-swap','7');
    const revoked=h.reload(pgA,13);
    await revoked.grant();
    await assert.rejects(h.submit(),/altra finestra/);
    assert.deepEqual(levels(revoked),[base(pal,12)]);

    const a=revoked.reload(pgA,13);
    await a.grant(guard);
    await level(a);
    a.change('blackguard-swap','7');
    const abandoned=a.form, fields=new Fields(abandoned);
    const before=a.storage.getItem(scope(pgA));
    a.bind(pgB,1);
    assert.equal(a.form,null);
    await a.app.withPersonalLock(()=>a.app.submitForm(abandoned,fields));
    assert.equal(a.storage.getItem(scope(pgB)),null);
    assert.equal(a.storage.getItem(scope(pgA)),before);
    a.bind(pgA,13);
    await level(a);
    a.change('blackguard-swap','7');
    a.bind(pgA,12);
    await assert.rejects(a.submit(),/livello confermato/);
    assert.equal(a.storage.getItem(scope(pgA)),before);
    a.bind(pgA,13);
    a.storage.failNext='before';
    await assert.rejects(a.submit(),/interruption/);
    assert.equal(a.storage.getItem(scope(pgA)),before);
    a.storage.failNext='after';
    await assert.rejects(a.submit(),/after write/);
    await assert.rejects(a.submit(),/altra finestra/);
    const resumed=a.reload(pgA,13);
    assert.deepEqual(levels(resumed),[base(pal,5),gn(8,true)]);
    assert.equal(generation(resumed),JSON.parse(before).personal.generation+1);
    await resumed.act('undo');
    assert.deepEqual(levels(resumed),[base(pal,5),gn(8,true)]);
    const combined=setup([base(pal,12)]);
    await combined.grant(guard);
    await level(combined);
    combined.change('blackguard-swap','7');
    const form=combined.form;
    await Promise.all([0,1].map(()=>combined.app.withPersonalLock(()=>combined.app.submitForm(form,new Fields(form)))));
    assert.deepEqual(levels(combined),[base(pal,5),gn(8,true)]);
    assert.equal(combined.app.state.history.length,1);
});

test('GN10 · R02-08, backup storico R01, revoca, editor, ripresa e incoerenze',async()=>{
    const copy=JSON.parse(readFileSync(new URL('./fixtures/r5201-r01-blackguard-v3.json',import.meta.url)));
    assert.equal(copy.schema,3);
    const restored=harness();
    restored.bind(pgA,12);
    await restored.import(copy);
    assert.deepEqual(levels(restored),[base(pal,5),gn(7,true)]);
    assert.deepEqual(saves(restored.app.state.profile),[12,6,6]);
    assert.deepEqual(grants(restored),['duellante']);
    assert.equal(restored.app.state.load,7);
    assert.equal(restored.app.state.history.length,1);
    assert.match(restored.app.state.history[0].msg,/Livelli convertiti da Paladino 7/);
    const reopened=restored.reload(pgA,12);
    assert.deepEqual(levels(reopened),[base(pal,5),gn(7,true)]);
    assert.equal(magic(reopened).Paladino.anchor,false);
    await restored.act('editProfile');
    await restored.submit({...profileFields(5),class0:pal,player:'Corretto',fort:'12',ref:'6',will:'6'});
    assert.equal(restored.app.state.profile.player,'Corretto');
    assert.equal(magic(restored).Paladino.enabled,false);
    await restored.act('undo');
    assert.equal(magic(restored).Paladino.anchor,false);
    await level(restored,pal);
    await restored.submit();
    assert.deepEqual(levels(restored),[base(pal,6),gn(7,true)]);
    assert.equal(restored.app.usableSlot(pal),-1);
    await restored.grant('duellante',guard);
    await level(restored);
    await restored.submit();
    assert.deepEqual(levels(restored),[base(pal,6),gn(8,true)]);
    await restored.act('export');
    const current=restored.downloads.at(-1), retained=harness();
    retained.bind(pgA,14);
    await retained.import(current);
    assert.deepEqual(levels(retained),levels(restored));
    assert.equal(magic(retained).Paladino.anchor,false);
    assert.equal(retained.app.state.load,7);
    for(const change of [
        p=>{delete p.classes[1].paladinRenounced;},
        p=>{p.magic.Paladino.enabled=true;},
        p=>{p.magic.Paladino.anchor=true;},
        p=>{p.magic[guard].anchor=true;},
        p=>{delete p.magic[guard];},
    ]){
        const invalid=plain(copy);
        change(invalid.state.profile);
        const target=harness();
        target.bind(pgA,12);
        await target.import(invalid);
        assert.match(target.toast,/Backup non valido/);
        assert.equal(target.storage.getItem(scope(pgA)),null);
    }
    restored.bind(pgB,1);
    await restored.import(copy);
    assert.match(restored.toast,/Backup non valido|un altro personaggio/);
    assert.equal(restored.storage.getItem(scope(pgB)),null);
});

test('GN11 · catalogo operativo e integrità del percorso ordinario',async()=>{
    const h=setup([base('Guerriero',6)]);
    assert.equal([...h.app.PRESTIGE.values()].filter(entry=>entry.progression).length,16);
    assert.ok(!plain(h.app.levelClassOptions()).flat().includes(guard));
    await h.grant(guard);
    await level(h,'Mago');
    assert.equal(reads(h,'levelGuard'),'');
    assert.equal(h.form.fields['li-Mago'],'1');
    await h.submit();
    assert.deepEqual(levels(h),[base('Guerriero',6),base('Mago',1)]);
    assert.equal(h.app.state.load,7);
});
