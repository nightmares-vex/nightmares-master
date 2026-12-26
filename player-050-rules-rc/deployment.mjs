// The Hosting projection pins this profile to its approved environment.
export const DEPLOYMENT = Object.freeze({
    name: 'production',
    origin: 'https://mickylink7.github.io',
    projectId: 'nightmares-companion',
    authDomain: 'nightmares-companion.firebaseapp.com',
    databaseURL: 'https://nightmares-companion-default-rtdb.europe-west1.firebasedatabase.app',
});

// Replace this literal only in an explicitly authorized release projection.
export const RELEASE_CAMPAIGN_TIME = false;

export function campaignTimeFeatures(mode, local) {
    if (mode === 'campaign') return { clock: RELEASE_CAMPAIGN_TIME, visual: RELEASE_CAMPAIGN_TIME };
    const clock = mode === 'emulator' && local?.campaignClockLab === true;
    return { clock, visual: clock && local?.campaignVisualLab === true };
}

const folders = { master: 'alpha-050-rules-rc', player: 'player-050-rules-rc' };

export function resolveDeployment(location, role) {
    if (!Object.hasOwn(folders, role) || location.hash) return 'blocked';
    const localPath = '/' + folders[role] + '/';
    const hostedPath = '/nightmares-master' + localPath;
    const matches = prefix => location.pathname === prefix || location.pathname === prefix + 'index.html';
    if (location.origin === DEPLOYMENT.origin && matches(hostedPath) && location.search === '') return 'campaign';
    const loopback = location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (!loopback || !(matches(localPath) || matches(hostedPath))) return 'blocked';
    if (location.search === '?preview=1') return 'preview';
    if (location.search === '?emulator=1' && location.hostname !== '[::1]') return 'emulator';
    return 'blocked';
}

export function assertFirebaseConfig(config) {
    if (config?.projectId !== DEPLOYMENT.projectId || config.authDomain !== DEPLOYMENT.authDomain ||
        config.databaseURL !== DEPLOYMENT.databaseURL) throw Error('FIREBASE_ENVIRONMENT_MISMATCH');
}

const localRoot = '/__nightmares-local/';
const demoProject = 'demo-nightmares-b06d2';
const demoNamespace = demoProject + '-default-rtdb';
const emulatorHost = '127.0.0.1';
const databasePort = 9000;
const authOrigin = 'http://127.0.0.1:9099';
const productionSdk = 'https://www.gstatic.com/firebasejs/13.4.0/';

export function assertEmulatorConfig(config, location, role) {
    if (resolveDeployment(location, role) !== 'emulator' || config?.projectId !== demoProject ||
        config.apiKey !== 'emulator-only' || config.databaseURL !== 'https://' + demoNamespace + '.firebaseio.com' ||
        Object.keys(config).length !== 3) throw Error('FIREBASE_EMULATOR_CONFIG_MISMATCH');
}

export async function readEmulatorProfile(location, role) {
    if (resolveDeployment(location, role) !== 'emulator') throw Error('FIREBASE_EMULATOR_ORIGIN');
    const { firebaseConfig, masterUid, campaignClockLab, campaignVisualLab } = await import(localRoot + 'profile.mjs');
    assertEmulatorConfig(firebaseConfig, location, role);
    if (typeof masterUid !== 'string' || !/^[A-Za-z0-9]{28}$/.test(masterUid)) throw Error('FIREBASE_EMULATOR_MASTER');
    return { firebaseConfig, masterUid, campaignClockLab, campaignVisualLab };
}

export function loadCompanionSdk(mode) {
    const base = mode === 'emulator' ? localRoot + 'sdk/' : productionSdk;
    return Promise.all([
        import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-database.js'),
    ]);
}

export function configureEmulators(authSdk, databaseSdk, auth, db, config, location, role) {
    assertEmulatorConfig(config, location, role);
    authSdk.connectAuthEmulator(auth, authOrigin, { disableWarnings: true });
    databaseSdk.connectDatabaseEmulator(db, emulatorHost, databasePort);
}

export function emulatorDatabaseURL(config, location, role) {
    assertEmulatorConfig(config, location, role);
    return 'http://' + emulatorHost + ':' + databasePort + '/?ns=' + demoNamespace;
}
