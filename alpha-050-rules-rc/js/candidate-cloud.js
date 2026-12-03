import { createCloud } from '../../alpha-020-b06d2-rc/js/cloud-store.js';
import { firebaseConfig, masterUid } from '../../alpha-020-b06d2-rc/js/firebase-config.js';
import { CLOUD_APP_NAME, resolveEnvironment } from './environment.js';
import { cloudCombat } from './combat-store.mjs';
import { cloudCalendar } from './calendar-store.js';
import { assertFirebaseConfig } from '../../player-050-rules-rc/deployment.mjs';
import { watchPrivateSession } from './private-session.mjs';

const sdk = 'https://www.gstatic.com/firebasejs/13.4.0/';

export async function connect(onSession, onState, onConnection, onError, onPrivate) {
    if (resolveEnvironment(location) !== 'campaign') throw Error('Origine non autorizzata');
    assertFirebaseConfig(firebaseConfig);
    const [app, auth, database] = await Promise.all([
        import(sdk + 'firebase-app.js'), import(sdk + 'firebase-auth.js'), import(sdk + 'firebase-database.js'),
    ]);
    let instance;
    let connected = false;
    let suspended=false;
    let stopPrivate;
    const initializeApp = config => {
        instance = app.initializeApp(config, CLOUD_APP_NAME);
        return instance;
    };
    const ready = () => connected && auth.getAuth(instance).currentUser?.uid === masterUid && navigator.onLine;
    function refreshPrivate() {
        if(!ready()||suspended){stopPrivate?.();stopPrivate=undefined;return;}
        if(stopPrivate)return;
        stopPrivate=watchPrivateSession({sdk:database,db:database.getDatabase(instance),
            user:auth.getAuth(instance).currentUser,databaseURL:firebaseConfig.databaseURL,onSession:onPrivate});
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
        firebaseConfig, masterUid);
}
