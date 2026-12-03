import assert from 'node:assert/strict';
import test from 'node:test';
import { PRESSURE_PATH, PLACE_PATH, currentLabel, normalizeMarket, normalizePressure, normalizePreviewPressure, operationalCircles, pressureCommand, priceCategories, priceKey }
    from '../../alpha-050-rules-rc/js/world-domain.mjs';

import { searchRules } from '../../alpha-050-rules-rc/js/rules-search.mjs';
import { priceSearchRank } from '../../alpha-050-rules-rc/js/prices-panel.mjs';
import { makeWorldBackup,loadWorldBackup,pressureForStorage,worldStore } from '../../alpha-050-rules-rc/js/world-store.mjs';
import { watchPrivateSession } from '../../alpha-050-rules-rc/js/private-session.mjs';

const data=()=>normalizePressure({
    current:'first',
    places:{first:{label:'Area A',pressure:0,circles:{one:{capacity:3,load:0,failed:false}}},
        second:{label:'Area B',pressure:0}, special:{label:'Area C',pressure:null}},
});
const command=(state,kind,params={})=>pressureCommand(state,{id:'event-'+kind,kind,placeId:'first',at:10,...params});

test('zero-level casts affect the local ambient value and are idempotent',()=>{
    const initial=data();
    const next=command(initial,'cast',{amount:0});
    assert.equal(initial.places.first.pressure,0);
    assert.equal(next.places.first.pressure,1);
    assert.equal(next.places.second.pressure,0);
    assert.equal(command(next,'cast',{amount:0}),null);
});
test('circle capacity confines what fits and records every point of overflow',()=>{
    const next=command(data(),'cast',{circleId:'one',amount:104});
    assert.equal(next.places.first.circles.one.load,3);
    assert.equal(next.places.first.pressure,101);
    assert.equal(next.places.first.circles.one.failed,false);
    assert.equal(next.history['event-cast'].ambient,101);
    assert.equal(next.history['event-cast'].confined,3);
});
test('collapse spills only once, then manual restore leaves ambient untouched',()=>{
    const loaded=command(data(),'load',{circleId:'one',amount:3});
    const ended=command(loaded,'fail',{circleId:'one'});
    assert.deepEqual(ended.places.first.circles.one,{capacity:3,load:0,failed:true,compromised:false});
    assert.equal(ended.places.first.pressure,3);
    assert.equal(command(ended,'fail',{circleId:'one'}),null);
    assert.throws(()=>command(ended,'fail',{id:'some-other-event',circleId:'one'}));
    assert.equal(command(ended,'restore',{circleId:'one'}).places.first.pressure,3);
});
test('collapsed ambient remains a distinct non-numeric case',()=>{
    assert.throws(()=>command(data(),'cast',{placeId:'special',amount:1}),/numerica/);
    const next=command(data(),'pressure',{placeId:'special',amount:0});
    assert.equal(next.places.special.pressure,0);
});
test('seed requires empty state and localities project a name only',()=>{
    const initial=command(normalizePressure(),'seed',{state:data()});
    assert.equal(currentLabel(initial),'Area A');
    assert.equal(currentLabel(command(initial,'current',{placeId:'second'})),'Area B');
    assert.throws(()=>command(initial,'seed',{id:'other',state:data()}),/vuoto/);
});
test('price normalization retains marked currency and sorts variable values separately',()=>{
    assert.equal(priceKey('2,500 gp'),250000);
    assert.equal(priceKey('1,5 ma'),15);
    assert.equal(priceKey('5 cp per mile'),5);
    assert.equal(priceKey('1 mo al giorno'),100);
    assert.equal(priceKey('Variabile'),null);
    assert.equal(priceKey('Caster level × spell level × 10 gp'),null);
});
test('catalogue overrides leave the supplied base entry immutable',()=>{
    const priced=Object.freeze({id:'synthetic',original:'3 mo',category:priceCategories[0]});
    assert.equal(normalizeMarket({entries:{[priced.id]:{price:'7 mo'}}}).entries[priced.id].price,'7 mo');
    assert.equal(priced.original,'3 mo');
});
test('pressure storage groups event history under its referenced place',()=>{
    const next=command(data(),'note',{note:'Synthetic'});
    const stored=pressureForStorage(next);
    assert.equal(stored.places.first.events['event-note'].noteChange.after,'Synthetic');
    assert.equal(stored.places.second.events['event-note'],undefined);
    assert.equal(stored.history,undefined);
});
test('Italian search matches supplied keywords and category filters',()=>{
    const index=[{id:'one',title:'Prova',category:'Esempi',keywords:'sinònimo'}];
    assert.equal(searchRules(index,'sinonimo','Esempi')[0].id,'one');
    assert.deepEqual(searchRules(index,'sinonimo','Altra'),[]);
});

test('manual changes preserve before and after values through backup and exclude failed circles',async()=>{
    const changed=command(data(),'pressure',{placeId:'special',amount:42});
    const loaded=command(changed,'load',{circleId:'one',amount:3});
    const failed=command(loaded,'fail',{circleId:'one'});
    assert.equal(operationalCircles(loaded.places.first),1);
    assert.equal(operationalCircles(failed.places.first),0);
    assert.equal(operationalCircles(command(failed,'restore',{circleId:'one'}).places.first),1);
    const backup=await makeWorldBackup(failed,'pressure','test');
    const restored=await loadWorldBackup(new Blob([JSON.stringify(backup)]),'pressure','test',normalizePressure);
    assert.deepEqual(restored.history['event-pressure'].changes.pressure,{before:'collapsed',after:42});
    assert.deepEqual(restored.history['event-load'].changes.load,{before:0,after:3});
    assert.deepEqual(restored.history['event-fail'].changes,{
        state:{before:'active',after:'failed'},load:{before:3,after:0},pressure:{before:0,after:3},
    });
    assert.deepEqual(normalizePressure({...changed,history:{legacy:{at:1,place:'first',kind:'pressure'}}}).history.legacy,
        {at:1,place:'first',kind:'pressure',ambient:0,confined:0});
});

