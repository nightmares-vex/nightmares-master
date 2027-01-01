import { captureDialogEscape, createInviteDialog } from './invite-dialog.mjs';
import { createMailDialog } from './mail-dialog.mjs';
import { cloudRitualNotices, createRitualNotices, previewRitualNotices } from './ritual-notices.mjs';

import { cloudPlayerCalendar, playerCalendar, previewPlayerCalendar } from './calendar-panel.mjs';
import { DEPLOYMENT, assertFirebaseConfig, campaignTimeFeatures, configureEmulators, emulatorDatabaseURL, loadCompanionSdk,
    readEmulatorProfile, resolveDeployment } from './deployment.mjs';

import { cloudCombatIndicator, combatIndicator, previewCombatIndicator } from './combat-indicator.mjs';

const byId = id => document.getElementById(id);
const status = byId('campaign-status');
const report = byId('campaign-action');
const login = byId('campaign-login');
const preview = byId('campaign-preview');
const logout = byId('campaign-logout');
const messageCenter = byId('campaign-message-center');
const messages = byId('campaign-messages');
const messageFeedback = byId('campaign-message-feedback');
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
let nextLevelXp = null;
let messageCenterAvailable = false;
let unconfirmedMessages = 0;
const pending = new Set();
const sessionPopup = byId('session-invite-dialog');
const combatPopup = byId('combat-notification-dialog');
const ritualPopup = byId('ritual-notification-dialog');
const mailPopup = byId('mail-notification-dialog');
const levelPopup = byId('level-notification-dialog');
const levelCard = byId('campaign-level-card');
const levelTitle = byId('campaign-level-title');
const levelBar = byId('campaign-exp-progress');
const levelAdvance = byId('campaign-advance');
const levelStatus = levelCard.querySelector('[data-level-status]');
const levelIcon = levelCard.querySelector('[data-level-icon]');
const levelDetail = levelCard.querySelector('[data-level-detail]');
const levelDefer = levelCard.querySelector('[data-level-defer]');
const levelDescription = byId('level-notification-description');
const levelStep = byId('level-notification-step');
const modalRoot = byId('modalRoot');
const ritualTitle = byId('ritual-notification-title');
const ritualText = byId('ritual-notification-description');
const ritualReview = ritualPopup.querySelector('[data-ritual-review]');
const sessionSummary = byId('campaign-session-summary');
const summaryText = sessionSummary.querySelector('p');
const combat = combatIndicator(byId('campaign-combat'), combatPopup, byId('app'), scheduleNotices,
    () => toast('Combattimento concluso.'));
const mailDialog = createMailDialog(mailPopup, messageCard, schedulePriorityNotice);
const invitationDialog = createInviteDialog(sessionPopup, id => {
    if (!live || !navigator.onLine) throw Error('NOT_AVAILABLE');
    return participate(id);
}, () => { report.textContent = 'Partecipazione confermata.'; }, schedulePriorityNotice);

let ritualRequests = [];
let ritualWarning = false;
let ritualListAvailable = false;
let shownRitual = null;
const deferredRituals = new Set();
const ritualPanel = byId('campaign-rituals');
const ritualCenter = byId('campaign-ritual-center');
const ritualScroll = byId('campaign-ritual-scroll');
let ritualOpenedFromCue = false;

function updateRitualCue() {
    const cue = byId('campaign-ritual-cue');
    if (!cue) return;
    const count = ritualRequests.length;
    cue.hidden = !live || !navigator.onLine || !ritualListAvailable;
    cue.toggleAttribute('data-attention', !cue.hidden && Boolean(count || ritualWarning));
    cue.textContent = count ? 'Rituali · ' + count : ritualWarning ? 'Rituali · avviso' : 'Rituali';
    cue.setAttribute('aria-label', count ? 'Rituali, ' + count + ' da gestire' : ritualWarning ? 'Rituali, avviso' : 'Rituali');
    cue.setAttribute('aria-expanded', String(ritualCenter.open));
}

function openRitualCenter(focus, fromCue = false) {
    if (!live || !navigator.onLine || !ritualListAvailable ||
        modalRoot.childElementCount || document.querySelector('dialog[open]')) return;
    ritualOpenedFromCue = fromCue;
    ritualCenter.showModal();
    ritualScroll.scrollTop = 0;
    updateRitualCue();
    const heading = focus?.();
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'nearest' });
}

