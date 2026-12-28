// Pure domain layer. No network, credentials, DOM, or clock side effects.
export const MAX_PLAYERS = 7;
export const QUORUM = 5;
export const MIN_CAPACITY = 3;
export const MAX_CAPACITY = 9;
const own = (o,k) => Object.hasOwn(o,k);
const fail = (code) => { throw new Error(code); };
const clone = (x) => structuredClone(x);
const key = (x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(x) && !['__proto__','prototype','constructor'].includes(x);
const integer = (x,min=0) => Number.isSafeInteger(x) && x>=min;
const clean = (x,max) => typeof x === 'string' && x.trim().length>0 && x.trim().length<=max;
export function initialState(){return {schemaVersion:1,players:{},sessions:{}};}
// RTDB omits empty objects; callers must normalize absent map nodes before using the reducer.
export function normalize(raw){
  if(raw==null)return initialState();
  if(raw.schemaVersion!==1&&raw.schemaVersion!==2)fail('SCHEMA_VERSION');
  return {...raw,players:raw.players??{},sessions:raw.sessions??{}};
}
export function sessionConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail('INVALID_SESSION_CONFIG');
  const {capacity, quorumMode, quorum} = config;
  if (!integer(capacity, MIN_CAPACITY) || capacity > MAX_CAPACITY ||
      !own(config, 'capacity') || !own(config, 'quorumMode')) fail('INVALID_SESSION_CONFIG');
  if (quorumMode === 'default' && Object.keys(config).length === 2) return {capacity, quorumMode};
  if (quorumMode === 'custom' && Object.keys(config).length === 3 && own(config, 'quorum') &&
      integer(quorum, 1) && quorum <= capacity) return {capacity, quorumMode, quorum};
  fail('INVALID_SESSION_CONFIG');
}

export function sessionPolicy(state) {
  if (state.schemaVersion === 1) return {capacity: MAX_PLAYERS, quorum: QUORUM};
  const config = sessionConfig(state.config);
  return {capacity: config.capacity, quorum: config.quorumMode === 'custom' ? config.quorum : config.capacity - 2};
}

export const activePlayerCount = state => Object.values(state.players).filter(player => player.active).length;

