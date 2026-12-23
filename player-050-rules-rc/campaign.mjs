import { captureDialogEscape, createInviteDialog } from './invite-dialog.mjs';
import { createMailDialog } from './mail-dialog.mjs';
import { cloudRitualNotices, createRitualNotices, previewRitualNotices } from './ritual-notices.mjs';

import { cloudPlayerCalendar, playerCalendar, previewPlayerCalendar } from './calendar-panel.mjs';
import { DEPLOYMENT, assertFirebaseConfig, configureEmulators, emulatorDatabaseURL, loadCompanionSdk,
    readEmulatorProfile, resolveDeployment } from './deployment.mjs';

import { cloudCombatIndicator, combatIndicator, previewCombatIndicator } from './combat-indicator.mjs';

const byId = id => document.getElementById(id);
const status = byId('campaign-status');
const report = byId('campaign-action');
const login = byId('campaign-login');
const preview = byId('campaign-preview');
const logout = byId('campaign-logout');
const mail = byId('campaign-mail');
const mailLink = byId('campaign-mail-link');
const messages = byId('campaign-messages');
const session = byId('campaign-session');
const path = location.pathname.replace(/index\.html$/, '');
const environment = resolveDeployment(location, 'player');
const previewMode = environment === 'preview';
const emulator = environment === 'emulator';
const cloud = environment === 'campaign';
const masterModules = '../alpha-020-b06d2-rc/js/';
const offlineKey = `nightmares-combat-session:${path}:${location.search}`;
const logoffKey = offlineKey + ':sign-out';
const labels = {
    'signed-out': cloud ? 'Accedi per aprire la scheda associata dal Master.' :
        'Scheda solo locale. Accedi per aprire la scheda associata dal Master.',
    connecting: 'Connessione alla campagna…', loading: 'Verifica dell’associazione…',
    offline: 'Campagna offline. Messaggi, inviti ed EXP verranno riletti alla riconnessione.',
    unbound: 'Nessun personaggio associato a questo account. Rivolgiti al Master.',
    denied: 'Personaggio non disponibile o associazione revocata.',
    unauthorized: 'Account non autorizzato come Player.',
};

const calendar = playerCalendar(byId('campaign-calendar'));
let combatSource = previewMode ? previewCombatIndicator : null;
let calendarSource = previewMode ? previewPlayerCalendar : null;
const placeView=byId('campaign-place');
const showPlace=value=>{
    const label=typeof value?.label==='string' && value.label.length<=100 && Object.keys(value).length===1 ? value.label : '';
    placeView.textContent=label?'Località · '+label:'Località non disponibile';
    placeView.hidden=false;
};
let placeSource=null;
let stopPlace, observedPlace='';
function setPlace(account,pg){
    const key=account&&pg&&placeSource?account+':'+pg:'';
    if(key===observedPlace&&key)return;
    observedPlace=key;
    stopPlace?.();
    stopPlace=undefined;
    showPlace(null);
    if(key)stopPlace=placeSource(value=>{if(observedPlace===key)showPlace(value);});
}
let identity = null;
let uid = null;
let live = false;
let generation = 0;
let receive = null;
let participate = null;
let eligibility = null;
const pending = new Set();
const sessionPopup = byId('session-invite-dialog');
const combatPopup = byId('combat-notification-dialog');
const ritualPopup = byId('ritual-notification-dialog');
const mailPopup = byId('mail-notification-dialog');
const modalRoot = byId('modalRoot');
const ritualTitle = byId('ritual-notification-title');
const ritualText = byId('ritual-notification-description');
const ritualReview = ritualPopup.querySelector('[data-ritual-review]');
const sessionSummary = byId('campaign-session-summary');
const summaryText = sessionSummary.querySelector('p');
const combat = combatIndicator(byId('campaign-combat'), combatPopup, byId('app'), scheduleNotices,
    () => toast('Combattimento concluso.'));
const mailDialog = createMailDialog(mailPopup, messageCard, scheduleNotices);
const invitationDialog = createInviteDialog(sessionPopup, id => {
    if (!live || !navigator.onLine) throw Error('NOT_AVAILABLE');
    return participate(id);
}, () => { report.textContent = 'Partecipazione confermata.'; }, scheduleNotices);