document.addEventListener('campaign-header-render', () => {
    updateRitualCue();
    updateMessageButton();
});
byId('app').addEventListener('click', event => {
    if (event.target.closest('#campaign-message-open')) {
        if (!messageCenterAvailable || !live || !navigator.onLine || modalRoot.childElementCount ||
            document.querySelector('dialog[open]')) return;
        messageFeedback.textContent = '';
        messageCenter.showModal();
        messages.scrollTop = 0;
        updateMessageButton();
        return;
    }
    const cue = event.target.closest('#campaign-ritual-cue');
    if (cue && !cue.hidden) openRitualCenter(ritualRequests[0]?.focus, true);
});

document.addEventListener('campaign-focus-ritual', event => openRitualCenter(event.detail));
document.addEventListener('campaign-ritual-handoff', () => {
    ritualOpenedFromCue = false;
    if (ritualCenter.open) ritualCenter.close();
});

const rituals = createRitualNotices(ritualPanel, (requests, warning, available) => {
    ritualRequests = requests;
    ritualWarning = warning;
    ritualListAvailable = available;
    byId('campaign-ritual-empty').hidden = !available || !ritualPanel.hidden;
    if (!available && ritualCenter.open) ritualCenter.close();
    updateRitualCue();
    if (shownRitual && !requests.some(request => request.key === shownRitual)) {
        shownRitual = null;
        ritualPopup.close();
    }
    scheduleNotices();
});
let noticeScheduled = false;
let priorityRequested = false;
let levelProgress = null;
let levelIdentityReady = false;
let shownLevel = null;
let levelHandoff = null;
const notifiedLevels = new Map();

function schedulePriorityNotice() {
    if (levelPopup.open || levelHandoff) priorityRequested = true;
    scheduleNotices();
}

function localLevelState() {
    const detail = {};
    document.dispatchEvent(new CustomEvent('campaign-level-query', { detail }));
    return detail.state;
}

const validLevel = value => Number.isInteger(value) && value >= 1 && value <= 20;
const number = value => value.toLocaleString('it-IT');

function levelState() {
    const local = localLevelState();
    if (!local?.pg || !validLevel(local.local)) return null;
    const matched = levelIdentityReady && live && navigator.onLine && local.online && local.uid === uid &&
        local.pg === identity?.id && local.confirmed === identity.level;
    const state = { ...local, kind: 'unknown', title: 'Livello ed EXP da verificare', detail: 'Riconnettiti alla campagna per verificare l’avanzamento.' };
    if (!matched) return state;
    if (!validLevel(local.confirmed)) {
        state.detail = 'Livello confermato dal Master non disponibile.';
        return state;
    }
    const confirmedXp = levelProgress?.level === local.confirmed && Number.isSafeInteger(levelProgress.xp) &&
        levelProgress.xp >= 0 ? levelProgress.xp : null;
    const xpDetail = confirmedXp === null ? '' : ` · ${number(confirmedXp)} EXP totali`;
    if (local.available && local.local < local.confirmed) {
        const scope = offlineKey + ':level-notice:' + encodeURIComponent(uid) + ':' + encodeURIComponent(identity.id);
        const remaining = local.confirmed - local.local;
        return { ...state, kind: 'authorized', scope, remaining, title: 'Avanzamento autorizzato',
            detail: `Scheda locale ${local.local} · Master ${local.confirmed}. ${nextStep(local.local, remaining)}${xpDetail}`, showsXp: confirmedXp !== null };
    }
    if (local.local !== local.confirmed) {
        state.detail = 'Verifica il livello della scheda e quello confermato dal Master.';
        return state;
    }
    if (local.local === 20) return { ...state, kind: 'maximum', title: 'Livello massimo raggiunto', detail: 'Livello 20' + xpDetail + '.', showsXp: confirmedXp !== null };
    if (levelProgress?.level !== local.confirmed || !Number.isSafeInteger(levelProgress.xp) ||
        levelProgress.xp < 0 || !eligibility || !nextLevelXp) {
        state.detail = 'EXP in verifica. Attendi la sincronizzazione.';
        return state;
    }
    const xp = levelProgress.xp;
    const threshold = nextLevelXp(local.confirmed);
    if (!Number.isSafeInteger(threshold)) return state;
    const eligible = eligibility(local.confirmed, xp);
    return { ...state, kind: eligible ? 'waiting' : 'insufficient',
        title: eligible ? 'In attesa della conferma del Master' : 'EXP insufficienti',
        xp, threshold, showsXp: true, detail: `${number(xp)} / ${number(threshold)} EXP${eligible ? '.' : ' · Mancano ' + number(threshold - xp) + ' EXP.'}` };
}

