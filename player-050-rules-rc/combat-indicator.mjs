import { captureDialogEscape } from './invite-dialog.mjs';

export const COMBAT_PATH = 'combat/v1';
export const PREVIEW_COMBAT = 'nightmares-combat-040-public';
export const PREVIEW_REQUESTS = 'nightmares-combat-040-requests';
export const PREVIEW_ANSWERS = 'nightmares-combat-040-answers';

export function combatIndicator(target, dialog, app, schedule, onEnd) {
    const title = dialog.querySelector('h2');
    const text = dialog.querySelector('[data-combat-description]');
    const modalRound = dialog.querySelector('[data-combat-modal-round]');
    const form = dialog.querySelector('form');
    const icon = target.querySelector('[data-combat-icon]');
    const label = target.querySelector('[data-combat-kicker]');
    const status = target.querySelector('[data-combat-state]');
    const round = target.querySelector('[data-combat-round]');
    const counter = target.querySelector('[data-combat-counter]');
    const input = form.elements.total;
    const submit = form.querySelector('button');
    const act = dialog.querySelector('[data-combat-act]');
    const feedback = dialog.querySelector('[role=status]');
    let identity, player, adapter, stop, session, opened, pending, shown;
    let generation = 0;
    let snapshot = {};
    let lastBusy = false;

    function combatPhase() {
        const { view, request } = snapshot;
        return {
            active: Number.isSafeInteger(view?.round) && view.round > 0 && typeof view.ownTurn === 'boolean',
            requested: Boolean(request?.id && request.session === session),
        };
    }

    function isBusy() {
        const { active, requested } = combatPhase();
        return active || requested;
    }

    function place() {
        const parent = app.querySelector('.header');
        if (parent) {
            if (target.parentNode !== parent) parent.append(target);
        } else if (target.nextElementSibling !== app) app.before(target);
    }

    function hide() {
        if (dialog.open) dialog.close();
        opened = null;
    }

    function refresh(open = false, turnsOnly = false) {
        const { view, request, answer } = snapshot;
        const { active, requested } = combatPhase();
        const busy = active || requested;
        if (lastBusy !== busy) {
            lastBusy = busy;
            schedule();
        }
        const confirmed = requested && answer?.id === request.id && Number.isInteger(answer.total);
        target.hidden = !active && !confirmed;
        target.dataset.turn = active ? (view.ownTurn ? 'own' : 'wait') : 'received';
        icon.textContent = active ? (view.ownTurn ? '\u2694\ufe0e' : '\u25f7') : '\u2713';
        label.textContent = active ? 'Combattimento' : 'Iniziativa trasmessa';
        status.textContent = active ? (view.ownTurn ? '\u00c8 il tuo turno' : 'In attesa del turno') :
            confirmed ? answer.total + ' \u00b7 In attesa dell’avvio' : '';
        counter.hidden = !active;
        round.textContent = active ? view.round : '';
        if (requested && !confirmed && !active) {
            const key = 'request:' + request.id;
            if (opened !== key && dialog.open) hide();
            if (!dialog.open && (!open || turnsOnly)) {
                if (!open) schedule();
                return;
            }
            if (opened !== key) {
                opened = key;
                title.textContent = 'INIZIO COMBATTIMENTO';
                text.textContent = 'Il Master ha chiamato il combattimento. Tira l’iniziativa.';
                modalRound.hidden = true;
                form.hidden = false;
                act.hidden = true;
                input.value = '';
                feedback.textContent = '';
            }
            submit.disabled = pending === key;
            if (!dialog.open) dialog.showModal();
            return;
        }

        const turn = active && view.ownTurn && view.turn;
        if (turn && opened === 'turn:' + turn && dialog.open) return;
        hide();
        if (!turn || shown === turn || !identity) return;
        if (!open) {
            schedule();
            return;
        }
        const key = 'nightmares-combat-turn:' + location.pathname.replace(/index\.html$/, '') + ':' + identity;
        try {
            if (localStorage.getItem(key) === turn) return;
            localStorage.setItem(key, turn);
        } catch { /* The in-memory marker still covers reconnects. */ }
        shown = turn;
        opened = 'turn:' + turn;
        title.textContent = 'Turno di ' + player.name;
        modalRound.hidden = false;
        modalRound.textContent = 'Round ' + view.round;
        text.textContent = '\u00c8 il momento di agire.';
        form.hidden = true;
        act.hidden = false;
        feedback.textContent = '';
        dialog.showModal();
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const key = opened;
        const id = snapshot.request?.id;
        if (!identity || key !== 'request:' + id || pending === key || !form.reportValidity()) return;
        const epoch = generation;
        pending = key;
        submit.disabled = true;
        feedback.textContent = 'Invio in corso…';
        try {
            const total = await adapter.send(identity.split('/')[0], id, input.valueAsNumber);
            if (epoch !== generation || snapshot.request?.id !== id) return;
            snapshot = { ...snapshot, answer: { id, total } };
            pending = null;
            refresh();
        } catch {
            if (epoch !== generation || opened !== key) return;
            feedback.textContent = 'Iniziativa non confermata. Riprova se la richiesta è ancora aperta.';
        } finally {
            if (epoch === generation && pending === key) pending = null;
            if (epoch === generation && opened === key) submit.disabled = false;
        }
    });
    act.addEventListener('click', hide);
    captureDialogEscape(dialog);
    new MutationObserver(place).observe(app, { childList: true });
    place();

    function setIdentity(uid, character, source) {
        const next = character && source ? uid + '/' + character.id : null;
        player = character;
        if (identity === next) return;
        const epoch = ++generation;
        stop?.();
        stop = undefined;
        identity = next;
        adapter = source;
        snapshot = {};
        session = null;
        pending = shown = null;
        refresh();
        if (!identity) return;
        stop = source(uid, value => {
            if (epoch !== generation) return;
            const ended = Number.isSafeInteger(snapshot.view?.round) && snapshot.view.round > 0
                && value.view === null && navigator.onLine;
            snapshot = value;
            refresh();
            if (ended) onEnd();
        });
    }
    function setSession(next) {
        session = next;
        refresh();
    }
    return { setIdentity, setSession, isBusy, open: (turnsOnly = false) => refresh(true, turnsOnly) };
}