let ritualRequests = [];
let ritualWarning = false;
let shownRitual = null;
const deferredRituals = new Set();
const ritualPanel = byId('campaign-rituals');

function updateRitualCue() {
    const cue = byId('campaign-ritual-cue');
    if (!cue) return;
    const count = ritualRequests.length;
    cue.hidden = !live || !navigator.onLine || (!count && !ritualWarning);
    cue.textContent = cue.hidden ? 'Rituali' : count ? 'Rituali · ' + count : 'Rituali · avviso';
    cue.setAttribute('aria-label', cue.hidden ? 'Rituali' : count ?
        'Rituali, ' + count + ' da gestire' : 'Rituali, avviso');
}

document.addEventListener('campaign-ritual-cue-render', updateRitualCue);
byId('app').addEventListener('click', event => {
    const cue = event.target.closest('#campaign-ritual-cue');
    if (!cue) return;
    event.preventDefault();
    if (cue.hidden || !live || !navigator.onLine) return;
    const request = ritualRequests[0];
    if (request) document.dispatchEvent(new CustomEvent('campaign-focus-ritual', { detail: request.focus }));
    else if (ritualWarning) document.dispatchEvent(new CustomEvent('campaign-focus-ritual', { detail: () => {
        ritualPanel.open = true;
        return ritualPanel.querySelector('summary');
    } }));
});

const rituals = createRitualNotices(ritualPanel, (requests, warning) => {
    ritualRequests = requests;
    ritualWarning = warning;
    updateRitualCue();
    if (shownRitual && !requests.some(request => request.key === shownRitual)) {
        shownRitual = null;
        ritualPopup.close();
    }
    scheduleNotices();
});
let noticeScheduled = false;

function scheduleNotices() {
    if (noticeScheduled) return;
    noticeScheduled = true;
    queueMicrotask(() => {
        noticeScheduled = false;
        if (!live || modalRoot.childElementCount || document.querySelector('dialog[open]')) return;
        combat.open(true);
        if (!combatPopup.open) invitationDialog.open();
        if (!combatPopup.open && !sessionPopup.open) combat.open();
        if (combatPopup.open || sessionPopup.open) return;
        const request = ritualRequests.find(candidate => !deferredRituals.has(candidate.key));
        if (request) {
            shownRitual = request.key;
            ritualTitle.textContent = request.resolved ? 'Esito rituale personale' : 'Partecipazione al rituale';
            ritualText.textContent = request.resolved
                ? 'Il Master ha comunicato la tua quota. Consulta le indicazioni prima di applicarla sulla scheda.'
                : 'Il Master richiede la tua partecipazione. Consulta il ruolo e il contributo richiesto.';
            ritualReview.textContent = request.resolved ? 'VISUALIZZA ESITO' : 'VISUALIZZA RITUALE';
            ritualPopup.showModal();
        } else mailDialog.show();
    });
}

function dismissRitual(review = false) {
    const request = ritualRequests.find(candidate => candidate.key === shownRitual);
    if (!request) return;
    deferredRituals.add(shownRitual);
    shownRitual = null;
    ritualPopup.close();
    if (review) document.dispatchEvent(new CustomEvent('campaign-focus-ritual', { detail: request.focus }));
}

function toast(text) {
    document.dispatchEvent(new CustomEvent('campaign-toast', { detail: text }));
}

ritualReview.addEventListener('click', () => dismissRitual(true));
ritualPopup.querySelector('[data-ritual-later]').addEventListener('click', () => dismissRitual());
captureDialogEscape(ritualPopup, dismissRitual);
for (const dialog of [combatPopup, sessionPopup, ritualPopup, mailPopup]) {
    dialog.addEventListener('close', scheduleNotices);
}
new MutationObserver(scheduleNotices).observe(modalRoot, { childList: true });
sessionSummary.querySelector('button').addEventListener('click', () => { sessionSummary.hidden = true; });
let currentSession = null;
let sessionDurationRefresh = null;
let finishedSession = null;
let lastXp = null;

function personal(detail) {
    document.dispatchEvent(new CustomEvent('campaign-personal', { detail }));
}

