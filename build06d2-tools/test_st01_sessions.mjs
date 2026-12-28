import assert from 'node:assert/strict';
import test from 'node:test';
import {initialState, sessionPolicy, xpTotal} from '../alpha-020-b06d2-rc/js/session-domain.js';
import {bindingTransition, migrationPatch} from '../alpha-020-b06d2-rc/js/transaction.js';
import {joinSession} from '../alpha-020-b06d2-rc/js/shared-session.js';
import {canonical, makeBackup, validateArchive, verifyBackup, restoreTransition} from '../alpha-020-b06d2-rc/js/backup.js';
import {createCampaignClock} from '../alpha-050-rules-rc/js/campaign-clock.mjs';
import {DAY, transition as clockTransition} from '../alpha-050-rules-rc/js/campaign-clock-domain.mjs';

const at = 100000;
const ident = i => 'pg-demo-' + i;
const account = i => 'ST02FixturePlayer' + i;
const initial = {...initialState(), revision:0};
const cfg = (capacity, quorum) => quorum === undefined ? {capacity,quorumMode:'default'} : {capacity,quorumMode:'custom',quorum};
const run = (state, command) => bindingTransition(state.revision ? state : null,state.revision,[command]);
const add = i => ({type:'ADD_PLAYER',id:ident(i),name:'Fixture ' + i,level:1,baseXp:0});
const migrate = (state, config=cfg(7)) => run(state,{type:'MIGRATE_SESSION_CONFIG',config});
const configure = (state, config) => run(state,{type:'SET_SESSION_CONFIG',config});
const open = (state,id='demo-session') => run(state,{type:'OPEN_SHARED',title:'Fixture',at,id});
const normal = (state,present) => run(state,{type:'START_SHARED',id:state.current.id,at:at+1,present});
const override = (state,present,required) => run(state,{type:'START_SHARED_OVERRIDE',id:state.current.id,
  at:at+1,present,required,commandId:'demo-approval'});
const join = (state, ...ids) => {
  const next=structuredClone(state);
  for(const i of ids)joinSession(next,account(i),ident(i),next.current.id);
  return next;
};
const finalize = (state,totalXp) => run(state,{type:'FINALIZE_SHARED',id:state.current.id,at:at+4,totalXp});
function roster(size, state=initial, bind=true) {
  for(let i=1;i<=size;i++){
    state=run(state,add(i));
    if(bind)state=run(state,{type:'BIND',pg:ident(i),uid:account(i)});
  }
  return state;
}
function rejectsUnchanged(state, operation, error){
  const before=canonical(state);
  assert.throws(operation,error);
  assert.equal(canonical(state),before);
}

test('legacy 7/5, explicit migration patch has exactly three fields and retains old history',()=>{
  let state=roster(7);
  assert.deepEqual(sessionPolicy(state),{capacity:7,quorum:5});
  rejectsUnchanged(state,()=>run(state,add(8)),/ROSTER_FULL/);
  const legacy=normal(join(open(state),1,2,3,4,5),[1,2,3,4,5].map(ident));
  state=finalize(legacy,37);
  const next=migrate(state);
  assert.deepEqual(migrationPatch(state,next),{schemaVersion:2,revision:state.revision+1,config:cfg(7)});
  assert.deepEqual(next.sessions,state.sessions);
  assert.deepEqual(next.progress,state.progress);
  assert.throws(()=>migrationPatch(state,{...next,players:{}}),/SESSION_MIGRATION_CHANGED/);
  assert.throws(()=>migrate(next),/SESSION_MIGRATION_REQUIRED/);
});

