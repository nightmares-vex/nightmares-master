import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const host='127.0.0.1';
const port=Number(process.env.ST02_PORT);
assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST,host+':'+port);
const lab=process.env.ST02_EVIDENCE;
const runtime=process.env.ST02_PAYLOAD;
const require=createRequire(join(process.env.ST02_PACKAGE_ROOT,'package.json'));
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const rules=await readFile(new URL('./st01-candidate.rules.json',import.meta.url),'utf8');
const env=await initializeTestEnvironment({projectId:'demo-nightmares-st02a',database:{host,port,rules}});
const source=name=>pathToFileURL(join(runtime,'alpha-020-b06d2-rc/js',name)).href;
const {createCloud}=await import(source('cloud-store.js'));
const {readDefinitiveConfig,masterUid}=await import(source('firebase-config.js'));
const originalFetch=globalThis.fetch;
const fixtureOrigin='https://r03-artificial-definitive.web.app';
globalThis.location=new URL(fixtureOrigin+'/nightmares-master/alpha-050-rules-rc/');
globalThis.fetch=async path=>{
 assert.equal(path,'/__/firebase/init.json');
 return {ok:true,redirected:false,url:fixtureOrigin+path,json:async()=>({
   projectId:'r03-artificial-project',authDomain:'r03-artificial-project.firebaseapp.com',
   databaseURL:'https://r03-artificial-project-default-rtdb.europe-west1.firebasedatabase.app',
   apiKey:'AIza'+'X'.repeat(35),
 })};
};
let firebaseConfig;
try{firebaseConfig=await readDefinitiveConfig();}
finally{globalThis.fetch=originalFetch;delete globalThis.location;}
const {bindingTransition,migrationPatch}=await import(source('transaction.js'));
const {makeBackup,restoreTransition,validateArchive}=await import(source('backup.js'));

// Auth is an artificial adapter fixture. Every database read/write below goes through the emulator.
const master=env.authenticatedContext('ST02LABMASTER000000000000000').database();
const player=(id)=>env.authenticatedContext('ST02FixturePlayer'+id).database();
const authState={currentUser:{uid:masterUid}};
const auth={initializeAuth:()=>authState,browserSessionPersistence:{},
  onAuthStateChanged:(_,callback)=>{queueMicrotask(()=>callback(authState.currentUser));},
  signOut:async()=>{authState.currentUser=null;}};