function sessionValue(key, value) {
    try {
        if (value === undefined) return sessionStorage.getItem(key);
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, value);
    } catch {
        return null;
    }
    return null;
}

function offlinePersonal() {
    try {
        const saved = JSON.parse(sessionValue(offlineKey));
        const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
        if (!saved || !validId(saved.uid) || !validId(saved.character?.id) ||
            typeof saved.character.name !== 'string' || saved.character.name.length > 80 ||
            sessionValue(logoffKey)) return false;
        personal({ ...saved, offline: true });
        return true;
    } catch {
        return false;
    }
}

function clearShared() {
    clearInterval(sessionDurationRefresh);
    sessionDurationRefresh = null;
    calendar.setIdentity(null, null);
    setPlace(null,null);
    combat.setIdentity(null, null);
    mailDialog.setMessages(null);
    invitationDialog.close();
    mail.open = false;
    mail.hidden = mailLink.hidden = session.hidden = true;
    messages.replaceChildren();
    session.replaceChildren();
    report.textContent = '';
    currentSession = finishedSession = lastXp = null;
    summaryText.textContent = '';
    sessionSummary.hidden = true;
    deferredRituals.clear();
}

function renderIdentity(state, account) {
    const character = state.status === 'bound' ? state.character : null;
    if (state.status !== 'bound' || identity?.id !== character?.id || uid !== account) {
        ++generation;
        clearShared();
    }
    identity = character;
    uid = account;
    live = Boolean(character) && navigator.onLine;
    calendar.setIdentity(account, live ? character : null, calendarSource);
    setPlace(account,live ? character.id:null);
    combat.setIdentity(account, live ? character : null, combatSource);
    rituals.setIdentity(live ? account : null, live ? character.id : null);
    if (live) {
        status.textContent = `${character.name} · Livello ${character.level} · Campagna sincronizzata`;
        sessionValue(offlineKey, JSON.stringify({ uid: account, character: { id: character.id, name: character.name } }));
        personal({ uid: account, character });
        return;
    }
    const stateName = character ? 'offline' : state.status;
    status.textContent = labels[stateName] ?? labels.denied;
    if (stateName === 'offline' && offlinePersonal()) return;
    if (!['offline', 'connecting', 'loading'].includes(stateName)) sessionValue(offlineKey, null);
    personal({ blocked: Boolean(account) && stateName !== 'signed-out' });
}

function action(label, command, id, success, failure, feedback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    const epoch = generation;
    const key = `${epoch}:${label}:${id}`;
    button.disabled = !live || pending.has(key);
    button.addEventListener('click', async () => {
        if (epoch !== generation || !live || !navigator.onLine || pending.has(key)) return;
        pending.add(key);
        button.disabled = true;
        feedback.textContent = 'Conferma in corso…';
        try {
            await command(id);
            if (epoch === generation && live) feedback.textContent = success;
        } catch {
            if (epoch === generation && live) {
                feedback.textContent = failure;
                button.disabled = false;
            }
        } finally {
            pending.delete(key);
        }
    });
    return button;
}

function paragraph(text) {
    const element = document.createElement('p');
    element.textContent = text;
    return element;
}

function messageCard(id, message, feedback = report) {
    const article = document.createElement('article');
    const stamp = document.createElement('small');
    stamp.textContent = new Date(message.createdAt).toLocaleString('it-IT');
    article.className = 'campaign-mail-card';
    stamp.className = 'campaign-mail-date';
    article.append(stamp, paragraph(message.text));
    article.append(message.read ? paragraph('Presa visione confermata.') :
        action('Ho preso visione', receive, id, 'Ricevuta confermata.', 'Ricevuta non confermata. Verifica la connessione.', feedback));
    return article;
}