function nextStep(local, remaining) {
    return `Prossimo passo ${local} → ${local + 1} · ${remaining} ${remaining === 1 ? 'avanzamento da applicare' : 'avanzamenti da applicare'}.`;
}

function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

function levelBusy(state) {
    return state.busy || combat.isBusy();
}

function updateLevelCard(state) {
    levelCard.hidden = !state?.home;
    levelCard.dataset.state = state?.kind ?? 'unknown';
    const showBar = state?.home && state.threshold > 0;
    levelBar.hidden = !showBar;
    if (showBar) {
        levelBar.max = state.threshold;
        levelBar.value = Math.min(state.xp, state.threshold);
    }
    setText(levelTitle, showBar ? `Avanzamento al livello ${state.confirmed + 1}` : 'Avanzamento');
    setText(levelIcon, ({ authorized: '↑', waiting: '◷', insufficient: '–', maximum: '✓', unknown: '?' })[state?.kind] ?? '');
    setText(levelStatus, state?.title ?? '');
    setText(levelDetail, state?.detail ?? '');
    const sessionTotal = session.querySelector('[data-campaign-exp-total]');
    if (sessionTotal) sessionTotal.hidden = Boolean(state?.home && state.showsXp);
    const authorized = state?.kind === 'authorized';
    const busy = authorized && (levelBusy(state) || levelHandoff);
    levelAdvance.hidden = !authorized;
    levelAdvance.disabled = !authorized || Boolean(busy);
    levelDefer.hidden = !busy;
    setText(levelDefer, busy ? levelHandoff ? 'Apertura Level Up in corso…' : 'Completa prima la procedura in corso.' : '');
}

function notifiedLevel(scope) {
    const stored = Number(sessionValue(scope));
    return Math.max(notifiedLevels.get(scope) ?? 0, validLevel(stored) ? stored : 0);
}

function rememberLevel(state) {
    const highest = Math.max(notifiedLevel(state.scope), state.confirmed);
    notifiedLevels.set(state.scope, highest);
    sessionValue(state.scope, String(highest));
}

function sameOffer(before, after) {
    return before && after?.kind === 'authorized' && before.scope === after.scope &&
        before.epoch === after.epoch && before.local === after.local && before.confirmed === after.confirmed;
}

function updateLevelPopup(state) {
    shownLevel = state;
    setText(levelDescription, `Il Master ha confermato il livello ${state.confirmed}. La tua scheda è al livello ${state.local}.`);
    setText(levelStep, nextStep(state.local, state.remaining));
}

function closeLevelPopup(returnFocus = false) {
    shownLevel = null;
    if (levelPopup.open) levelPopup.close();
    setText(levelDescription, '');
    setText(levelStep, '');
    if (returnFocus && !levelCard.hidden && !levelAdvance.disabled && !levelAdvance.hidden) {
        levelAdvance.focus({ preventScroll: true });
    }
}

async function beginLevelAdvance(fromPopup = false) {
    const state = levelState();
    if (state?.kind !== 'authorized' || levelHandoff || levelBusy(state) ||
        modalRoot.childElementCount || (fromPopup ? !sameOffer(shownLevel, state) : document.querySelector('dialog[open]'))) {
        if (fromPopup) closeLevelPopup(true);
        scheduleNotices();
        return;
    }
    const handoff = { offer: state };
    levelHandoff = handoff;
    closeLevelPopup();
    updateLevelCard(state);
    const detail = { ...state, current: () => levelHandoff === handoff && !priorityRequested && !ritualRequests.some(request => !deferredRituals.has(request.key)) &&
        !combat.isBusy() && sameOffer(state, levelState()) };
    try {
        document.dispatchEvent(new CustomEvent('campaign-level-request', { detail }));
        await detail.result;
    } catch (error) {
        toast(error.message);
    } finally {
        if (levelHandoff === handoff) levelHandoff = null;
        scheduleNotices();
    }
}

