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
        async read(pg, uid, id) {
            const source = await archive.read();
            if (source.bindings?.[uid] !== pg || source.owners?.[pg] !== uid || !source.players?.[pg]?.active) {
                throw Error('RITUAL_STALE');
            }
            return previewRitualRead(deliveryPath(pg, ritualAccount(uid, true)) + '/' + id);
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
    async function authorizedURL(uid, path) {
        const user = auth.currentUser;
        if (!connected || !navigator.onLine || user?.uid !== uid) throw Error('RITUAL_OFFLINE');
        const token = await user.getIdToken();
        if (!connected || !navigator.onLine || auth.currentUser !== user) throw Error('RITUAL_OFFLINE');
        const url = new URL(databaseURL);
        url.pathname = path;
        url.searchParams.set('auth', token);
        return url;
    }
    const request = { credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' };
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
        async read(pg, uid, id) {
            if (!/^[a-f0-9]{32}$/.test(id)) throw Error('RITUAL_STALE');
            const url = await authorizedURL(uid, '/' + deliveryPath(pg, uid) + '/' + id + '.json');
            const response = await fetch(url, request);
            if (!response.ok || !connected || auth.currentUser?.uid !== uid) throw Error('RITUAL_UNAVAILABLE');
            return response.json();
        },
        async submit(pg, uid, id, delivery, field) {
            const url = await authorizedURL(uid, '/.json');
            const response = await fetch(url, { ...request, method: 'PATCH', headers: { 'Content-Type': 'application/json' },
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
        const target = panel.closest('dialog')?.querySelector('[data-ritual-center-close]') ??
            (panel.hidden ? panel.closest('#campaign')?.querySelector('#campaign-title') : title);
        if (target && target !== title && !target.hasAttribute('tabindex')) target.tabIndex = -1;
        target?.focus({ preventScroll: true });
    });
    status.after(dismiss);

    async function read(id) {
        const identity = identityEpoch;
        const context = contextEpoch;
        if (!available || !navigator.onLine || !source?.read) throw Error('RITUAL_UNAVAILABLE');
        const row = await source.read(pg, uid, id);
        if (!available || !navigator.onLine || identity !== identityEpoch || context !== contextEpoch) {
            throw Error('RITUAL_STALE');
        }
        return row;
    }

    function personal(id, row) {
        const detail = { id, row, pg };
        document.dispatchEvent(new CustomEvent('ritual-personal-check', { detail }));
        return detail;
    }

    function invalidateManual() {
        document.dispatchEvent(new CustomEvent('ritual-notice-state', { detail: { rows, pg, read } }));
    }
    document.addEventListener('personal-document-change', () => { if (available) render(); });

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
            proposal(row) || row?.phase === 'resolved' && (!row.declaredRevision ||
              row.sessionId === session || Boolean(personal(id, row).phase) || sameDelivery(row, announced.get(id))));
        const actionable = visible.filter(([id, row]) => {
            if (row.phase === 'open') return !row.acceptedRevision;
            const phase = personal(id, row).phase;
            return !row.declaredRevision && phase !== 'cast-pending' && phase !== 'backlash-pending';
        });
        const awaiting = actionable.length;
        const awaitingIds = new Set(actionable.map(([id]) => id));
        status.textContent = feedback?.text ?? '';
        dismiss.hidden = !feedback?.dismissible;
        const wasHidden = panel.hidden;
        panel.hidden = !visible.length && !feedback;
        if (panel.hidden) panel.open = false;
        else if (wasHidden) panel.open = true;
        title.textContent = awaiting ? 'Rituali (' + awaiting + ' da gestire)' :
            feedback?.dismissible ? 'Rituali (avviso)' : 'Rituali';
        cards.replaceChildren();
        const actions = new Map();
        for (const [id, row] of [...actionable, ...visible.filter(([id]) => !awaitingIds.has(id))]) {
            const card = el('article', '', 'campaign-mail-card ritual-notice-card');
            const role = row.seat === 'celebrant' ? 'Celebrante' : 'Assistente';
            const heading = el('h3', row.spell);
            heading.tabIndex = -1;
            const header = el('div', '', 'ritual-notice-header');
            const badge = el('p', '', 'ritual-notice-state');
            header.append(heading, badge);
            const meta = el('p', '', 'ritual-notice-meta');
            const quota = el('span', '', 'ritual-notice-share');
            quota.dataset.label = row.phase === 'open' ? 'Quota richiesta' : 'Quota assegnata';
            quota.setAttribute('role', 'group');
            quota.setAttribute('aria-label', quota.dataset.label);
            const separator = el('span', ' · ', 'ritual-visual-separator');
            separator.setAttribute('aria-hidden', 'true');
            quota.append(separator, el('strong', String(row.share)), ' Carico');
            meta.append(el('span', role + ' · Livello effettivo ' + row.level + ' · Slot ' + row.slot), quota);
            card.append(header, meta);

            function present(label, tone = 'waiting') {
                badge.textContent = label;
                badge.classList.add(tone);
                card.classList.toggle('ritual-notice-complete', tone === 'confirmed');
            }

            if (row.phase === 'open') {
                if (row.acceptedRevision) present('Adesione confermata.', 'confirmed');
                else {
                    present('Proposta rituale · Partecipazione richiesta.');
                    card.append(command(id, row, 'acceptedRevision', 'Aderisci al rituale'));
                }
            } else {
                const state = personal(id, row);
                if (row.declaredRevision) {
                    present(state.persisted ? 'Applicazione dichiarata.' :
                        'Dichiarazione ricevuta, applicazione locale da verificare.', state.persisted ? 'confirmed' : 'neutral');
                    card.append(steps(state.persisted ? 'Quota salvata' : 'Da verificare al tavolo', 'Ricevuta',
                        state.persisted ? 'confirmed' : 'waiting', 'confirmed'),
                        el('small', 'La dichiarazione attesta l’invio al Master. Per una quota senza ricevuta locale affidabile, verifica al tavolo.'));
                } else if (state.persisted) {
                    present('Quota salvata sulla scheda.');
                    card.append(steps('Quota salvata', 'Da inviare', 'confirmed', 'waiting'),
                        el('small', 'Dichiara questa stessa quota al Master. Se serve, puoi riprovare l’invio senza applicarla di nuovo.'),
                        command(id, row, 'declaredRevision', 'Dichiaro di aver applicato la quota'));
                } else if (state.phase === 'cast-pending' || state.phase === 'backlash-pending') {
                    const pendingLabel = state.phase === 'cast-pending' ? 'Concentrazione da risolvere' : 'Contraccolpo da risolvere';
                    present('Completa la procedura pendente sulla scheda.');
                    card.append(steps('Procedura in corso', 'Dopo il salvataggio locale', 'waiting', 'neutral'),
                        button(pendingLabel, () => {
                            document.dispatchEvent(new Event('ritual-show-pending'));
                        }));
                } else {
                    present(state.phase === 'open-observed' ? 'Quota risolta · In attesa di applicazione' :
                        'Applicazione da verificare con il Master.');
                    card.append(steps(state.phase === 'open-observed' ? 'Da completare' : 'Da verificare al tavolo',
                        'Dopo il salvataggio locale', 'waiting', 'neutral'), el('p',
                        row.bonus ? 'Bonus rituale di circostanza +2.' : 'Bonus rituale di circostanza +0.'));
                    if (state.phase === 'open-observed') card.append(assistance(id, row));
                    else card.append(el('small', 'Concorda al tavolo che cosa è avvenuto prima di applicare o dichiarare la quota.'));
                }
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
        })), Boolean(feedback?.dismissible), available);
    }

    function steps(local, shared, localTone, sharedTone) {
        const progress = el('div', '', 'ritual-notice-steps');
        const application = el('div', '', 'ritual-notice-step ' + localTone);
        application.append(el('strong', 'Applicazione sulla scheda'), el('span', local));
        const declaration = el('div', '', 'ritual-notice-step ' + sharedTone);
        declaration.append(el('strong', 'Dichiarazione al Master'), el('span', shared));
        progress.append(application, declaration);
        return progress;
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
            let submitted = false;
            try {
                if (field === 'acceptedRevision') {
                    const detail = { id, row, pg, read, current: () => current(target) };
                    document.dispatchEvent(new CustomEvent('ritual-personal-observe', { detail }));
                    await detail.result;
                    if (!current(target)) return;
                } else {
                    if (!personal(id, row).persisted) return;
                    const fresh = await read(id);
                    if (!current(target) || !sameDelivery(fresh, row) || !personal(id, row).persisted) return;
                    if (fresh.declaredRevision === row.revision) {
                        feedback = { target, text: 'Dichiarazione già ricevuta.' };
                        return;
                    }
                    if (fresh.declaredRevision !== undefined) throw Error('RITUAL_STALE');
                }
                submitted = true;
                await source.submit(pg, uid, id, row, field);
                if (current(target)) {
                    const accepting = field === 'acceptedRevision';
                    feedback = accepting && rows[id].acceptedRevision ? null : {
                        target, awaiting: accepting,
                        text: accepting ? 'Adesione inviata al Master.' : 'Dichiarazione inviata al Master.',
                    };
                }
            } catch {
                if (field === 'declaredRevision' && current(target) && !rows[id][field]) {
                    feedback = { target, text: 'Dichiarazione da verificare. La quota resta salvata sulla scheda.' };
                    if (submitted) {
                        try {
                            const fresh = await read(id);
                            if (current(target) && sameDelivery(fresh, row)) {
                                if (fresh.declaredRevision === row.revision) {
                                    feedback = { target, text: 'Dichiarazione già ricevuta.' };
                                } else if (fresh.declaredRevision === undefined) {
                                    feedback = { target, text: 'Dichiarazione non ricevuta. Puoi ritentare l’invio.' };
                                }
                            }
                        } catch { /* Leave the remote outcome indeterminate. */ }
                    }
                } else if (current(target) && !rows[id][field]) {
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
        const box = el('details', '', 'ritual-assistance'), label = el('label'), output = el('p');
        const noRest = Object.assign(el('input'), { type: 'checkbox' });
        label.append(noRest, document.createTextNode(' Nessun riposo tra risoluzione e applicazione'));
        const check = button('Verifica sulla scheda', () => inspect(false));
        const register = button('Registra quota rituale', () => inspect(true));
        register.hidden = true;
        box.append(el('summary', 'Applica la quota alla scheda'), label, check, output, register);
        noRest.addEventListener('change', () => {
            register.hidden = true;
            output.textContent = '';
            output.classList.remove('ritual-calculation');
        });
        output.setAttribute('role', 'status');
        async function inspect(open) {
            if (rows[id]?.revision !== row.revision || rows[id]?.declaredRevision || personal(id,row).phase !== 'open-observed') return;
            if (!noRest.checked) {
                register.hidden = true;
                output.textContent = 'Per una quota differita oltre un riposo, concorda l’applicazione al tavolo.';
                output.classList.remove('ritual-calculation');
                return;
            }
            let evaluate;
            try { ({ evaluateRitualShare: evaluate } = await import('../alpha-050-rules-rc/js/ritual-domain.mjs')); }
            catch { output.textContent = 'Calcolo non disponibile. Concorda l’applicazione al tavolo.'; output.classList.remove('ritual-calculation'); return; }
            if (rows[id] !== row || !box.isConnected || !noRest.checked) return;
            const detail = { id, row, pg, open, evaluate };
            document.dispatchEvent(new CustomEvent('ritual-notice-assist', { detail }));
            const result = detail.result;
            register.hidden = !result?.values;
            output.textContent = result?.message ?? 'Scheda personale non disponibile.';
            // Display the result already produced by the personal sheet as separate metrics.
            // Its original text and the eligibility to register are retained.
            output.classList.toggle('ritual-calculation', Boolean(result?.values));
            if (result?.values) {
                const metrics = output.textContent.split(' · ').map((part, index) => {
                    const item = el('span', '', 'ritual-calculation-item');
                    const split = /^(Carico|Limite|Eccesso|CD|Bonus rituale) (.+)$/.exec(part);
                    if (index) {
                        const divider = el('span', ' · ', 'ritual-visual-separator');
                        divider.setAttribute('aria-hidden', 'true');
                        item.append(divider);
                    }
                    if (split) item.append(el('small', split[1]), ' ', el('strong', split[2]));
                    else item.append(part);
                    return item;
                });
                output.replaceChildren(...metrics);
            }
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