test('L01/L02: compatible capacity reductions and bounded active roster preserve custom quorum',()=>{
  let state=migrate(roster(7));
  for(const [capacity,quorum] of [[8,6],[9,7]])assert.deepEqual(sessionPolicy(configure(state,cfg(capacity))),{capacity,quorum});
  state=configure(state,cfg(9,5));
  state=run(run(state,add(8)),add(9));
  rejectsUnchanged(state,()=>configure(state,cfg(8,5)),/CAPACITY_BELOW_ROSTER/);
  rejectsUnchanged(state,()=>run(state,add(10)),/ROSTER_FULL/);
  const malformed=structuredClone(state);
  malformed.players[ident(10)]={name:'Fixture extra',active:true,baseXp:0,level:1};
  rejectsUnchanged(malformed,()=>run(malformed,{type:'SET_SESSION_CONFIG',config:cfg(9,5)}),/ROSTER_FULL/);
  state=run(state,{type:'ARCHIVE_PLAYER',pg:ident(9),reason:'retired'});
  const before=structuredClone(state);
  state=configure(state,cfg(8,5));
  assert.deepEqual(sessionPolicy(state),{capacity:8,quorum:5});
  assert.deepEqual(state.players,before.players);
  assert.deepEqual(state.owners,before.owners);
  assert.deepEqual(state.bindings,before.bindings);
});

test('malformed capacity, mode and quorum and settings during a lobby fail closed',()=>{
  const state=migrate(roster(3));
  for(const invalid of [cfg(2),cfg(10),cfg(9,0),cfg(8,9),cfg(7.5),{...cfg(7),quorum:5},{capacity:7,quorumMode:'bad'}]){
    rejectsUnchanged(state,()=>configure(state,invalid),/INVALID_SESSION_CONFIG/);
  }
  const lobby=open(state);
  rejectsUnchanged(lobby,()=>configure(lobby,cfg(7,1)),/ROSTER_LOCKED/);
  rejectsUnchanged(open(roster(5)),()=>migrate(open(roster(5))),/ROSTER_LOCKED/);
});

test('L03/L04: explicit single-session exception, honest threshold and no zero or replay',()=>{
  const lobby=open(migrate(roster(3),cfg(9,5)));
  rejectsUnchanged(lobby,()=>normal(lobby,[]),/NO_PARTICIPANTS/);
  rejectsUnchanged(lobby,()=>override(lobby,[],5),/NO_PARTICIPANTS/);
  const joined=join(lobby,1);
  rejectsUnchanged(joined,()=>normal(joined,[ident(1)]),/QUORUM_NOT_MET/);
  rejectsUnchanged(joined,()=>override(joined,[ident(1)],4),/INVALID_QUORUM_EXCEPTION/);
  const active=override(joined,[ident(1)],5);
  assert.equal(active.current.quorumException.present,1);
  assert.equal(active.current.quorumException.required,5);
  assert.deepEqual(active.config,cfg(9,5));
  rejectsUnchanged(active,()=>override(active,[ident(1)],5),/INVALID_SESSION_STATE/);
  rejectsUnchanged(active,()=>bindingTransition(active,joined.revision,[{type:'FINALIZE_SHARED',id:active.current.id,at:at+4,totalXp:9}]),/REVISION_CONFLICT/);
  const forged=structuredClone(active);
  forged.current.quorumException.present=2;
  rejectsUnchanged(forged,()=>finalize(forged,9),/INVALID_QUORUM_EXCEPTION/);
  rejectsUnchanged(active,()=>configure(active,cfg(9,1)),/ROSTER_LOCKED/);
});

test('L05: omitted invite and changed joins at unchanged Master revision are rejected',()=>{
  const lobby=join(open(migrate(roster(3),cfg(8,5))),1);
  const invalid=structuredClone(lobby);
  delete invalid.invites[ident(2)];
  rejectsUnchanged(invalid,()=>override(invalid,[ident(1)],5),/INVALID_INVITES/);
  const stale=join(lobby,2);
  assert.equal(stale.revision,lobby.revision);
  rejectsUnchanged(stale,()=>override(stale,[ident(1)],5),/ATTENDANCE_CHANGED/);
});

