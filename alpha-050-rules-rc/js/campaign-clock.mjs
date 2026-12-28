import { canonical } from '../../alpha-020-b06d2-rc/js/backup.js';
import { CALENDAR_PATH, validateState } from '../../player-050-rules-rc/calendar.mjs';
import { clockCard } from '../../player-050-rules-rc/clock-card.mjs';
import { narrativeLight } from '../../player-050-rules-rc/narrative-light.mjs';
import { narrativeDateForm } from './narrative-calendar-form.mjs';
import { CLOCK_PATH, DAY, RENEW_AFTER, shown, trackerEvents, transition } from './campaign-clock-domain.mjs';

export function clockTransport(sdk, db, ready) {
    const target = sdk.ref(db, CLOCK_PATH);
    const calendar = sdk.ref(db, CALENDAR_PATH);
    return {
        ready,
        async read() {
            if (!ready()) throw Error('NOT_READY');
            const [clock, dates] = await Promise.all([sdk.get(target), sdk.get(calendar)]);
            if (!ready()) throw Error('NOT_READY');
            return { clock: clock.val(), calendar: validateState(dates.val()) };
        },
        async write(next) {
            if (!ready()) throw Error('NOT_READY');
            const clock = { ...next.clock, snapshot: { ...next.clock.snapshot, committedAt: sdk.serverTimestamp() } };
            if (next.calendar) {
                await sdk.update(sdk.ref(db), { [CLOCK_PATH]: clock, [CALENDAR_PATH]: next.calendar });
            } else {
                await sdk.set(target, clock);
            }
        },
        watch(receive, failed) {
            return sdk.onValue(target, snap => receive(snap.val()), failed);
        }
    };
}

