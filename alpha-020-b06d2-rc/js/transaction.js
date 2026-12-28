import {SHARED_COMMANDS,CLOUD_COMMANDS,applyShared,projectProgress,campaignShared} from './shared-session.js';
import {sendMessage} from './messages.js';
import {initialState,normalize,apply} from './session-domain.js';
import {canonical,validateArchive} from './backup.js';
import {applyBinding,archiveCharacter,campaignBindings,validCampaignUid} from './bindings.js';
export function readState(raw){
 if(raw===null||raw===undefined)return {...initialState(),revision:0};
 const s=normalize(raw);
 if(!Number.isSafeInteger(s.revision)||s.revision<1)throw Error('INVALID_REVISION');
 for(const field of ['players','sessions'])if(typeof s[field]!=='object'||Array.isArray(s[field]))throw Error('INVALID_SCHEMA');
 return s;
}
// Pure transaction callback. Never rebase a user's action onto an unseen revision.
export function transition(raw,expected,commands){
 const s=readState(raw);
 if(!Number.isSafeInteger(expected)||expected<0||!Array.isArray(commands)||!commands.length)throw Error('INVALID_COMMAND');
 if(s.revision!==expected)throw Error('REVISION_CONFLICT');
 if(!Number.isSafeInteger(s.revision+1))throw Error('REVISION_OVERFLOW');
 const before=validateArchive(s);
 if(commands.length!==1&&commands.some(c=>c?.type==='MIGRATE_SESSION_CONFIG'))throw Error('INVALID_COMMAND');
 let next=before;
 for(const c of commands){
  if(next.invites&&['OPEN_LOBBY','ATTENDANCE','START','START_OVERRIDE','CANCEL_LOBBY','FINALIZE','SET_LEVEL'].includes(c?.type))throw Error('SHARED_SESSION_REQUIRED');
  next=SHARED_COMMANDS.includes(c?.type)?applyShared(next,c):
    c?.type==='SEND_MESSAGE'?sendMessage(structuredClone(next),c):
    ['BIND','UNBIND'].includes(c?.type)?applyBinding(structuredClone(next),c):
    c?.type==='ARCHIVE_PLAYER'?archiveCharacter(structuredClone(next),c):apply(next,c);
  if(next.progress)projectProgress(next);
 }
 const result=validateArchive({...next,revision:s.revision+1});
 for(const [id,session] of Object.entries(before.sessions)){
  if(!Object.hasOwn(result.sessions,id)||canonical(result.sessions[id])!==canonical(session))throw Error('HISTORY_CHANGED');
 }
 return result;
}

// The cloud grant for migration accepts only these three paths in one update.
export function migrationPatch(before, after) {
 const {schemaVersion,revision,config,...preserved}=after;
 const {schemaVersion:previousSchema,revision:previousRevision,...previous}=before;
 if(previousSchema!==1||schemaVersion!==2||revision!==previousRevision+1||
    canonical(previous)!==canonical(preserved))throw Error('SESSION_MIGRATION_CHANGED');
 return {schemaVersion,revision,config};
}

// Cloud roster, messages and shared session commands. Legacy manual attendance stays preview-only.
export function bindingTransition(raw,expected,commands){
 const before=campaignShared(campaignBindings(validateArchive(raw)));
 if(!Array.isArray(commands)||commands.length!==1||!CLOUD_COMMANDS.includes(commands[0]?.type))throw Error('ARCHIVE_READ_ONLY');
 const c=commands[0];if(before.current&&['ADD_PLAYER','BIND','UNBIND','ARCHIVE_PLAYER','LEVEL_UP'].includes(c.type))throw Error('ROSTER_LOCKED');
 if(c.type==='ADD_PLAYER'&&(!c.id?.startsWith('pg-')||c.level!==1||c.baseXp!==0))throw Error('INVALID_PLAYER');
 if(['BIND','UNBIND'].includes(c.type)&&!validCampaignUid(c.uid))throw Error('INVALID_UID');
 const next=transition(raw,expected,commands);
 return campaignShared(campaignBindings(validateArchive(c.type==='MIGRATE_SESSION_CONFIG'?next:projectProgress(next))));
}