function ownValue(key, uid) {
    const all = JSON.parse(localStorage.getItem(key)) ?? {};
    return Object.hasOwn(all, uid) ? all[uid] : null;
}

export function previewCombatIndicator(uid, show) {
    const refresh = () => {
        try {
            show({ view: ownValue(PREVIEW_COMBAT, uid), request: ownValue(PREVIEW_REQUESTS, uid), answer: ownValue(PREVIEW_ANSWERS, uid) });
        } catch { show({}); }
    };
    const storage = event => {
        if (!event.key || [PREVIEW_COMBAT, PREVIEW_REQUESTS, PREVIEW_ANSWERS].includes(event.key)) refresh();
    };
    addEventListener('storage', storage);
    refresh();
    return () => removeEventListener('storage', storage);
}

previewCombatIndicator.send = (uid, id, total) => navigator.locks.request(PREVIEW_REQUESTS, () => {
    if (ownValue(PREVIEW_REQUESTS, uid)?.id !== id) throw Error('STALE_REQUEST');
    const answers = JSON.parse(localStorage.getItem(PREVIEW_ANSWERS)) ?? {};
    if (answers[uid]?.id !== id) {
        answers[uid] = { id, total };
        localStorage.setItem(PREVIEW_ANSWERS, JSON.stringify(answers));
    }
    return answers[uid].total;
});

export function cloudCombatIndicator(sdk, db) {
    const channels = { view: 'views', request: 'requests', answer: 'answers' };
    const at = (field, uid) => sdk.ref(db, COMBAT_PATH + '/' + channels[field] + '/' + uid);
    function subscribe(uid, show) {
        let stops = [];
        let generation = 0;
        function clear() {
            ++generation;
            for (const stop of stops) stop();
            stops = [];
            show({});
        }
        const connection = sdk.onValue(sdk.ref(db, '.info/connected'), snap => {
            if (snap.val() !== true) { clear(); return; }
            if (stops.length) return;
            const current = ++generation;
            const values = {};
            let queued = false;
            const publish = () => {
                if (queued || Object.keys(values).length !== 3) return;
                queued = true;
                queueMicrotask(() => { queued = false; if (current === generation) show({ ...values }); });
            };
            stops = Object.keys(channels).map(field => sdk.onValue(at(field, uid), child => {
                values[field] = child.val();
                publish();
            }, () => { values[field] = undefined; publish(); }));
        }, clear);
        return () => { connection(); clear(); };
    }
    subscribe.send = async (uid, id, total) => {
        const result = await sdk.runTransaction(at('answer', uid), existing => existing ? undefined : { id, total },
            { applyLocally: false });
        const confirmed = result.snapshot.val();
        if (confirmed?.id !== id) throw Error('STALE_REQUEST');
        return confirmed.total;
    };
    return subscribe;
}