export function createCampaignClock({ io, journal, session, archived, now, visual = false }) {
    let confirmed, legacy;
    let active = true;
    let processing = false;
    let inFlight;
    let cutoff;
    let notice = '';
    let elements, homeCard;
    let renderedRevision;
    const manual = new Set(['date', 'set-time', 'days', 'hours', 'restore']);
    const label = seconds => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map(n => String(n).padStart(2, '0')).join(':');

    function intent(type, fields = {}) {
        return { id: crypto.randomUUID(), generation: confirmed?.snapshot.generation ?? 1,
            at: now(), session: session(), type, ...fields };
    }

    async function queue(type, fields, schedule = true) {
        try {
            await journal.changeClock(state => fields?.resolves && state.pending.some(item => item.resolves === fields.resolves)
                ? state : { ...state, pending: [...state.pending, intent(type, fields)] });
            if (schedule) wake();
            return true;
        } catch {
            notice = 'Intento orologio non salvato nel browser.';
            return false;
        } finally {
            paint();
        }
    }

    function review(open, at) {
        if (!confirmed || confirmed.control.session !== session()) return;
        cutoff = open ? at : undefined;
        paint();
        void queue(open ? 'summary' : 'return', { at });
    }

    function roundIntents(before, after) {
        if (!confirmed || !session()) return [];
        return trackerEvents(before, after, session(), now()).map(event => intent(event.type, event));
    }

    function head() {
        return journal.readClock().pending[0];
    }

    function finish(id, problem) {
        return journal.changeClock(state => {
            if (state.pending[0]?.id !== id) return state;
            const pending = state.pending.slice(1);
            const { type, session: scope, battle, round, at, resolves } = state.pending[0];
            if (!problem) return {
                ...state, pending, conflicts: state.conflicts.filter(entry => entry.id !== resolves),
            };
            if (resolves) return {
                ...state, pending, conflicts: state.conflicts.map(entry => entry.id === resolves ?
                    { ...entry, problem } : entry),
            };
            return { ...state, pending, conflicts: [...state.conflicts, { id, type, scope, battle, round, at, problem }] };
        });
    }

    async function send(entry) {
        const { clock, calendar } = await io.read();
        if (!active) return;
        confirmed = clock;
        legacy = calendar;
        const id = entry.id;
        if (clock?.control.command === id || (entry.type === 'round' &&
            clock?.snapshot.generation === entry.generation && clock.control.session === entry.session &&
            clock.control.battle === entry.battle && clock.control.through >= entry.round)) {
            await finish(id);
            return;
        }
        let prepared = entry.prepared;
        const revision = clock?.snapshot.revision ?? 0;
        if (prepared && prepared.expected !== revision) {
            await finish(id, 'Revisione cambiata; verificare il saldo prima di eventuali correzioni.');
            return;
        }
        if (!prepared) {
            try {
                if (manual.has(entry.type)) requireScope(clock, session());
                prepared = { expected: revision, next: transition(clock, entry, await journal.clockWriter(),
                    now(), calendar, session()) };
            } catch (error) {
                if (!error.message.startsWith('CLOCK_')) throw error;
                await finish(id, error.message === 'CLOCK_PREVIEW_CHANGED' ? 'Anteprima superata. Verifica e conferma di nuovo.' : error.message);
                return;
            }
            await journal.changeClock(state => state.pending[0]?.id === id ?
                { ...state, pending: [{ ...state.pending[0], prepared }, ...state.pending.slice(1)] } : state);
        }
        if (!active || !io.ready() || head()?.id !== id) return;
        try {
            await io.write(prepared.next);
        } catch (error) {
            if (!io.ready() || !String(error.code ?? error.message).toLowerCase().includes('permission_denied')) throw error;
            await finish(id, 'Scrittura respinta; verificare il saldo confermato.');
            return;
        }
        if (!active) return;
        confirmed = prepared.next.clock;
        legacy = prepared.next.calendar ?? legacy;
        if (entry.type === 'close' || entry.type === 'recover-close') cutoff = undefined;
        notice = '';
        await finish(id);
    }

    async function flush() {
        while (active && io.ready() && head()) await send(head());
        if (!active || !io.ready() || !confirmed) return;
        const { control, snapshot } = confirmed;
        const scope = session();
        if (control.session && !scope && control.writer === await journal.clockWriter()) {
            const conflicts = journal.readClock().conflicts;
            if (conflicts.some(entry => entry.type === 'close' && entry.scope === control.session)) return;
            const completed = archived(control.session);
            const closingCutoff = completed?.state === 'closed' ? completed.endedAt : undefined;
            if (!Number.isSafeInteger(closingCutoff) || closingCutoff < snapshot.anchor) return;
            await queue('close', { session: control.session, at: closingCutoff }, false);
            if (active && io.ready() && head()) await send(head());
            return;
        }
        const at = now();
        if (scope && ['ordinary', 'combat'].includes(snapshot.mode) &&
            at < snapshot.leaseUntil && snapshot.leaseUntil - at <= RENEW_AFTER &&
            control.writer === await journal.clockWriter()) {
            await queue('renew', undefined, false);
            if (active && io.ready() && head()) await send(head());
        }
    }

    function wake() {
        if (!active || !io.ready() || processing) return inFlight;
        processing = true;
        inFlight = navigator.locks.request(journal.clockLock, async () => {
            // Recover only from the latest acknowledged snapshot before choosing a lifecycle operation.
            if (active && io.ready()) {
                const remote = await io.read();
                confirmed = remote.clock;
                legacy = remote.calendar;
                await flush();
            }
        }).catch(() => { notice = 'Conferma orologio in attesa. Conservati gli intenti locali.'; })
            .finally(() => { processing = false; inFlight = undefined; paint(); });
        return inFlight;
    }

    function paint() {
        const controlsMounted = elements?.root.isConnected;
        const homeMounted = homeCard?.root.isConnected;
        if (!controlsMounted && !homeMounted) return;
        const snapshot = confirmed?.snapshot;
        const expired = snapshot && ['ordinary', 'combat'].includes(snapshot.mode) && now() >= snapshot.leaseUntil;
        let state, device;
        try {
            state = journal.readClock();
            device = journal.read().device;
        } catch {
            if (homeMounted) homeCard.render(null, null);
            if (!controlsMounted) return;
            elements.status.textContent = 'Archivio locale orologio non leggibile.';
            for (const control of [elements.pause, elements.add, elements.start, elements.recover]) control.disabled = true;
            elements.setup.enabled(false);
            return;
        }
        const review = state.pending.findLast(item => item.type === 'summary' || item.type === 'return');
        const localCutoff = cutoff ?? (review?.type === 'summary' ? review.at : undefined);
        const at = localCutoff ?? now();
        const position = snapshot ? shown(snapshot, at) : undefined;
        const light = narrativeLight(position);
        const hourText = position === undefined ? '—' : label(Math.floor(position % DAY / 1000));
        if (homeMounted) homeCard.render(position === undefined ? null : hourText, light,
            expired ? 'In attesa di ripresa.' : '');
        if (!controlsMounted) return;
        if (elements.card) elements.card.render(position === undefined ? null : hourText, light);
        else {
            if (elements.output.textContent !== hourText) elements.output.textContent = hourText;
            const phase = light?.phase ?? '';
            if (elements.light.textContent !== phase) elements.light.textContent = phase;
        }
        const otherWriter = Boolean(confirmed && device !== confirmed.control.writer);
        const status = [
            localCutoff !== undefined ? 'Riepilogo' : expired ? 'Ripresa da confermare' : snapshot &&
                ({ ordinary: '×3', combat: 'Combattimento', held: 'In pausa', stopped: 'Fermo' })[snapshot.mode],
            !io.ready() && 'Connessione non pronta',
            otherWriter && 'Orologio gestito da un altro dispositivo',
            state.pending.length > 0 && 'Intenti in attesa: ' + state.pending.length,
            confirmed?.control.recoveredSession && 'Chiusura recuperata al saldo confermato. Verifica gli intenti ancora disponibili.',
            notice
        ].filter(Boolean).join(' · ');
        if (elements.status.textContent !== status) elements.status.textContent = status;
        elements.setup.enabled(Boolean(legacy && io.ready() && !otherWriter && (snapshot || !journal.read().state?.round)));
        const orphan = Boolean(confirmed?.control.session && !session() && archived(confirmed.control.session)?.state === 'closed');
        elements.recover.hidden = !orphan;
        elements.recover.disabled = !orphan || !io.ready() || now() < snapshot.leaseUntil ||
            state.pending.some(item => item.type === 'recover-close');
        const link = snapshot?.mode === 'stopped' && !confirmed.control.session && Boolean(session());
        elements.start.hidden = !link;
        elements.start.disabled = !link || !io.ready() || state.pending.some(item => item.type === 'start');
        elements.pause.disabled = !session() || !snapshot || !io.ready() || localCutoff !== undefined ||
            (otherWriter && now() < snapshot.leaseUntil);
        elements.pause.textContent = expired || snapshot?.mode === 'held' ? 'Riprendi orologio' : 'Pausa orologio';
        elements.add.disabled = !snapshot || !io.ready() || otherWriter;
        const repairs = state.pending.map(item => item.resolves).filter(Boolean);
        const stamp = JSON.stringify([state.conflicts, repairs]);
        if (stamp === renderedRevision) return;
        renderedRevision = stamp;
        elements.conflicts.replaceChildren(...state.conflicts.map(entry => {
            const item = document.createElement('li');
            item.textContent = entry.type === 'round'
                ? 'Round ' + entry.round + ' da riconciliare · ' + entry.problem
                : 'Operazione ' + entry.type + ' da riconciliare · ' + entry.problem;
            const done = button('Segna come riconciliato', async () => {
                if (entry.type === 'round' && confirmed?.control.session === entry.scope &&
                    confirmed.control.battle === entry.battle && confirmed.control.through < entry.round) {
                    if (confirm('Confermi la chiusura del round senza ulteriore accredito?')) {
                        void queue('reconcile', { scope: entry.scope, battle: entry.battle, round: entry.round,
                            resolves: entry.id, credit: false });
                    }
                    return;
                }
                if (!confirm('Confermi di aver verificato il saldo narrativo per questa operazione?')) return;
                await journal.changeClock(old => ({
                    ...old, conflicts: old.conflicts.filter(candidate => candidate.id !== entry.id),
                }));
                paint();
            });
            done.disabled = repairs.includes(entry.id);
            item.append(' ', done);
            if (entry.type === 'round') {
                const credit = button('Conferma accredito +6 s', () => {
                    if (!confirmed || !io.ready() || !confirm('Hai verificato che il round non è già stato accreditato?')) return;
                    void queue('reconcile', { scope: entry.scope, battle: entry.battle, round: entry.round,
                        resolves: entry.id, credit: true });
                });
                credit.disabled = repairs.includes(entry.id);
                item.append(' ', credit);
            }
            return item;
        }));
    }

    function button(text, fn) {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = text;
        element.addEventListener('click', fn);
        return element;
    }

    function ensureClockStyle() {
        if (document.getElementById('campaign-clock-style')) return;
        const style = document.createElement('link');
        style.id = 'campaign-clock-style';
        style.rel = 'stylesheet';
        style.href = new URL('../../player-050-rules-rc/clock-card.css', import.meta.url).href;
        document.head.append(style);
    }

    function mountHome(target) {
        ensureClockStyle();
        homeCard = clockCard({ titleId: 'home-campaign-clock-title' });
        homeCard.root.classList.add('home-campaign-clock');
        target.append(homeCard.root);
        paint();
    }

    function mount(parent, reference) {
        const root = document.createElement('section');
        root.className = 'panel work-panel';
        root.id = 'campaign-clock';
        const title = document.createElement('h2');
        title.textContent = 'Orologio di campagna';
        const output = document.createElement('output');
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const light = document.createElement('p');
        light.dataset.narrativeLight = '';
        const setup = narrativeDateForm(() => ({
            snapshot: confirmed?.snapshot, calendar: legacy,
            position: confirmed && shown(confirmed.snapshot, cutoff ?? now()),
        }), label, value => void queue(value.expected ? 'set-time' : 'initialize', value), message => {
            notice = message;
            paint();
        });
        const pause = button('Pausa orologio', () => {
            const snap = confirmed?.snapshot;
            if (!snap || cutoff !== undefined) return;
            void queue(snap.mode === 'held' || now() >= snap.leaseUntil ? 'resume' : 'pause');
        });
        const hours = document.createElement('input');
        Object.assign(hours, { type: 'number', min: 1, step: 1, required: true });
        hours.setAttribute('aria-label', 'Ore intere da aggiungere');
        const add = button('Avanza ore', () => {
            if (hours.reportValidity()) void queue('hours', { hours: hours.valueAsNumber });
        });
        const start = button('Collega orologio alla sessione', () => void queue('start'));
        const recover = button('Recupera chiusura al saldo confermato', () => {
            if (!confirm('Conservare il saldo pubblicato e chiudere il vecchio orologio? Verifica separatamente i round o gli intenti non confermati.')) return;
            void queue('recover-close', { session: confirmed.control.session });
        });
        const conflicts = document.createElement('ul');
        root.append(title);
        let card;
        if (visual) {
            ensureClockStyle();
            card = clockCard({ headingTag: 'h2', titleId: 'campaign-clock-title' });
            card.root.id = 'campaign-clock-reference';
        }
        if (reference) {
            reference.firstElementChild.after(card.root);
            parent.firstElementChild.after(root);
        } else {
            root.append(...(card ? [card.root] : [output, light]));
            parent.append(root);
        }
        root.append(status, setup.details, start, recover, pause);
        if (visual) {
            const row = document.createElement('div');
            row.className = 'campaign-clock-hours';
            const hoursLabel = document.createElement('label');
            hoursLabel.append('Ore intere da aggiungere', hours);
            row.append(hoursLabel, add);
            root.append(row);
        } else root.append(' ', hours, ' ', add);
        root.append(conflicts);
        elements = { root, output, light, card, status, setup, start, recover, pause, add, conflicts };
        renderedRevision = undefined;
        paint();
    }

    function requireScope(clock, scope) {
        if (clock && (clock.control.session !== scope ||
            (scope ? clock.snapshot.mode === 'stopped' : clock.snapshot.mode !== 'stopped'))) {
            throw Error('CLOCK_SESSION_PENDING');
        }
    }

    async function settled(scope) {
        if (!active || !io.ready()) throw Error('CLOCK_SESSION_PENDING');
        const remote = await io.read();
        if (!active || !io.ready()) throw Error('CLOCK_SESSION_PENDING');
        confirmed = remote.clock;
        legacy = remote.calendar;
        const { pending, conflicts } = journal.readClock();
        if (pending.length || conflicts.length ||
            (confirmed && confirmed.snapshot.day !== legacy.clock?.date)) throw Error('CLOCK_SESSION_PENDING');
        requireScope(confirmed, scope);
        return remote;
    }

    function guardSession(scope, action) {
        return navigator.locks.request(journal.clockLock, async () => {
            await settled(scope);
            return action();
        });
    }

    async function startSession(scope) {
        return navigator.locks.request(journal.clockLock, async () => {
            if (session() !== scope) throw Error('CLOCK_SESSION_PENDING');
            await settled('');
            if (!confirmed) return;
            if (!await queue('start', { session: scope }, false)) throw Error('CLOCK_SESSION_PENDING');
            await flush();
            await settled(scope);
        });
    }

    async function calendarWrite(baseStore, expected, mutate, operation) {
        const changed = mutate(structuredClone(expected));
        if (!operation && canonical(changed.clock ?? null) === canonical(expected.clock ?? null)) {
            const updated = await baseStore.write(expected, mutate);
            legacy = updated;
            return updated;
        }
        return navigator.locks.request(journal.clockLock, async () => {
            const remote = await settled(session());
            if (canonical(remote.calendar) !== canonical(expected)) throw Error('CALENDAR_CONFLICT');
            if (!remote.clock) return baseStore.write(expected, mutate);
            if (!changed.clock) throw Error('CLOCK_CALENDAR_RESTORE');
            const next = transition(remote.clock, intent(operation ?? 'date', {
                date: changed.clock.date, from: changed.clock.from, births: changed.births,
                days: changed.clock.date - expected.clock.date, calendarRevision: expected.revision,
            }), await journal.clockWriter(), now(), expected, session());
            await io.write(next);
            if (operation === 'restore') {
                const persisted = await io.read();
                if (persisted.clock?.control.command !== next.clock.control.command ||
                    canonical(persisted.calendar) !== canonical({ ...next.calendar, births: next.calendar.births ?? {} })) {
                    throw Error('CALENDAR_RESTORE_READBACK');
                }
                confirmed = persisted.clock;
                legacy = persisted.calendar;
            } else {
                confirmed = next.clock;
                legacy = next.calendar ?? expected;
            }
            paint();
            return legacy;
        });
    }

    const disconnect = io.watch(next => {
        if (!processing) confirmed = next;
        paint();
    }, () => { notice = 'Orologio condiviso non disponibile.'; paint(); });
    const display = setInterval(paint, 1000);
    const cycle = setInterval(() => {
        const snapshot = confirmed?.snapshot;
        if (head() || snapshot && (snapshot.mode === 'ordinary' || snapshot.mode === 'combat') &&
            snapshot.leaseUntil > now() && snapshot.leaseUntil - now() <= RENEW_AFTER) wake();
    }, 1000);

    return {
        visual, mount, mountHome, wake, review, roundIntents, calendarWrite, guardSession, startSession,
        destroy() {
            active = false;
            clearInterval(display);
            clearInterval(cycle);
            disconnect();
        },
    };
}