test('L07/L08: monotone history, same attendance on closure, exact awards, no double XP',()=>{
  let lobby=join(open(migrate(roster(3),cfg(7,1))),1);
  let live=normal(lobby,[ident(1)]);
  const forged=structuredClone(live);
  forged.current.attendance={[ident(2)]:true};
  rejectsUnchanged(forged,()=>finalize(forged,13),/INVALID_ATTENDANCE/);
  let state=finalize(live,13);
  assert.equal(xpTotal(state,ident(1)),13);
  assert.equal(xpTotal(state,ident(2)),0);
  assert.deepEqual(state.sessions[live.current.id].awards,{[ident(1)]:13});
  rejectsUnchanged(state,()=>run(state,{type:'DELETE_SESSION',id:live.current.id}),/ARCHIVE_READ_ONLY/);
  rejectsUnchanged(state,()=>run(state,{type:'FINALIZE_SHARED',id:live.current.id,at:at+4,totalXp:13}),/INVALID_SESSION_STATE/);
  const closed=structuredClone(state.sessions);
  lobby=join(open(state,'demo-session-2'),1,2);
  live=normal(lobby,[ident(1),ident(2)]);
  state=finalize(live,5);
  assert.deepEqual(state.sessions['demo-session'],closed['demo-session']);
  assert.deepEqual(state.sessions['demo-session-2'].awards,{[ident(1)]:2,[ident(2)]:2});
  assert.equal(state.sessions['demo-session-2'].remainder,1);
  const invalid=structuredClone(state);
  delete invalid.sessions['demo-session'];
  rejectsUnchanged(invalid,()=>validateArchive(invalid),/INVALID_PROGRESS/);
});

test('backup v5 roundtrip, genuine v4 import and valid closed session absent at destination',async()=>{
  const base=migrate(roster(3),cfg(7,1));
  const finished=finalize(normal(join(open(base),1),[ident(1)]),11);
  const backup=await makeBackup(finished,'campaign',at);
  assert.equal(backup.backupVersion,5);
  assert.deepEqual((await verifyBackup(backup,'campaign')).archive,finished);
  const restore=restoreTransition(base,base,backup.archive,5);
  assert.equal(restore.revision,base.revision+1);
  assert.deepEqual(restore.sessions,finished.sessions);
  assert.deepEqual(restore.progress,finished.progress);
  const tampered=structuredClone(backup);
  tampered.archive.players[ident(1)].name='Fixture cambiata';
  await assert.rejects(verifyBackup(tampered,'campaign'),/DIGEST_MISMATCH/);
  const legacy=await makeBackup(roster(3),'campaign',at);
  assert.equal(legacy.backupVersion,4);
  const imported=restoreTransition(base,base,(await verifyBackup(legacy,'campaign')).archive,4);
  assert.equal(imported.schemaVersion,2);
  assert.deepEqual(imported.config,base.config);
  assert.throws(()=>restoreTransition(legacy.archive,legacy.archive,finished,5),/RESTORE_MIGRATION_REQUIRED/);
});

test('clock domain: +6 seconds for exactly one complete round and recovery at the confirmed balance',()=>{
  const day=210957, calendar={revision:1,clock:{date:day}};
  const writer='fixture-clock-device';
  const base=day*DAY;
  const start=clockTransition(null,{id:'init',type:'initialize',at,position:base},writer,at,calendar,'round-session');
  const fight=clockTransition(start.clock,{id:'fight',type:'fight',at:at+10,generation:1,session:'round-session',
    battle:'fixture-battle'},writer,at+10,calendar,'round-session');
  const round={id:'round-one',type:'round',at:at+20,generation:1,session:'round-session',battle:'fixture-battle',round:1};
  const next=clockTransition(fight.clock,round,writer,at+20,calendar,'round-session');
  assert.equal(next.clock.snapshot.position,fight.clock.snapshot.position+6000);
  assert.throws(()=>clockTransition(next.clock,round,writer,at+20,calendar,'round-session'),/CLOCK_ROUND_SEQUENCE/);
  const expired=next.clock.snapshot.leaseUntil+1;
  const recovered=clockTransition(next.clock,{id:'recover',type:'recover-close',at:expired,generation:1,
    session:'round-session'},'fixture-recovery-device',expired,calendar,'');
  assert.equal(recovered.clock.snapshot.position,next.clock.snapshot.position);
  assert.equal(recovered.clock.snapshot.mode,'stopped');
  assert.equal(recovered.clock.snapshot.generation,2);
});