const faults={beforeUpdate:null};
const sdk={
 getDatabase:()=>master,forceWebSockets(){},ref:(db,path)=>db.ref(path),
 get:ref=>ref.once('value'),
 update:async(ref,patch)=>{
  if(faults.beforeUpdate){const hook=faults.beforeUpdate;faults.beforeUpdate=null;await hook();}
  return ref.update(patch);
 },
 runTransaction:(ref,fn,options)=>ref.transaction(fn,undefined,options.applyLocally),
 set:(ref,value)=>ref.set(value),serverTimestamp:()=>({'.sv':'timestamp'}),
 onValue:(ref,fn,onError)=>{ref.on('value',fn,onError);return ()=>ref.off('value',fn);},
};
const path='campaign/v1/master';
const currentId='demo-session';
const ready={ok:false,state:null,error:null};
const read=async()=>validateArchive((await master.ref(path).once('value')).val());
const record=[];
let adapter;
async function waitReady(revision){
 for(let attempt=0;attempt<100;attempt++){
  if(ready.error)throw Error(ready.error);
  if(ready.ok&&ready.state?.revision===revision)return;
  await sleep(20);
 }
 throw Error('Fixture adapter readiness expired');
}
const cfg={capacity:9,quorumMode:'custom',quorum:5};
const addOpaqueState=(revision)=>({
 schemaVersion:1,revision,players:{'pg-demo-one':{name:'Fixture one',level:1,baseXp:0,active:true}},
 owners:{'pg-demo-one':'ST02FixturePlayer1'},bindings:{ST02FixturePlayer1:'pg-demo-one'},
 progress:{'pg-demo-one':{xp:0,level:1}},
});
const seed=state=>env.withSecurityRulesDisabled(ctx=>ctx.database().ref(path).set(state));
const attempt=async(id,status,details)=>{
 record.push({id,status,details});
 console.log(id,status,details);
 await writeFile(join(lab,'integration-results.json'),JSON.stringify(record,null,2)+'\n');
};
const cmd=(type,fields={})=>({type,id:currentId,at:4000,...fields});
const permission=/permission.denied/i;
try{
 await seed(addOpaqueState(1));
 adapter=await createCloud(()=>{},state=>{ready.state=state;},ok=>{ready.ok=ok;},e=>{ready.error=e;},
   async()=>[{initializeApp:()=>({})},auth,sdk],firebaseConfig,masterUid);
 await waitReady(1);

 const pre=await adapter.snapshot();
 const candidate=bindingTransition(pre,1,[{type:'MIGRATE_SESSION_CONFIG',config:cfg}]);
 assert.deepEqual(Object.keys(migrationPatch(pre,candidate)).sort(),['config','revision','schemaVersion']);
 await assertFails(master.ref(path).set(candidate));
 // A competing legitimate v1 write intervenes between the adapter preflight and its atomic patch.
 faults.beforeUpdate=()=>master.ref(path).set(addOpaqueState(2));
 await assert.rejects(adapter.submit(1,[{type:'MIGRATE_SESSION_CONFIG',config:cfg}]),permission);
 await waitReady(2);
 assert.equal((await read()).schemaVersion,1);
 const migrated=await adapter.submit(2,[{type:'MIGRATE_SESSION_CONFIG',config:cfg}]);
 assert.equal(migrated.schemaVersion,2);
 assert.deepEqual(migrated.players,pre.players);
 await assertFails(master.ref(path).set(addOpaqueState(4)));
 assert.deepEqual(await read(),migrated);
 await attempt('I01','PASS','Update ristretto effettivo, corsa sulla revisione respinta, vecchio Master respinto.');

 const opened=await adapter.submit(migrated.revision,[cmd('OPEN_SHARED',{title:'Fixture one'})]);
 assert.equal(opened.current.sessionPolicy.quorum,5);
 const ref=player(1).ref(path+'/invites/pg-demo-one/'+currentId+'/joined');
 await assertSucceeds(ref.set(true));
 await assertFails(player(2).ref(path+'/invites/pg-demo-one/'+currentId+'/joined').set(true));
 await assert.rejects(adapter.submit(opened.revision,[cmd('START_SHARED',{present:['pg-demo-one'],at:4001})]),/QUORUM_NOT_MET/);
 const active=await adapter.submit(opened.revision,[cmd('START_SHARED_OVERRIDE',{
   present:['pg-demo-one'],required:5,commandId:'fixture-confirmation',at:4001,
 })]);
 assert.equal(active.current.quorumException.present,1);
 const closed=await adapter.submit(active.revision,[cmd('FINALIZE_SHARED',{totalXp:14,at:4002})]);
 assert.equal((await player(1).ref(path+'/progress/pg-demo-one/xp').once('value')).val(),14);
 assert.equal(closed.sessions[currentId].quorumException.commandId,'fixture-confirmation');
 await attempt('I02','PASS','Presenze lette nel CAS, deroga esplicita, chiusura e EXP verificati sulle Rules invariate.');

 const backup=await makeBackup(closed,'campaign',6000);
 const destination={...migrated,revision:closed.revision+1};
 await seed(destination);
 await waitReady(destination.revision);
 const before=await adapter.snapshot();
 assert.equal(before.sessions[currentId],undefined);
 const preview=restoreTransition(before,before,backup.archive,backup.backupVersion);
 assert.equal(preview.sessions[currentId].totalXp,14);
 // Expected incompatibility: insertion of history lacking a matching active session in Rules.
 await assert.rejects(adapter.restore(before,backup),/RESTORE_PROTECTED_HISTORY/);
 assert.deepEqual(await read(),before);
 await attempt('I03','PASS_CLIENT_GUARD','Backup v5 valido con sessione assente. Il client blocca prima della transazione e lo stato resta identico.');

 // Control: an exact restore without a new history record is allowed and renews the destination revision.
 const changed={...closed,revision:destination.revision+1,config:{capacity:8,quorumMode:'custom',quorum:5}};
 await seed(changed);
 await waitReady(changed.revision);
 const same=await adapter.snapshot();
 const restored=await adapter.restore(same,backup);
 assert.deepEqual(restored.sessions,closed.sessions);
 assert.equal(restored.revision,same.revision+1);
 assert.notDeepEqual(restored.config,same.config);
 assert.deepEqual(restored.config,backup.archive.config);
 await attempt('I04','PASS','Restore ordinario effettivo: capacità 8→9, storico identico e revisione incrementata.');

 const masterSource=name=>pathToFileURL(join(runtime,'alpha-050-rules-rc/js',name)).href;
 const {clockTransport,createCampaignClock}=await import(masterSource('campaign-clock.mjs'));
 const {DAY,transition:clockTransition}=await import(masterSource('campaign-clock-domain.mjs'));
 const epoch=210957, hour=3_600_000;
 let archive=restored;
 const submit=async command=>{archive=await adapter.submit(archive.revision,[command]);return archive;};
 for(let index=2;index<=9;index++){
  await submit({type:'ADD_PLAYER',id:'pg-clock-'+index,name:'Fixture clock '+index,level:1,baseXp:0});
  await submit({type:'BIND',pg:'pg-clock-'+index,uid:'ST02FixturePlayer'+index});
 }
 assert.equal(Object.keys(archive.owners).length,9);
 assert.equal(archive.bindings.ST02FixturePlayer8,'pg-clock-8');
 assert.equal(archive.owners['pg-clock-9'],'ST02FixturePlayer9');
 await assert.rejects(adapter.submit(archive.revision,[{type:'ADD_PLAYER',id:'pg-clock-10',
   name:'Fixture outside capacity',level:1,baseXp:0}]),/ROSTER_FULL/);
 assert.equal(Object.keys((await adapter.snapshot()).players).length,9);
 await attempt('I06','PASS','Ottavo e nono PG registrati e associati. Decimo PG rifiutato.');
 await submit({type:'SET_SESSION_CONFIG',config:{capacity:9,quorumMode:'custom',quorum:3}});
 await env.withSecurityRulesDisabled(ctx=>ctx.database().ref().update({
  'calendar/v1':{revision:1,clock:{date:epoch}},
  'masterAccess/v1/ST02LABMASTER000000000000000':true,
 }));
 let journalState={pending:[],conflicts:[]};
 let lock=Promise.resolve();
 Object.defineProperty(globalThis.navigator,'locks',{configurable:true,value:{request(_name,fn){
  const next=lock.then(fn);lock=next.catch(()=>{});return next;
 }}});
 const io=clockTransport(sdk,master,()=>ready.ok);
 const scope=()=>archive.current?.state==='active'?archive.current.id:'';
 const controller=createCampaignClock({io,
  journal:{clockLock:'fixture-integration-clock',clockWriter:async()=> 'fixture-device',
   readClock:()=>journalState,changeClock:async fn=>{journalState=fn(journalState);}},
  session:scope,archived:id=>archive.sessions[id],now:()=>adapter.now()});
 let ordinal=0;
 const setPosition=async (type,position)=>{
  const prior=await io.read(), at=adapter.now();
  const intent={type,id:'fixture-calendar-'+(++ordinal),at,session:scope(),
   generation:prior.clock?.snapshot.generation??1,position};
  await io.write(clockTransition(prior.clock,intent,'fixture-device',at,prior.calendar,scope()));
 };
 const members=['pg-demo-one','pg-clock-2','pg-clock-3'];
 async function launch(id,count){
  await controller.guardSession('',()=>submit({type:'OPEN_SHARED',id,title:id,at:adapter.now()}));
  for(let i=0;i<count;i++)await player(i+1).ref(path+'/invites/'+members[i]+'/'+id+'/joined').set(true);
  await controller.guardSession('',()=>submit({type:count===3?'START_SHARED':'START_SHARED_OVERRIDE',
   id,at:adapter.now(),present:members.slice(0,count),
   ...(count===3?{}:{required:3,commandId:'fixture-clock-confirmation'})}));
  await controller.startSession(id);
  assert.equal((await io.read()).clock.control.session,id);
 }
 async function closeAt(position){
  const closingId=scope();
  await setPosition('set-time',position);
  const published=(await io.read()).clock;
  await controller.guardSession(closingId,()=>submit({type:'FINALIZE_SHARED',id:closingId,at:published.snapshot.anchor,totalXp:3}));
  await controller.wake();
  const stopped=(await io.read()).clock;
  assert.equal(stopped.snapshot.mode,'stopped');
  assert.equal(stopped.snapshot.position,position);
 }
 try{
  await setPosition('initialize',epoch*DAY+22*hour);
  await launch('fixture-A',3);
  await closeAt(epoch*DAY+22*hour);
  const returning=player(2);
  const ownProgress=path+'/progress/'+members[1]+'/xp';
  const afterA=(await returning.ref(ownProgress).once('value')).val();
  const disconnected=returning.ref('.info/connected');
  returning.goOffline();
  await setPosition('set-time',epoch*DAY+15*hour);
  await launch('fixture-B',1);
  await closeAt(epoch*DAY+23*hour+45*60_000);
  assert.deepEqual(archive.sessions['fixture-B'].awards,{'pg-demo-one':3});
  await setPosition('set-time',epoch*DAY+22*hour);
  await launch('fixture-A-next',3);
  assert.equal((await io.read()).clock.snapshot.position,epoch*DAY+22*hour);
  const online=new Promise((resolve,reject)=>{
    const callback=snapshot=>{if(snapshot.val()){disconnected.off('value',callback);resolve();}};
    disconnected.on('value',callback,reject);
  });
  returning.goOnline();
  await online;
  assert.equal((await returning.ref(ownProgress).once('value')).val(),afterA);
  assert.equal((await returning.ref(path+'/invites/'+members[1]+'/fixture-B').once('value')).val(),null);
  assert.equal((await returning.ref('narrative/v1/snapshot/position').once('value')).val(),epoch*DAY+22*hour);
  await attempt('I05','PASS','Caso A/B eseguito con adapter Master e clock su emulator, restore manuale 22:00 e soli presenti premiati.');
 }finally{controller.destroy();delete globalThis.navigator.locks;}
}finally{
 await adapter?.logout();
 await env.cleanup();
}
