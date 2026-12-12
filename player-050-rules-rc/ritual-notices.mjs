import { deliveryPath, playerRitualChanges, previewRitualRead, previewRitualUpdate,
    ritualAccount, ritualPath, watchPreviewRituals } from './ritual-exchange.mjs';

const el = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text ?? '', className });
const button = (text, click) => Object.assign(el('button', text), { type: 'button', onclick: click });
const sameDelivery = (left, right) => Boolean(left && right && left.sessionId === right.sessionId &&
    left.revision === right.revision && left.phase === right.phase);

export function previewRitualNotices(archive) {
    return {
        watch(pg, uid, receive) {
            const refresh = () => receive(previewRitualRead(deliveryPath(pg, ritualAccount(uid, true))));
            const stop = watchPreviewRituals(refresh);
            refresh();
            return stop;
        },
        submit: (pg, uid, id, delivery, field) => previewRitualUpdate(async () => {
            const source = await archive.read();
            const account = ritualAccount(uid, true);
            const latest = previewRitualRead(deliveryPath(pg, account) + '/' + id);
            const record = previewRitualRead(ritualPath + '/' + id);
            if (source.bindings?.[uid] !== pg || source.owners?.[pg] !== uid || !source.players?.[pg]?.active ||
                latest?.revision !== delivery.revision || latest.phase !== delivery.phase ||
                record?.participants?.[latest.seat]?.uid !== account ||
                (field === 'acceptedRevision' && (source.current?.state !== 'active' ||
                    source.current.id !== latest.sessionId || !source.current.attendance?.[pg]))) throw Error('RITUAL_STALE');
            return playerRitualChanges(id, latest, account, pg, field);
        }),
    };
}

export function cloudRitualNotices(sdk, db, auth, databaseURL) {
    let connected = false;
    return {
        watch(pg, uid, receive) {
            let stop, ticket = 0, watching = true;
            const unavailable = () => {
                if (!watching) return;
                ++ticket;
                connected = false;
                stop?.();
                stop = undefined;
                // A transport failure conveys no evidence about the proposal.
                receive(null, false);
            };
            const connection = sdk.onValue(sdk.ref(db, '.info/connected'), snapshot => {
                if (!watching) return;
                if (snapshot.val() !== true || auth.currentUser?.uid !== uid) {
                    unavailable();
                    return;
                }
                const epoch = ++ticket;
                connected = true;
                stop?.();
                stop = sdk.onValue(sdk.ref(db, deliveryPath(pg, uid)), data => {
                    if (watching && epoch === ticket && auth.currentUser?.uid === uid) receive(data.val());
                }, () => { if (epoch === ticket) unavailable(); });
            }, unavailable);
            return () => {
                watching = false;
                connected = false;
                connection();
                stop?.();
            };
        },
        async submit(pg, uid, id, delivery, field) {
            const user = auth.currentUser;
            if (!connected || !navigator.onLine || user?.uid !== uid) throw Error('RITUAL_OFFLINE');
            const token = await user.getIdToken();
            if (!connected || !navigator.onLine || auth.currentUser !== user) throw Error('RITUAL_OFFLINE');
            const url = new URL(databaseURL);
            url.pathname = '/.json';
            url.searchParams.set('auth', token);
            const response = await fetch(url, { method: 'PATCH', credentials: 'omit', cache: 'no-store',
                redirect: 'error', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(playerRitualChanges(id, delivery, uid, pg, field)) });
            if (!response.ok) throw Error('RITUAL_REJECTED');
        },
    };
}