levelAdvance.addEventListener('click', () => void beginLevelAdvance());
levelPopup.querySelector('[data-level-now]').addEventListener('click', () => void beginLevelAdvance(true));
levelPopup.querySelector('[data-level-later]').addEventListener('click', () => closeLevelPopup(true));
captureDialogEscape(levelPopup, () => closeLevelPopup(true));
document.addEventListener('campaign-level-state', scheduleNotices);
document.addEventListener('personal-document-change', scheduleNotices);
document.addEventListener('visibilitychange', scheduleNotices);
window.addEventListener('online', scheduleNotices);
window.addEventListener('offline', scheduleNotices);
window.addEventListener('storage', scheduleNotices);

function scheduleNotices() {
    if (noticeScheduled) return;
    noticeScheduled = true;
    queueMicrotask(() => {
        noticeScheduled = false;
        const advancement = levelState();
        const priority = priorityRequested;
        priorityRequested = false;
        const ritualRequest = ritualRequests.find(candidate => !deferredRituals.has(candidate.key));
        if (levelHandoff && (!sameOffer(levelHandoff.offer, advancement) || priority || ritualRequest ||
            levelBusy(advancement))) levelHandoff = null;
        updateLevelCard(advancement);
        if (levelHandoff) return;
        if (levelPopup.open) {
            if (advancement?.kind !== 'authorized' || shownLevel?.scope !== advancement.scope ||
                shownLevel?.epoch !== advancement.epoch || levelBusy(advancement) ||
                modalRoot.childElementCount || priority || ritualRequest) closeLevelPopup();
            else {
                if (!sameOffer(shownLevel, advancement)) {
                    updateLevelPopup(advancement);
                    rememberLevel(advancement);
                }
                return;
            }
        }
        if (!live || modalRoot.childElementCount || document.querySelector('dialog[open]')) return;
        combat.open(true);
        if (!combatPopup.open) invitationDialog.open();
        if (!combatPopup.open && !sessionPopup.open) combat.open();
        if (combatPopup.open || sessionPopup.open) return;
        const request = ritualRequest;
        if (request) {
            shownRitual = request.key;
            ritualTitle.textContent = request.resolved ? 'Esito rituale personale' : 'Partecipazione al rituale';
            ritualText.textContent = request.resolved
                ? 'Il Master ha comunicato la tua quota. Consulta le indicazioni prima di applicarla sulla scheda.'
                : 'Il Master richiede la tua partecipazione. Consulta il ruolo e il contributo richiesto.';
            ritualReview.textContent = request.resolved ? 'VISUALIZZA ESITO' : 'VISUALIZZA RITUALE';
            ritualPopup.showModal();
        } else {
            mailDialog.show();
            if (!mailPopup.open && advancement?.kind === 'authorized' && !levelBusy(advancement) &&
                !document.hidden && advancement.confirmed > notifiedLevel(advancement.scope)) {
                updateLevelPopup(advancement);
                levelPopup.showModal();
                rememberLevel(advancement);
            }
        }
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
ritualCenter.querySelector('[data-ritual-center-close]').addEventListener('click', () => ritualCenter.close());
ritualCenter.addEventListener('close', () => {
    updateRitualCue();
    const cue = byId('campaign-ritual-cue');
    if (ritualOpenedFromCue && !ritualCenter.open && cue && !cue.hidden &&
        !modalRoot.childElementCount && !document.querySelector('dialog[open]')) cue.focus({ preventScroll: true });
});
captureDialogEscape(ritualCenter, () => ritualCenter.close());
messageCenter.querySelector('[data-message-center-close]').addEventListener('click', () => messageCenter.close());
messageCenter.addEventListener('close', () => {
    updateMessageButton();
    if (messageCenterAvailable && !modalRoot.childElementCount && !document.querySelector('dialog[open]')) {
        byId('campaign-message-open')?.focus({ preventScroll: true });
    }
});
captureDialogEscape(messageCenter, () => messageCenter.close());
for (const dialog of [combatPopup, sessionPopup, ritualPopup, mailPopup, levelPopup, messageCenter, ritualCenter]) {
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
    renderMail({ status: 'idle', messages: {} });
    invitationDialog.close();
    session.hidden = true;
    session.replaceChildren();
    report.textContent = '';
    currentSession = finishedSession = lastXp = null;
    summaryText.textContent = '';
    sessionSummary.hidden = true;
    deferredRituals.clear();
    levelProgress = null;
    levelIdentityReady = false;
    levelHandoff = null;
    closeLevelPopup();
    updateLevelCard(null);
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
    levelIdentityReady = live;
    if (!live) levelProgress = null;
    calendar.setIdentity(account, live ? character : null, calendarSource);
    setPlace(account,live ? character.id:null);
    combat.setIdentity(account, live ? character : null, combatSource);
    rituals.setIdentity(live ? account : null, live ? character.id : null);
    if (live) {
        status.textContent = 'Campagna sincronizzata';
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

function updateMessageButton() {
    const trigger = byId('campaign-message-open');
    if (!trigger) return;
    trigger.hidden = !messageCenterAvailable;
    trigger.setAttribute('aria-expanded', String(messageCenter.open));
    trigger.setAttribute('aria-label', unconfirmedMessages ?
        `Messaggi, ${unconfirmedMessages} in attesa di presa visione` : 'Messaggi');
    const badge = trigger.querySelector('.badge');
    badge.hidden = !unconfirmedMessages;
    badge.textContent = unconfirmedMessages || '';
}

function renderMail(state) {
    messageCenterAvailable = live && state.status !== 'idle';
    const entries = messageCenterAvailable && state.status === 'ready' ?
        Object.entries(state.messages).sort((a, b) => b[1].createdAt - a[1].createdAt) : null;
    unconfirmedMessages = entries?.filter(([, message]) => !message.read).length ?? 0;
    mailDialog.setMessages(entries);
    if (!messageCenterAvailable) {
        messageFeedback.textContent = '';
        if (messageCenter.open) messageCenter.close();
    }
    updateMessageButton();
    const focusWasInList = messages.contains(document.activeElement);
    messages.replaceChildren();
    if (!messageCenterAvailable) return;
    if (!entries?.length) {
        messages.append(paragraph(state.status === 'loading' ? 'Caricamento…' :
            state.status === 'denied' ? 'Casella non disponibile.' : 'Nessun messaggio.'));
    } else {
        for (const [id, message] of entries) {
            const card = messageCard(id, message, messageFeedback);
            if (!message.read) card.classList.add('campaign-mail-pending');
            messages.append(card);
        }
    }
    if (focusWasInList && messageCenter.open) messages.focus({ preventScroll: true });
}

function renderSession(state) {
    levelProgress = live && state.status === 'ready' ? state.progress : null;
    scheduleNotices();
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
        const total = paragraph(`${state.progress.xp.toLocaleString('it-IT')} EXP totali`);
        total.dataset.campaignExpTotal = '';
        session.append(total);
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
    nextLevelXp = sessions.nextLevelXp;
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
            status.textContent = 'Anteprima locale';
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
        { createSessionReader }, { levelEligible, nextLevelXp: thresholdForLevel }, { validUid }] = await Promise.all([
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
    const features = campaignTimeFeatures(environment, config);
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
    nextLevelXp = thresholdForLevel;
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

    if (features.clock) {
        void import('./campaign-time.mjs').then(async time => {
            calendar.enableCampaignTime(time.clockText);
            calendarSource = cloudPlayerCalendar(dbSdk, db, time);
            calendar.setIdentity(uid, live ? identity : null, calendarSource);
            const { narrativeLight } = await import('./narrative-light.mjs');
            calendar.useCampaignLight(time.shown, narrativeLight);
            if (features.visual) {
                const { mountVisualTime } = await import('./visual-time.mjs');
                calendar.useCampaignPresentation(await mountVisualTime(byId('app'), byId('campaign-calendar')));
            }
        }).catch(() => { /* Keep the calendar, and the text clock if its core loaded. */ });
    }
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