function renderMail(state) {
    mail.hidden = mailLink.hidden = !live || state.status === 'idle';
    if (mail.hidden) mail.open = false;
    messages.replaceChildren();
    const entries = Object.entries(state.messages).sort((a, b) => b[1].createdAt - a[1].createdAt);
    mailDialog.setMessages(!mail.hidden && state.status === 'ready' ? entries : null);
    if (mail.hidden) return;
    const unread = entries.filter(([, message]) => !message.read).length;
    const summary = unread ? `Messaggi (${unread} da leggere)` : 'Messaggi';
    byId('campaign-mail-summary').textContent = mailLink.textContent = summary;
    if (state.status !== 'ready' || !entries.length) {
        messages.append(paragraph(state.status === 'loading' ? 'Caricamento…' :
            state.status === 'denied' ? 'Casella non disponibile.' : 'Nessun messaggio.'));
        return;
    }
    for (const [id, message] of entries) messages.append(messageCard(id, message));
}

function renderSession(state) {
    clearInterval(sessionDurationRefresh);
    sessionDurationRefresh = null;
    session.hidden = !live || state.status === 'idle';
    session.replaceChildren();
    if (session.hidden || state.status !== 'ready') {
        invitationDialog.close();
        currentSession = finishedSession = lastXp = null;
        summaryText.textContent = '';
        sessionSummary.hidden = true;
        combat.setSession(null);
        rituals.setSession(null);
    }
    if (session.hidden) return;
    if (state.status !== 'ready') {
        session.append(paragraph(state.status === 'loading' ? 'Sessione in verifica…' : 'Sessione non disponibile.'));
        return;
    }
    if (state.progress) {
        const { xp, level } = state.progress;
        session.append(paragraph(`${xp.toLocaleString('it-IT')} EXP totali`));
        if (eligibility(level, xp)) session.append(paragraph('Puoi avanzare di livello! Chiedi conferma al Master.'));
    } else session.append(paragraph('EXP non ancora sincronizzati.'));
    const entries = Object.entries(state.invites);
    const active = entries.find(([, invite]) => invite.state === 'active' && invite.joined);
    const xp = state.progress?.xp ?? null;
    if (lastXp !== null && xp > lastXp) toast('Assegnati ' + (xp - lastXp).toLocaleString('it-IT') + ' EXP.');
    lastXp = xp;
    if (currentSession && !Object.hasOwn(state.invites, currentSession[0]) && !active) {
        finishedSession = currentSession[1].title;
        sessionSummary.hidden = false;
    }
    currentSession = active ?? null;
    if (finishedSession && !sessionSummary.hidden) {
        summaryText.textContent = 'Sessione conclusa · ' + finishedSession +
            (xp === null ? '' : ' · ' + xp.toLocaleString('it-IT') + ' EXP totali');
    }
    combat.setSession(active?.[0] ?? null);
    rituals.setSession(active?.[0] ?? null);
    const lobby = entries.find(([, invite]) => invite.state === 'lobby');
    invitationDialog.show(lobby ? { id: lobby[0], joined: lobby[1].joined } : null, `${uid}:${identity?.id}`);
    for (const [id, invite] of entries) {
        const heading = document.createElement('h3');
        heading.textContent = invite.title;
        session.append(heading);
        if (invite.state === 'lobby' && !invite.joined) {
            session.append(paragraph('Invito alla sessione.'));
        } else if (invite.state === 'lobby') session.append(paragraph('Partecipazione confermata. In attesa del Master.'));
        else session.append(paragraph(invite.joined ? 'Sessione in corso. Partecipante.' : 'Sessione in corso. Non partecipante.'));
        if (id === active?.[0]) {
            const duration = paragraph('');
            const refresh = () => {
                const elapsed = Date.now() - invite.startedAt;
                if (!live || !navigator.onLine || !Number.isSafeInteger(invite.startedAt) ||
                    invite.startedAt < 1 || elapsed < 0) {
                    duration.textContent = 'Durata reale indicativa · Non disponibile';
                    return;
                }
                const minutes = Math.floor(elapsed / 60000);
                duration.textContent = 'Durata reale indicativa · ' + Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';
            };
            session.append(duration);
            refresh();
            sessionDurationRefresh = setInterval(refresh, 15000);
        }
    }
}