export function createRitualNotices(panel, notify = () => {}) {
    const title = panel.querySelector('summary'), cards = panel.querySelector('[data-ritual-cards]');
    const status = panel.querySelector('[role=status]');
    let source, stop, pg, uid, session, rows = {}, available = false, feedback = null;
    let identityEpoch = 0, contextEpoch = 0;
    const pending = new Set(), announced = new Map();
    const dismiss = button('Chiudi l’avviso rituale', () => {
        feedback = null;
        render();
        const target = panel.hidden ? panel.closest('#campaign')?.querySelector('#campaign-title') : title;
        if (target && target !== title && !target.hasAttribute('tabindex')) target.tabIndex = -1;
        target?.focus({ preventScroll: true });
    });
    status.after(dismiss);

    function invalidateManual() {
        document.dispatchEvent(new CustomEvent('ritual-notice-state', { detail: { rows, pg } }));
    }

    const proposal = row => Boolean(session) && row?.phase === 'open' && row.sessionId === session;

    function clearContext() {
        ++contextEpoch;
        feedback = null;
    }

    function clearRemote() {
        available = false;
        rows = {};
        announced.clear();
        clearContext();
    }

    function current(target) {
        const row = rows[target.id];
        return available && navigator.onLine && target.epoch === contextEpoch && sameDelivery(row, target.row) &&
            (row.phase !== 'open' || proposal(row));
    }

    function receive(data, authoritative = true) {
        if (!authoritative || !navigator.onLine) clearRemote();
        else {
            const previous = rows;
            available = true;
            rows = data ?? {};
            const newProposal = Object.entries(rows)
                .some(([id, row]) => proposal(row) && !sameDelivery(row, previous[id]));
            const missingProposal = Object.entries(previous)
                .some(([id, row]) => proposal(row) && !Object.hasOwn(rows, id));
            if (newProposal || missingProposal) {
                clearContext();
                if (missingProposal && !newProposal) {
                    feedback = { text: 'Proposta rituale non più disponibile.', dismissible: true };
                }
            } else if (feedback?.target && (!current(feedback.target) ||
                (feedback.awaiting && rows[feedback.target.id]?.acceptedRevision))) {
                feedback = null;
            }
            for (const [id, row] of announced) {
                if (!sameDelivery(rows[id], row)) announced.delete(id);
            }
        }
        invalidateManual();
        render();
    }

    function render() {
        const visible = Object.entries(rows).filter(([id, row]) =>
            proposal(row) || row?.phase === 'resolved' && (!row.declaredRevision || sameDelivery(row, announced.get(id))));
        const actionable = visible.filter(([, row]) => row.phase === 'open' ? !row.acceptedRevision : !row.declaredRevision);
        const awaiting = actionable.length;
        status.textContent = feedback?.text ?? '';
        dismiss.hidden = !feedback?.dismissible;
        panel.hidden = !visible.length && !feedback;
        if (panel.hidden) panel.open = false;
        title.textContent = awaiting ? 'Rituali (' + awaiting + ' da gestire)' :
            feedback?.dismissible ? 'Rituali (avviso)' : 'Rituali';
        cards.replaceChildren();
        const actions = new Map();
        for (const [id, row] of visible) {
            const card = el('article', '', 'campaign-mail-card');
            const role = row.seat === 'celebrant' ? 'Celebrante' : 'Assistente';
            const heading = el('h3', row.spell);
            heading.tabIndex = -1;
            card.append(heading,
                el('p', role + ' · Livello effettivo ' + row.level + ' · Slot ' + row.slot + ' · ' + row.share + ' Carico'));
            if (row.phase === 'open') {
                if (row.acceptedRevision) card.append(el('p', 'Adesione confermata.'));
                else card.append(el('p', 'Proposta rituale · Partecipazione richiesta.'),
                    command(id, row, 'acceptedRevision', 'Aderisci al rituale'));
            } else if (row.declaredRevision) {
                card.append(el('p', 'Applicazione dichiarata.'),
                    el('p', 'La dichiarazione al Master riporta l’applicazione riferita dal Player.'));
            } else {
                card.append(el('p', 'Quota risolta · In attesa di applicazione'), el('p',
                    row.bonus ? 'Bonus rituale di circostanza +2.' : 'Bonus rituale di circostanza +0.'),
                    el('p', 'Applica manualmente la quota assegnata sulla scheda.'));
                card.append(assistance(id, row), command(id, row, 'declaredRevision', 'Dichiaro di aver applicato la quota'));
            }
            cards.append(card);
            actions.set(id, () => {
                panel.open = true;
                return heading;
            });
        }
        notify(actionable.map(([id, row]) => ({
            key: JSON.stringify([id, row.sessionId, row.revision, row.phase]),
            resolved: row.phase === 'resolved',
            focus: actions.get(id),
        })));
    }

    function command(id, row, field, label) {
        const target = { epoch: contextEpoch, id, row };
        const binding = identityEpoch;
        const key = JSON.stringify([binding, id, row.sessionId, row.revision, row.phase, field]);
        const control = button(label, async () => {
            if (!source || pending.has(key) || !current(target) || rows[id][field]) return;
            pending.add(key);
            control.disabled = true;
            if (field === 'declaredRevision') announced.set(id, row);
            try {
                await source.submit(pg, uid, id, row, field);
                if (current(target)) {
                    const accepting = field === 'acceptedRevision';
                    feedback = accepting && rows[id].acceptedRevision ? null : {
                        target, awaiting: accepting,
                        text: accepting ? 'Adesione inviata al Master.' : 'Dichiarazione inviata al Master.',
                    };
                }
            } catch {
                if (current(target) && !rows[id][field]) {
                    feedback = { target, text: 'Conferma non riuscita. Rileggi la comunicazione e riprova.' };
                }
            } finally {
                pending.delete(key);
                // Refresh controls that share the completed command's delivery.
                if (binding === identityEpoch && sameDelivery(rows[id], row)) render();
            }
        });
        control.disabled = pending.has(key);
        return control;
    }

    function assistance(id, row) {
        const box = el('details'), label = el('label'), output = el('p');
        const noRest = Object.assign(el('input'), { type: 'checkbox' });
        label.append(noRest, document.createTextNode(' Nessun riposo tra risoluzione e applicazione'));
        const check = button('Verifica sulla scheda', () => inspect(false));
        const register = button('Registra quota rituale', () => inspect(true));
        register.hidden = true;
        box.append(el('summary', 'Carico e sovraccarico'), label, check, output, register);
        output.setAttribute('role', 'status');
        async function inspect(open) {
            if (rows[id]?.revision !== row.revision || rows[id]?.declaredRevision) return;
            if (!noRest.checked) {
                register.hidden = true;
                output.textContent = 'Per una quota differita oltre un riposo, concorda l’applicazione al tavolo.';
                return;
            }
            let evaluate;
            try { ({ evaluateRitualShare: evaluate } = await import('../alpha-050-rules-rc/js/ritual-domain.mjs')); }
            catch { output.textContent = 'Calcolo non disponibile. Concorda l’applicazione al tavolo.'; return; }
            if (rows[id] !== row || !box.isConnected || !noRest.checked) return;
            const detail = { id, row, pg, open, evaluate };
            document.dispatchEvent(new CustomEvent('ritual-notice-assist', { detail }));
            const result = detail.result;
            register.hidden = !result?.values;
            output.textContent = result?.message ?? 'Scheda personale non disponibile.';
        }
        return box;
    }

    return {
        connect(next) { source = next; },
        setIdentity(nextUid, nextPg) {
            if (uid === nextUid && pg === nextPg) return;
            const epoch = ++identityEpoch;
            stop?.();
            stop = null;
            uid = nextUid;
            pg = nextPg;
            session = null;
            clearRemote();
            invalidateManual();
            render();
            if (uid && pg && source) stop = source.watch(pg, uid, (data, authoritative) => {
                if (epoch === identityEpoch) receive(data, authoritative);
            });
        },
        setSession(next) {
            if (next === session) return;
            session = next;
            clearContext();
            render();
        },
    };
}
