import { createCloud } from '../../alpha-020-b06d2-rc/js/cloud-store.js';
import { firebaseConfig as productionConfig, masterUid as productionMaster } from '../../alpha-020-b06d2-rc/js/firebase-config.js';
import { CLOUD_APP_NAME, resolveEnvironment } from './environment.js';
import { cloudCombat } from './combat-store.mjs';
import { cloudCalendar } from './calendar-store.js';
import { assertFirebaseConfig, emulatorDatabaseURL, loadCompanionSdk, readEmulatorProfile } from '../../player-050-rules-rc/deployment.mjs';
import { watchPrivateSession } from './private-session.mjs';

export async function connect(onSession, onState, onConnection, onError, onPrivate) {
    const mode = resolveEnvironment(location);
    if (mode !== 'campaign' && mode !== 'emulator') throw Error('Origine non autorizzata');
    const emulator = mode === 'emulator';
    const { firebaseConfig, masterUid } = emulator ? await readEmulatorProfile(location, 'master') :
        { firebaseConfig: productionConfig, masterUid: productionMaster };
    if (!emulator) assertFirebaseConfig(firebaseConfig);
    const restURL = emulator ? emulatorDatabaseURL(firebaseConfig, location, 'master') : firebaseConfig.databaseURL;
    const [app, auth, database] = await loadCompanionSdk(mode);
    let instance;
    let connected = false;
    let suspended=false;
    let stopPrivate;
    const initializeApp = config => {
        instance = app.initializeApp(config, emulator ? CLOUD_APP_NAME + '-emulator' : CLOUD_APP_NAME);
        return instance;
    };
    const ready = () => connected && auth.getAuth(instance).currentUser?.uid === masterUid && navigator.onLine;
    function refreshPrivate() {
        if(!ready()||suspended){stopPrivate?.();stopPrivate=undefined;return;}
        if(stopPrivate)return;
        stopPrivate=watchPrivateSession({sdk:database,db:database.getDatabase(instance),
            user:auth.getAuth(instance).currentUser,databaseURL:restURL,onSession:onPrivate});
    }
    const session = ok => {
        if (!ok) { stopPrivate?.();stopPrivate=undefined;onSession(false); return; }
        const db = database.getDatabase(instance);
        onSession(true, cloudCalendar(database, db, ready), cloudCombat(database, db, ready));
    };
    const connection = ok => {
        connected = ok;
        refreshPrivate();
        onConnection(ok);
    };
    window.addEventListener('offline',refreshPrivate);
    window.addEventListener('online',refreshPrivate);
    window.addEventListener('pagehide',()=>{suspended=true;refreshPrivate();});
    window.addEventListener('pageshow',()=>{suspended=false;refreshPrivate();});
    return createCloud(session, onState, connection, onError, () => [{ initializeApp }, auth, database],
        firebaseConfig, masterUid, mode);
}