async function setupPreview() {
    const [{ openPreviewArchive }, bindings, inbox, sessions] = await Promise.all([
        import(masterModules + 'preview-store.js'), import(masterModules + 'bindings.js'),
        import(masterModules + 'messages.js'), import(masterModules + 'shared-session.js'),
    ]);
    const archive = openPreviewArchive();
    rituals.connect(previewRitualNotices(archive));
    let selected = null;
    let refreshId = 0;
    eligibility = sessions.levelEligible;
    preview.hidden = false;
    status.textContent = 'Anteprima locale. Usa un’identità fittizia associata nell’archivio di anteprima.';
    async function refresh() {
        const serial = ++refreshId;
        if (!selected) return;
        try {
            const state = await archive.read();
            if (serial !== refreshId) return;
            const character = bindings.ownCharacter(state, selected);
            renderIdentity({ status: character ? 'bound' : 'unbound', character }, selected);
            if (!character) return;
            status.textContent = `${character.name} · Livello ${character.level} · Anteprima locale`;
            renderMail({ status: 'ready', messages: inbox.ownInbox(state, selected, character.id) });
            renderSession({ status: 'ready', ...sessions.ownSession(state, selected, character.id) });
        } catch {
            if (serial === refreshId) renderIdentity({ status: 'denied' }, selected);
        }
    }
    preview.addEventListener('submit', event => {
        event.preventDefault();
        const next = preview.elements.uid.value.trim();
        if (!next.startsWith('local-test-') || !bindings.validUid(next)) {
            status.textContent = 'Usa un’identità fittizia local-test-…';
            return;
        }
        selected = next;
        renderIdentity({ status: 'loading' }, selected);
        logout.hidden = false;
        void refresh();
    });
    logout.addEventListener('click', () => {
        selected = null;
        ++refreshId;
        logout.hidden = true;
        preview.elements.uid.value = '';
        renderIdentity({ status: 'signed-out' }, null);
    });
    function write(change, id) {
        if (!identity || !live || !selected || !navigator.onLine) throw Error('NOT_AVAILABLE');
        const epoch = generation;
        const account = selected;
        const character = identity.id;
        return archive.update(state => {
            if (epoch !== generation || selected !== account || !live) throw Error('IDENTITY_CHANGED');
            return change(state, account, character, id);
        }).then(refresh);
    }
    receive = id => write(inbox.acknowledge, id);
    participate = id => write(sessions.joinSession, id);
    archive.subscribe(() => { void refresh(); });
    window.addEventListener('offline', () => renderIdentity({ status: 'offline' }, selected));
    window.addEventListener('online', () => { void refresh(); });
}

