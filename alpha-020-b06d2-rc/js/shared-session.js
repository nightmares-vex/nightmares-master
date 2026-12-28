import {apply,xpTotal,QUORUM} from './session-domain.js';
import {safeId} from './messages.js';
import {ownCharacter} from './bindings.js';
const own=(o,k)=>Object.hasOwn(o,k);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min;
const fail=c=>{throw Error(c);};
const equalKeys=(a,b)=>a.length===b.length&&[...a].sort().every((x,i)=>x===[...b].sort()[i]);
export const SHARED_COMMANDS=['OPEN_SHARED','START_SHARED','START_SHARED_OVERRIDE','CANCEL_SHARED','FINALIZE_SHARED','LEVEL_UP'];
export const CLOUD_COMMANDS=['ADD_PLAYER','BIND','UNBIND','ARCHIVE_PLAYER','SEND_MESSAGE','MIGRATE_SESSION_CONFIG','SET_SESSION_CONFIG',...SHARED_COMMANDS];
export function nextLevelXp(level){return int(level,1)&&level<20?500*level*(level+1):null;}
export function levelEligible(level,xp){const threshold=nextLevelXp(level);return threshold!==null&&int(xp)&&xp>=threshold;}
export function projectProgress(s){const entries=Object.entries(s.players).map(([id,p])=>[id,{xp:xpTotal(s,id),level:p.level}]);if(entries.length)s.progress=Object.fromEntries(entries);else delete s.progress;return s;}
export function validateProgress(p){if(!obj(p)||Object.keys(p).length!==2||!int(p.xp)||!int(p.level,1))fail('INVALID_PROGRESS');return p;}
export function validateInviteBox(box){if(!obj(box)||Object.keys(box).length>1)fail('INVALID_INVITES');for(const [id,v] of Object.entries(box)){if(!safeId(id)||!obj(v)||typeof v.title!=='string'||!v.title.trim()||v.title.length>120||!int(v.openedAt,1)||typeof v.joined!=='boolean'||!['lobby','active'].includes(v.state)||Object.keys(v).length!==(v.state==='active'?5:4)|| (v.state==='active'&&(!int(v.startedAt,1)||v.startedAt<v.openedAt)) ||Object.keys(v).some(k=>!['title','openedAt','state','joined','startedAt'].includes(k)) || (v.state==='lobby'&&own(v,'startedAt')))fail('INVALID_INVITES');}return box;}
export function joinedIds(s){if(!s.current)return [];if(!s.invites||s.current.state==='active')return Object.keys(s.current.attendance??{}).sort();return Object.entries(s.invites).filter(([,b])=>b[s.current.id]?.joined===true).map(([pg])=>pg).sort();}
export function validateShared(s,totals){
 if(own(s,'progress')){if(!obj(s.progress)||!equalKeys(Object.keys(s.progress),Object.keys(s.players)))fail('INVALID_PROGRESS');for(const [pg,p] of Object.entries(s.progress)){validateProgress(p);if(p.level!==s.players[pg].level||p.xp!==totals.get(pg))fail('INVALID_PROGRESS');}if(!Object.keys(s.progress).length)delete s.progress;}
 if(!own(s,'invites'))return s;
 const a=s.current;if(!a||!obj(s.invites)||!equalKeys(Object.keys(s.invites),Object.keys(s.owners??{}))||Object.keys(s.invites).length<(s.schemaVersion===2?1:QUORUM)||!s.progress)fail('INVALID_INVITES');
 const joined=[];for(const [pg,b] of Object.entries(s.invites)){validateInviteBox(b);const v=b[a.id];if(!v||!s.players[pg]?.active||v.title!==a.title||v.openedAt!==a.openedAt||v.state!==a.state||(a.state==='active'&&v.startedAt!==a.startedAt))fail('INVALID_INVITES');if(v.joined)joined.push(pg);}
 if(a.state==='lobby'&&Object.keys(a.attendance).length)fail('INVALID_INVITES');
 if(a.state==='active'&&(!equalKeys(joined,Object.keys(a.attendance))||!equalKeys(joined,Object.keys(a.startedWith))))fail('INVALID_INVITES');return s;
}
export function campaignShared(s){if(s.current&&!s.invites)fail('INVALID_INVITES');return s;}
export function joinSession(s,uid,pg,sid){if(!ownCharacter(s,uid)||ownCharacter(s,uid).id!==pg)fail('NOT_BOUND');const a=s.current,v=s.invites?.[pg]?.[sid];if(!a||a.id!==sid||a.state!=='lobby'||!v||v.state!=='lobby'||v.joined!==false)fail('JOIN_NOT_AVAILABLE');v.joined=true;return s;}
export function ownSession(s,uid,pg){if(ownCharacter(s,uid)?.id!==pg)fail('NOT_BOUND');return {invites:s.invites?.[pg]??{},progress:s.progress?.[pg]??{xp:xpTotal(s,pg),level:s.players[pg].level}};}
export function applyShared(s,c){
 if(c.type==='LEVEL_UP'){if(s.current)fail('ROSTER_LOCKED');const p=s.players[c.id];if(!p?.active||!levelEligible(p.level,xpTotal(s,c.id))||c.level!==p.level+1)fail('LEVEL_NOT_ELIGIBLE');return projectProgress(apply(s,{type:'SET_LEVEL',id:c.id,level:c.level}));}
 if(c.type==='OPEN_SHARED'){if(!safeId(c.id))fail('INVALID_SESSION');const ids=Object.keys(s.owners??{}).filter(id=>s.players[id]?.active);if(ids.length<(s.schemaVersion===2?1:QUORUM))fail('QUORUM_NOT_MET');s=apply(s,{...c,type:'OPEN_LOBBY'});s.invites=Object.fromEntries(ids.map(pg=>[pg,{[c.id]:{title:s.current.title,openedAt:s.current.openedAt,state:'lobby',joined:false}}]));return projectProgress(s);}
 const a=s.current;if(!a||a.id!==c.id||!s.invites)fail('INVALID_SESSION_STATE');
 if(c.type==='START_SHARED'||c.type==='START_SHARED_OVERRIDE'){if(a.state!=='lobby')fail('INVALID_SESSION_STATE');const ids=joinedIds(s);if(!Array.isArray(c.present)||!equalKeys(ids,c.present))fail('ATTENDANCE_CHANGED');s=apply(s,{type:'ATTENDANCE',id:c.id,present:ids});s=apply(s,{...c,type:c.type==='START_SHARED_OVERRIDE'?'START_OVERRIDE':'START'});for(const b of Object.values(s.invites)){b[c.id].state='active';b[c.id].startedAt=s.current.startedAt;}return s;}
 if(c.type==='CANCEL_SHARED'){if(a.state!=='lobby')fail('INVALID_SESSION_STATE');s=apply(s,{type:'ATTENDANCE',id:c.id,present:joinedIds(s)});s=apply(s,{...c,type:'CANCEL_LOBBY'});delete s.invites;return projectProgress(s);}
 if(c.type==='FINALIZE_SHARED'){if(a.state!=='active')fail('INVALID_SESSION_STATE');s=apply(s,{...c,type:'FINALIZE'});delete s.invites;return projectProgress(s);}
 fail('INVALID_COMMAND');
}
// On same revision joins and receipts are monotonic. Never merge across a Master revision.
export function mergeJoins(old,next){if(old.revision!==next.revision)return next;const n=structuredClone(next);for(const [pg,b] of Object.entries(old.invites??{}))for(const [sid,v] of Object.entries(b)){const x=n.invites?.[pg]?.[sid];if(x&&v.joined&&x.state===v.state&&x.openedAt===v.openedAt)x.joined=true;}return n;}