test('clock A/B: block orphan, recovery pending and ACK uncertainty; canonical retroactive correction',async()=>{
  const day=210957, hours=3_600_000;
  let real=100000;
  let scope='', writer='fixture-writer', archived={};
  let remote={clock:null,calendar:{revision:1,clock:{date:day},births:{}}};
  let journalState={pending:[],conflicts:[]};
  let nextLock=Promise.resolve();
  Object.defineProperty(globalThis.navigator,'locks',{configurable:true,value:{request(_name, fn){
    const waiting=nextLock.then(fn);
    nextLock=waiting.catch(()=>{});
    return waiting;
  }}});
  const journal={
    clockLock:'fixture-clock-lock',clockWriter:async()=>writer,
    readClock:()=>journalState,changeClock:async fn=>{journalState=fn(journalState);},
  };
  const publish=async next=>{remote={clock:structuredClone(next.clock),calendar:next.calendar??remote.calendar};};
  const controller=createCampaignClock({io:{ready:()=>true,read:async()=>structuredClone(remote),
    write:publish,watch:()=>()=>{}},journal,session:()=>scope,archived:id=>archived[id],now:()=>real});
  const manual=async (type, fields)=>publish(clockTransition(remote.clock,
    {type,id:'fixture-'+type+'-'+real,generation:remote.clock?.snapshot.generation??1,session:scope,at:real,...fields},
    'fixture-writer',real,remote.calendar,scope));
  try{
    await manual('initialize',{position:day*DAY+22*hours});
    await controller.guardSession('',async()=>{scope='A';});
    await controller.startSession('A');
    assert.equal(remote.clock.control.session,'A');
    assert.equal(remote.clock.snapshot.mode,'ordinary');
    const withoutExtraWrites=remote.clock.snapshot.revision;
    real+=1000;
    assert.equal(remote.clock.snapshot.revision,withoutExtraWrites);
    // Close after the authoritative campaign has archived A. Reconcile before changing date/time.
    archived.A={state:'closed',endedAt:real};
    scope='';
    writer='fixture-other-device';
    await assert.rejects(controller.guardSession('',()=>assert.fail('orphan bypass')),/CLOCK_SESSION_PENDING/);
    writer='fixture-writer';
    await controller.wake();
    assert.equal(remote.clock.snapshot.mode,'stopped');
    const returnPoint=remote.clock.snapshot.position;
    assert.equal(returnPoint,day*DAY+22*hours+3000);
    journalState.conflicts.push({type:'close',scope:'A'});
    await assert.rejects(controller.guardSession('',()=>assert.fail('unconfirmed recovery')),/CLOCK_SESSION_PENDING/);
    journalState.conflicts=[];
    await manual('set-time',{position:day*DAY+15*hours});
    await controller.guardSession('',async()=>{scope='B';});
    await controller.startSession('B');
    real+=1000;
    await manual('set-time',{position:day*DAY+23*hours+45*60_000});
    archived.B={state:'closed',endedAt:real};
    scope='';
    await controller.wake();
    assert.equal(remote.clock.snapshot.mode,'stopped');
    assert.equal(remote.clock.snapshot.position,day*DAY+23*hours+45*60_000);
    journalState.pending.push({type:'recover-close',session:'B'});
    await assert.rejects(controller.guardSession('',()=>assert.fail('pending replay')),/CLOCK_SESSION_PENDING/);
    journalState.pending=[];
    await manual('set-time',{position:day*DAY+22*hours});
    await controller.guardSession('',async()=>{scope='A-next';});
    await controller.startSession('A-next');
    assert.equal(remote.clock.snapshot.position,day*DAY+22*hours);
    assert.equal(remote.clock.control.session,'A-next');
    assert.deepEqual(Object.keys(archived),['A','B']);
  }finally{controller.destroy();delete globalThis.navigator.locks;}
});