async function setupCloud() {
    const config = emulator ? await readEmulatorProfile(location, 'player') : await import(masterModules + 'firebase-config.js');
    if (!emulator) assertFirebaseConfig(config.firebaseConfig);
    const sdk = loadCompanionSdk(environment);
    const [[{ initializeApp }, authSdk, dbSdk], { createIdentityReader }, { createInboxReader },
        { createSessionReader }, { levelEligible }, { validUid }] = await Promise.all([
        sdk,
        import(masterModules + 'identity-reader.js'), import(masterModules + 'inbox-reader.js'),
        import(masterModules + 'session-reader.js'), import(masterModules + 'shared-session.js'), import(masterModules + 'bindings.js'),
    ]);
    const app = initializeApp(config.firebaseConfig, 'nightmares-player-combat-' + (emulator ? 'emulator' : DEPLOYMENT.name));
    const auth = authSdk.initializeAuth(app, { persistence: authSdk.browserSessionPersistence });
    dbSdk.forceWebSockets();
    const db = dbSdk.getDatabase(app);
    if (emulator) configureEmulators(authSdk, dbSdk, auth, db, config.firebaseConfig, location, 'player');
    const restURL = emulator ? emulatorDatabaseURL(config.firebaseConfig, location, 'player') : config.firebaseConfig.databaseURL;
    rituals.connect(cloudRitualNotices(dbSdk, db, auth, restURL));
    calendarSource = cloudPlayerCalendar(dbSdk, db);
    placeSource=receive=>{
        let stopLabel;
        let generation=0;
        const stopConnection=dbSdk.onValue(dbSdk.ref(db,'.info/connected'),snapshot=>{
            const ticket=++generation;
            stopLabel?.();
            stopLabel=undefined;
            receive(null);
            if(snapshot.val()===true)stopLabel=dbSdk.onValue(dbSdk.ref(db,'campaignContext/v1/place'),
                value=>{if(ticket===generation)receive(value.val());},()=>{if(ticket===generation)receive(null);});
        },()=>receive(null));
        return ()=>{++generation;stopConnection();stopLabel?.();};
    };
    combatSource = cloudCombatIndicator(dbSdk, db);
    eligibility = levelEligible;
    const inbox = createInboxReader(dbSdk, db, auth, renderMail);
    const sessions = createSessionReader(dbSdk, db, auth, renderSession);
    const reader = createIdentityReader(dbSdk, db, auth, state => {
        if (state.status === 'signed-out') return;
        renderIdentity(state, auth.currentUser?.uid ?? null);
        inbox.setIdentity(state);
        sessions.setIdentity(state);
    });
    receive = id => inbox.ack(id);
    participate = id => sessions.join(id);

    function clearConnection() {
        reader.stop();
        inbox.stop();
        sessions.stop();
        login.elements.password.value = '';
    }
    function onOffline() {
        const account = auth.currentUser?.uid ?? null;
        login.hidden = true;
        clearConnection();
        renderIdentity({ status: 'offline' }, account);
    }
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', () => {
        if (auth.currentUser && !sessionValue(logoffKey)) reader.start();
        else if (!auth.currentUser) {
            login.hidden = false;
            renderIdentity({ status: 'signed-out' }, null);
        }
    });
    authSdk.onAuthStateChanged(auth, async user => {
        clearConnection();
        if (!user) {
            sessionValue(logoffKey, null);
            renderIdentity({ status: 'signed-out' }, null);
            login.hidden = !navigator.onLine;
            logout.hidden = true;
            return;
        }
        login.hidden = true;
        logout.hidden = false;
        if (sessionValue(logoffKey) || user.uid === config.masterUid || !validUid(user.uid)) {
            renderIdentity({ status: 'unauthorized' }, user.uid);
            await authSdk.signOut(auth).catch(() => { status.textContent = 'Sessione non disponibile. Chiudi la scheda per uscire.'; });
            return;
        }
        if (navigator.onLine) reader.start();
        else onOffline();
    }, () => {
        clearConnection();
        renderIdentity({ status: 'denied' }, auth.currentUser?.uid ?? null);
    });
    login.addEventListener('submit', async event => {
        event.preventDefault();
        if (!navigator.onLine) return;
        const submit = login.querySelector('button');
        submit.disabled = true;
        try {
            await authSdk.signInWithEmailAndPassword(auth, login.elements.email.value.trim(), login.elements.password.value);
        } catch {
            status.textContent = 'Accesso non riuscito. Verifica account e connessione.';
        } finally {
            login.elements.password.value = '';
            submit.disabled = false;
        }
    });
    logout.onclick = async () => {
        sessionValue(logoffKey, '1');
        clearConnection();
        renderIdentity({ status: 'signed-out' }, null);
        logout.disabled = true;
        try {
            await authSdk.signOut(auth);
            login.elements.email.value = '';
        } catch {
            status.textContent = 'Disconnessione non confermata. Chiudi la scheda.';
        } finally {
            logout.disabled = false;
        }
    };
}

function unavailable() {
    clearShared();
    status.textContent = cloud ? 'Campagna non disponibile. Verifica la connessione e riapri la schermata di accesso.' :
        'Campagna non disponibile. La scheda personale resta locale.';
}

if (previewMode) {
    const connect = () => { void setupPreview().catch(unavailable); };
    if (navigator.onLine) connect();
    else {
        status.textContent = labels.offline;
        offlinePersonal();
        window.addEventListener('online', connect, { once: true });
    }
} else if (cloud || emulator) {
    const connect = () => {
        status.textContent = labels.connecting;
        void setupCloud().catch(unavailable);
    };
    if (navigator.onLine) connect();
    else {
        status.textContent = labels.offline;
        if (offlinePersonal()) {
            logout.hidden = false;
            logout.onclick = () => {
                sessionValue(logoffKey, '1');
                sessionValue(offlineKey, null);
                personal({});
                logout.hidden = true;
            };
        }
        window.addEventListener('online', connect, { once: true });
    }
}