function at(t){if(!integer(t,1))fail('INVALID_TIME');return t;}
function player(s,id){if(!key(id)||!own(s.players,id))fail('UNKNOWN_PLAYER');return s.players[id];}
function session(s,id,expected){const a=s.current;if(!a||a.id!==id||!expected.includes(a.state))fail('INVALID_SESSION_STATE');return a;}
function uniquePresent(s,ids){
  if(!Array.isArray(ids)||new Set(ids).size!==ids.length)fail('INVALID_ATTENDANCE');
  for(const id of ids)if(!player(s,id).active)fail('INACTIVE_PLAYER');
  return [...ids].sort();
}
export function xpTotal(raw,id){const s=normalize(raw);let total=player(s,id).baseXp;for(const a of Object.values(s.sessions))if(a.awards&&own(a.awards,id)){total+=a.awards[id];if(!integer(total))fail('XP_OVERFLOW');}return total;}
// Commands are validated independently of presentation. A Firebase adapter must run the
// reducer inside a transaction on the Master-only aggregate, with a stable action ID/time.
export function apply(raw,c){
  const s=clone(normalize(raw));
  if(!c||typeof c!=='object')fail('INVALID_COMMAND');
  switch(c.type){
    case 'ADD_PLAYER':{
      if(s.current)fail('ROSTER_LOCKED');
      if(!key(c.id)||own(s.players,c.id)||!clean(c.name,80)||!integer(c.baseXp??0)||!integer(c.level??1,1))fail('INVALID_PLAYER');
      if(activePlayerCount(s)>=sessionPolicy(s).capacity)fail('ROSTER_FULL');
      s.players[c.id]={name:c.name.trim(),active:true,baseXp:c.baseXp??0,level:c.level??1};return s;
    }
    case 'MIGRATE_SESSION_CONFIG':
    case 'SET_SESSION_CONFIG': {
      if (s.current) fail('ROSTER_LOCKED');
      const migrating = c.type === 'MIGRATE_SESSION_CONFIG';
      if (migrating ? s.schemaVersion !== 1 || !integer(s.revision, 1) : s.schemaVersion !== 2) {
        fail('SESSION_MIGRATION_REQUIRED');
      }
      const config = sessionConfig(c.config);
      if (activePlayerCount(s) > config.capacity) fail('CAPACITY_BELOW_ROSTER');
      return {...s, schemaVersion: 2, config};
    }
    case 'SET_LEVEL':{
      const p=player(s,c.id);if(!p.active)fail('INACTIVE_PLAYER');if(!integer(c.level,1))fail('INVALID_LEVEL');p.level=c.level;return s;
    }
    case 'OPEN_LOBBY':{
      if(s.current)fail('SESSION_ALREADY_OPEN');
      if(!key(c.id)||own(s.sessions,c.id)||!clean(c.title,120))fail('INVALID_SESSION');
      s.current={id:c.id,title:c.title.trim(),state:'lobby',openedAt:at(c.at),attendance:{}};
      if(s.schemaVersion===2)s.current.sessionPolicy=sessionPolicy(s);
      return s;
    }
    case 'ATTENDANCE':{
      const a=session(s,c.id,s.schemaVersion===2?['lobby']:['lobby','active']);
      const ids=uniquePresent(s,c.present);
      a.attendance=Object.fromEntries(ids.map(id=>[id,true]));return s;
    }
    case 'START':
    case 'START_OVERRIDE': {
      const a=session(s,c.id,['lobby']);
      const ids=uniquePresent(s,Object.keys(a.attendance??{}));
      const {quorum}=a.sessionPolicy??sessionPolicy(s);
      if(!ids.length)fail('NO_PARTICIPANTS');
      const t=at(c.at);if(t<a.openedAt)fail('INVALID_TIME_ORDER');
      if(c.type==='START_OVERRIDE'){
        if(s.schemaVersion!==2||ids.length>=quorum||c.required!==quorum||!key(c.commandId)||
           !Array.isArray(c.present)||c.present.length!==ids.length||
           [...c.present].sort().some((id,index)=>id!==ids[index]))fail('INVALID_QUORUM_EXCEPTION');
        a.quorumException={mode:'master-confirmed',required:quorum,present:ids.length,confirmedAt:t,commandId:c.commandId};
      }else if(ids.length<quorum)fail('QUORUM_NOT_MET');
      a.startedAt=t;a.startedWith=Object.fromEntries(ids.map(id=>[id,true]));a.state='active';return s;
    }
    case 'CANCEL_LOBBY':{
      const a=session(s,c.id,['lobby']);const t=at(c.at);if(t<a.openedAt)fail('INVALID_TIME_ORDER');s.sessions[c.id]={...a,state:'cancelled',cancelledAt:t};delete s.current;return s;
    }
    case 'FINALIZE':{
      // A retry never awards XP twice. Conflicting retry is rejected.
      if(key(c.id)&&own(s.sessions,c.id)){
        const a=s.sessions[c.id];
        if(a.state!=='closed')fail('INVALID_SESSION_STATE');
        if(a.totalXp!==c.totalXp||(s.schemaVersion===2&&a.endedAt!==c.at))fail('ALREADY_CLOSED_DIFFERENT_XP');
        return s;
      }
      const a=session(s,c.id,['active']);
      const ids=uniquePresent(s,Object.keys(a.attendance??{}));
      if(!ids.length)fail('NO_PARTICIPANTS');
      const t=at(c.at);if(t<a.startedAt)fail('INVALID_TIME_ORDER');
      if(!integer(c.totalXp))fail('INVALID_XP');
      const each=Math.floor(c.totalXp/ids.length);
      const awards=Object.fromEntries(ids.map(id=>[id,each]));
      for(const id of ids)if(!integer(xpTotal(s,id)+each))fail('XP_OVERFLOW');
      // History is the XP ledger; no second mutable balance to increment.
      s.sessions[c.id]={...a,state:'closed',endedAt:t,durationMs:t-a.startedAt,totalXp:c.totalXp,awards,remainder:c.totalXp-each*ids.length};
      delete s.current;return s;
    }
    default:fail('UNKNOWN_COMMAND');
  }
}
export function elapsed(raw,now){const a=normalize(raw).current;return a?.state==='active'?Math.max(0,at(now)-a.startedAt):0;}
