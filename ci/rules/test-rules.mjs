import assert from 'node:assert/strict';
import { before, after, beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';

const host='127.0.0.1', port=9000;
if(process.env.FIREBASE_DATABASE_EMULATOR_HOST!==host+':'+port)throw Error('Local emulator required');
const projectId='demo-nightmares-b06d2', master='NightmaresCISyntheticMaster1';
const archive='campaign/v1/master';
const access=`masterAccess/v1/${master}`;
const base='masterContent/v1';
const pressure=`${base}/pressure`, market=`${base}/market`, context='campaignContext/v1/place';
const rules=readFileSync('world.rules.json','utf8');
let env;
const document=(revision=1,current='first')=>({revision,data:{current,places:{
    first:{label:'Area A',pressure:5,note:'Synthetic B',circles:{one:{capacity:3,load:2,failed:false,compromised:false}},
        events:{two:{at:2,kind:'note',ambient:0,confined:0,noteChange:{before:'Synthetic A',after:'Synthetic B'}}}},
    second:{label:'Area B',pressure:0,note:''},
}}});
before(async()=>{env=await initializeTestEnvironment({projectId,database:{host,port,rules}});});
after(async()=>{await env?.cleanup();});
beforeEach(async()=>{
    await env.withSecurityRulesDisabled(ctx=>ctx.database().ref().set({campaign:{v1:{master:{
        schemaVersion:1,revision:1,bindings:{member:'p1',inactive:'p2'},owners:{p1:'member',p2:'inactive'},
        players:{p1:{active:true},p2:{active:false}},
    }}},masterAccess:{v1:{[master]:true}},masterContent:{v1:{
        compendium:{index:{one:{title:'Synthetic Index'}},topics:{one:{answer:'Synthetic Topic'}}},
        catalog:{one:{name:'Synthetic Entry'}},
    }},pressure:{v1:{place:{label:'Legacy'}}},market:{v1:{data:{entries:{one:{note:'Legacy'}}}}}}));
});
function ref(uid,path=''){
    const ctx=uid?env.authenticatedContext(uid):env.unauthenticatedContext();
    return ctx.database().ref(path||undefined);
}
const read=(uid,path)=>ref(uid,path).once('value');
const seed=()=>assertSucceeds(ref(master,pressure).set(document()));
const publish=(revision,label,current='first')=>ref(master).update({[pressure]:{...document(revision,current),sharingRevision:revision},[context]:{label}});

test('Master can read the editorial leaves and private history but cannot alter editorial content or grants',async()=>{
    await seed();
    for(const path of [`${base}/compendium/index`,`${base}/compendium/topics/one`,`${base}/catalog`,pressure,market,access]) {
        await assertSucceeds(read(master,path));
    }
    for(const path of [`${base}/compendium/index`,`${base}/compendium/topics/one`,`${base}/catalog`,access]) {
        await assertFails(ref(master,path).set(true));
    }
    assert.equal((await read(master,`${pressure}/data/places/first/events/two/noteChange/after`)).val(),'Synthetic B');
});

test('anonymous, active and inactive Players, unrelated accounts and revoked Master cannot read private content',async()=>{
    await seed();
    const paths=['', 'masterContent',base,`${base}/compendium/index`,`${base}/compendium/topics/one`,`${base}/catalog`,
        pressure,`${pressure}/data/places/first/events/two/noteChange`,`${pressure}/data/places/first/note`,market];
    for(const uid of [null,'member','inactive','unbound']) {
        for(const path of paths)await assertFails(read(uid,path));
        await assertFails(ref(uid,pressure).set(document(2)));
        await assertFails(ref(uid,access).set(true));
    }
    await env.withSecurityRulesDisabled(ctx=>ctx.database().ref(access).set(false));
    for(const path of paths)await assertFails(read(master,path));
    await assertFails(ref(master,pressure).set(document(2)));
    await assertFails(ref(master,context).remove());
});

test('the Master explicitly publishes, edits and withdraws a label, and the associated Player sees removal',async()=>{
    await seed();
    assert.equal((await read('member',context)).val(),null);
    await assertSucceeds(publish(2,'Area A'));
    assert.deepEqual((await read('member',context)).val(),{label:'Area A'});
    await assertSucceeds(publish(3,'Etichetta alternativa'));
    assert.deepEqual((await read('member',context)).val(),{label:'Etichetta alternativa'});
    const player=ref('member',context);
    let listener;
    const seen=new Promise((resolve,reject)=>{
        listener=value=>{if(value.val()===null)resolve();};
        player.on('value',listener,reject);
    });
    try {
        await assertSucceeds(ref(master).update({[pressure]:document(4),[context]:null}));
        let timeout;
        try { await Promise.race([seen,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Withdrawal not observed')),5000);})]); }
        finally { clearTimeout(timeout); }
    } finally { player.off('value',listener); }
    assert.equal((await read(master,context)).val(),null);
});

test('context requires an explicit revision, contains no extra fields, and is read-only for eligible Players',async()=>{
    await seed();
    await assertFails(ref(master,context).set({label:'Unconfirmed'}));
    for(const invalid of [{label:'Valid',pressure:5},{label:'   '},{label:1},{label:'x'.repeat(101)}]) {
        await assertFails(ref(master).update({[pressure]:{...document(2),sharingRevision:2},[context]:invalid}));
    }
    await assertSucceeds(publish(2,'Area A'));
    for(const uid of [null,'inactive','unbound'])await assertFails(read(uid,context));
    await assertFails(ref('member',context).remove());
    await assertFails(ref('member',`${context}/label`).set('Other'));
    await env.withSecurityRulesDisabled(ctx=>ctx.database().ref(`${archive}/bindings/member`).remove());
    await assertFails(read('member',context));
});

test('changing the private locality withdraws sharing atomically and old data paths stay closed',async()=>{
    await seed();
    await assertSucceeds(publish(2,'Area A'));
    await assertFails(ref(master,pressure).set(document(3,'second')));
    await assertFails(publish(3,'Area B','second'));
    await assertSucceeds(ref(master).update({[pressure]:document(3,'second'),[context]:null}));
    assert.equal((await read('member',context)).val(),null);
    await assertSucceeds(publish(4,'Etichetta condivisa','second'));
    await assertSucceeds(publish(5,'Etichetta condivisa','first'));
    assert.deepEqual((await read('member',context)).val(),{label:'Etichetta condivisa'});
    for(const uid of [null,master,'member']) {
        for(const path of ['pressure/v1','pressure/v1/place','market/v1'])await assertFails(read(uid,path));
    }
});

test('registry rejects stale revisions, partial writes and invalid circles, events, market rows and references',async()=>{
    await seed();
    for(const invalid of [document(1),document(2,'missing'),{revision:2}])await assertFails(ref(master,pressure).set(invalid));
    await assertFails(ref(master,`${pressure}/data/current`).set('second'));
    const badCircle=document(2);
    badCircle.data.places.first.circles.one.load=12;
    await assertFails(ref(master,pressure).set(badCircle));
    const badNote=document(2);
    delete badNote.data.places.first.events.two.noteChange.before;
    await assertFails(ref(master,pressure).set(badNote));
    await assertFails(ref(master,pressure).remove());
    const price={homebrew:true,label:'Voce di prova',category:'Cure',price:'2 mo',note:'',status:'Disponibile',favorite:false};
    await assertSucceeds(ref(master,market).set({revision:1,data:{entries:{one:price}}}));
    await assertFails(ref(master,market).set({revision:2,data:{entries:{one:{...price,status:'Alterato'}}}}));
    await assertSucceeds(ref(master,market).set({revision:2}));
    assert.equal((await read(master,`${pressure}/revision`)).val(),1);
});
