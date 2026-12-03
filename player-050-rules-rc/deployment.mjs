// Staging replaces this profile at build time. Browser inputs only decide whether to activate it.
export const DEPLOYMENT = Object.freeze({
    name: 'production',
    origin: 'https://mickylink7.github.io',
    projectId: 'nightmares-companion',
    authDomain: 'nightmares-companion.firebaseapp.com',
    databaseURL: 'https://nightmares-companion-default-rtdb.europe-west1.firebasedatabase.app',
});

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
    if (role === 'player' && location.search === '?emulator=1' && location.hostname !== '[::1]') return 'emulator';
    return 'blocked';
}

export function assertFirebaseConfig(config) {
    if (config?.projectId !== DEPLOYMENT.projectId || config.authDomain !== DEPLOYMENT.authDomain ||
        config.databaseURL !== DEPLOYMENT.databaseURL) throw Error('FIREBASE_ENVIRONMENT_MISMATCH');
}