test('Master note changes keep text, survive backup and do not enter the Player projection or preview',async()=>{
    const before='Annotazione artificiale <A>\nSeconda riga';
    const after='Annotazione artificiale <B>';
    const legacy={...data(),history:{legacy:{kind:'note',at:1,place:'first'}}};
    legacy.places.first.note=before;
    assert.ok(!Object.hasOwn(normalizePressure(legacy).history.legacy,'noteChange'));
    const edited=command(legacy,'note',{note:after});
    assert.deepEqual(edited.history['event-note'].noteChange,{before,after});
    assert.equal(command(edited,'note',{note:after}),null);
    const cleared=command(edited,'note',{id:'clear-note',note:''});
    const backup=await makeWorldBackup(cleared,'pressure','test');
    const restored=await loadWorldBackup(new Blob([JSON.stringify(backup)]),'pressure','test',normalizePressure);
    assert.deepEqual(restored,cleared);
    assert.equal(restored.places.first.note,'');
    assert.deepEqual(restored.history['clear-note'].noteChange,{before:after,after:''});
    assert.deepEqual({label:currentLabel(restored)},{label:'Area A'});
    assert.throws(()=>normalizePreviewPressure(restored),/archivio Master/);
    assert.throws(()=>command(legacy,'note',{note:'x'.repeat(501)}),/registro non validi/);
});

test('lost acknowledgement is idempotent and stale revisions cannot overwrite newer pressure',async()=>{
    let raw={revision:1,data:pressureForStorage(data())};
    const store=worldStore(PRESSURE_PATH,normalizePressure,{
        ready:()=>true,read:async()=>raw,update:async changes=>{
            raw=changes[PRESSURE_PATH];
            throw Error('Simulated lost acknowledgement');
        },
    });
    const cast=state=>command(state,'cast',{amount:2});
    await assert.rejects(store.write(1,cast),/lost acknowledgement/);
    assert.equal((await store.write(1,cast)).revision,2);
    assert.equal(raw.data.places.first.pressure,2);
    assert.equal(Object.keys(raw.data.places.first.events).length,1);
    await assert.rejects(store.write(1,state=>command(state,'cast',{id:'other',amount:2})),/aggiornato/);
});

test('publishing, editing and withdrawing use only a label beside the revisioned private document',async()=>{
    const state=data();
    let records={[PRESSURE_PATH]:{revision:1,data:pressureForStorage(state)}};
    const writes=[];
    const store=worldStore(PRESSURE_PATH,normalizePressure,{ready:()=>true,read:async path=>records[path],
        update:async changes=>{writes.push(changes);records={...records,...changes};}});
    await store.write(1,value=>value,{label:'Zona sintetica'});
    await store.write(2,value=>value,{label:'Etichetta alternativa'});
    await store.write(3,value=>value,null);
    await store.write(4,value=>value,{label:'Zona sintetica'});
    await store.write(5,value=>command(value,'current',{placeId:'second'}));
    await store.write(6,value=>value,{label:'Etichetta da conservare'});
    await store.write(7,value=>command(value,'current',{placeId:'first',id:'second-selection'}),{label:'Etichetta da conservare'});
    assert.deepEqual(writes.map(update=>update[PLACE_PATH]),[
        {label:'Zona sintetica'},{label:'Etichetta alternativa'},null,{label:'Zona sintetica'},null,
        {label:'Etichetta da conservare'},{label:'Etichetta da conservare'},
    ]);
    assert.equal(records[PRESSURE_PATH].data.current,'first');
    assert.equal(records[PRESSURE_PATH].sharingRevision,8);
    assert.deepEqual(records[PLACE_PATH],{label:'Etichetta da conservare'});
});

test('revocation aborts pending private reads and invalidates the authorized session',async()=>{
    let flag;
    let finishRead;
    let started;
    let signal;
    const reading=new Promise(resolve=>{started=resolve;});
    const sessions=[];
    const stop=watchPrivateSession({
        user:{uid:'SyntheticMaster',getIdToken:async()=> 'synthetic'},db:{},databaseURL:'https://synthetic.invalid',
        sdk:{ref:(_,path)=>path,onValue:(_path,receive)=>{flag=receive;return ()=>{};}},
        onSession:session=>sessions.push(session),
        fetcher:(url,options)=>{
            assert.equal(options.cache,'no-store');
            if(url.pathname.startsWith('/masterAccess/'))return Promise.resolve({ok:true,json:async()=>true});
            signal=options.signal;
            return new Promise(resolve=>{finishRead=resolve;started();});
        },
    });
    await flag({val:()=>true});
    const session=sessions[0];
    const result=session.read(PRESSURE_PATH);
    await reading;
    await flag({val:()=>false});
    assert.equal(sessions.at(-1),null);
    assert.equal(session.ready(),false);
    assert.equal(signal.aborted,true);
    finishRead({ok:true,json:async()=>({revision:1})});
    await assert.rejects(result,/non disponibile/);
    stop();
});

test('catalogue prioritizes whole words in names and excludes concordare from corda',()=>{
    assert.equal(priceSearchRank({name:'Corda di canapa'},'CÒRDA'),0);
    assert.equal(priceSearchRank({name:'Kit'},'corda','Include una corda.'),1);
    assert.equal(priceSearchRank({name:'Servizio',detail:'Prezzo da concordare'},'corda'),-1);
});
