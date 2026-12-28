import {CLOUD_COMMANDS,campaignShared,projectProgress} from './shared-session.js';
import {bindingTransition,migrationPatch} from './transaction.js';
import {campaignBindings} from './bindings.js';
import {firebaseConfig,masterUid} from './firebase-config.js';
import {canonical,validateArchive,verifyBackup,ordinaryCloudRestore} from './backup.js';
import {MASTER_PATH,CLOUD_APP_NAME,resolveEnvironment} from './environment.js';
const base='https://www.gstatic.com/firebasejs/13.4.0/';
export const PATH=MASTER_PATH;
export async function connect(onSession,onState,onConnection,onError){
 if(resolveEnvironment(location)!=='campaign')throw Error('Origine non autorizzata');
 return createCloud(onSession,onState,onConnection,onError,()=>Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-database.js')]),firebaseConfig,masterUid);
}
// Roster, messages and shared session commands use the same Master transaction. Restore is closed-state only.
export async function createCloud(onSession,onState,onConnection,onError,loadSdk,config,uid,mode='campaign'){
 let emulatorTransport;
 if(mode==='emulator'){
  emulatorTransport=await import('../../player-050-rules-rc/deployment.mjs');
  emulatorTransport.assertEmulatorConfig(config,location,'master');
  if(uid!==(await emulatorTransport.readEmulatorProfile(location,'master')).masterUid)throw Error('Master emulatore non autorizzato');
 }else if(!config||config.projectId!=='nightmares-companion'||config.databaseURL!=='https://nightmares-companion-default-rtdb.europe-west1.firebasedatabase.app'||!/^AIza[A-Za-z0-9_-]{35}$/.test(config.apiKey)||uid!==masterUid)throw Error('Configurazione non predisposta');
 const [{initializeApp},a,d]=await loadSdk();
 d.forceWebSockets();
 const app=initializeApp(config,mode==='emulator'?CLOUD_APP_NAME+'-emulator':CLOUD_APP_NAME),auth=a.initializeAuth(app,{persistence:a.browserSessionPersistence}),db=d.getDatabase(app);
 if(emulatorTransport)emulatorTransport.configureEmulators(a,d,auth,db,config,location,'master');
 let stops=[],generation=0,online=false,loaded=false,clockReady=false,offset=0;
 function availability(){onConnection(online&&loaded&&clockReady);}
 function clear(){generation++;for(const stop of stops)stop();stops=[];online=loaded=clockReady=false;offset=0;onConnection(false);onSession(false);}
 a.onAuthStateChanged(auth,async user=>{
  clear();const g=generation;if(!user)return;
  if(user.uid!==uid){onError('Account non autorizzato.');try{await a.signOut(auth);}catch{onError('Accesso negato. Chiudi la scheda.');}return;}
  onSession(true);
  const denied=()=>{if(g===generation){clear();onError('Archivio reale non disponibile o autorizzazione negata.');try{a.signOut(auth).catch(()=>onError('Disconnessione non confermata: chiudi la scheda.'));}catch{onError('Disconnessione non confermata: chiudi la scheda.');}}};
  // No references to campaignTest or inboxes are created by this adapter.
  stops.push(d.onValue(d.ref(db,'.info/connected'),s=>{if(g===generation){online=s.val()===true;availability();}},denied));
  stops.push(d.onValue(d.ref(db,'.info/serverTimeOffset'),s=>{if(g===generation){clockReady=typeof s.val()==='number'&&Number.isFinite(s.val());offset=clockReady?s.val():0;availability();}},denied));
  stops.push(d.onValue(d.ref(db,MASTER_PATH),s=>{if(g===generation){try{onState(campaignShared(campaignBindings(validateArchive(s.val()))));loaded=true;availability();}catch{denied();}}},denied));
 },()=>{clear();onError('Sessione non verificabile.');});
 function requireReady(g=generation){if(g!==generation||auth.currentUser?.uid!==uid||!online||!loaded||!clockReady)throw Error('NOT_READY');}
 async function snapshot(){const g=generation;requireReady(g);const value=await d.get(d.ref(db,MASTER_PATH));requireReady(g);return campaignShared(campaignBindings(validateArchive(value.val())));}
 async function restore(expected,backup){
  const g=generation;requireReady(g);const checked=await verifyBackup(backup,'campaign');const before=validateArchive(expected);requireReady(g);
  const target=d.ref(db,MASTER_PATH);const first=await d.get(target);requireReady(g);
  ordinaryCloudRestore(first.val(),before,checked); // fail before starting if stale
  let reason='TRANSACTION_ABORTED';
  const result=await d.runTransaction(target,raw=>{try{requireReady(g);return projectProgress(ordinaryCloudRestore(raw,before,checked));}catch(e){reason=e.message;return undefined;}},{applyLocally:false});
  requireReady(g);if(!result.committed)throw Error(reason);
  return validateArchive(result.snapshot.val());
 }
 return {
  snapshot,restore,
  now:()=>Math.round(Date.now()+offset),
  login:async(email,password)=>{const c=await a.signInWithEmailAndPassword(auth,email,password);if(c.user.uid!==uid){await a.signOut(auth);throw Error('Account non autorizzato');}},
  logout:()=>a.signOut(auth),
  submit:async(expected,commands)=>{
   if(!Array.isArray(commands)||commands.length!==1||!CLOUD_COMMANDS.includes(commands[0]?.type))throw Error('ARCHIVE_READ_ONLY');
   const g=generation;requireReady(g);const target=d.ref(db,MASTER_PATH);const first=await d.get(target);requireReady(g);
   const raw=first.val();
   const proposed=bindingTransition(raw,expected,commands);
   if(commands[0].type==='MIGRATE_SESSION_CONFIG'){
    await d.update(target,migrationPatch(validateArchive(raw),proposed));
    requireReady(g);
    const observed=await snapshot();
    if(canonical(observed)!==canonical(proposed))throw Error('SESSION_MIGRATION_READBACK');
    return observed;
   }
   let reason='TRANSACTION_ABORTED';const result=await d.runTransaction(target,raw=>{try{requireReady(g);return bindingTransition(raw,expected,commands);}catch(e){reason=e.message;return undefined;}},{applyLocally:false});
   requireReady(g);if(!result.committed)throw Error(reason);return campaignBindings(validateArchive(result.snapshot.val()));
  },
  sendMessage:async()=>{throw Error('COMMUNICATIONS_DISABLED');}
 };
}
