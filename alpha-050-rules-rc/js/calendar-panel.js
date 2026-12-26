import { backupManifest, manifestPanel } from './backup-manifest.mjs';
import { PERIODS, MAX_YEAR, START_DATE, advance, ageOn, crossedBirthdays,
    formatDate, nextBirthday, parts, toDate } from '../../player-050-rules-rc/calendar.mjs';
import { backupLimit, makeCalendarBackup, readCalendarBackup } from './calendar-store.js';
import { calendarWheel } from './calendar-wheel.js';

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function section(title, ...children) {
    const panel = element('section', '', 'panel work-panel');
    panel.append(element('h2', title), ...children);
    return panel;
}

function button(label, click, disabled, className) {
    const node = element('button', label, className);
    node.type = 'button';
    node.disabled = disabled;
    node.onclick = click;
    return node;
}

function input(label, value, disabled, max = MAX_YEAR, min = 0) {
    const node = element('input');
    Object.assign(node, { type: 'number', required: true, min, max, value, disabled });
    return [labelled(label, node), node];
}

function labelled(label, node) {
    const wrap = element('label', '', 'work-field');
    wrap.append(element('span', label, 'muted'), node);
    return wrap;
}

function dateForm(label, initial, disabled, apply, fixedYear) {
    const initialParts = parts(initial ?? START_DATE);
    const form = element('form', '', 'work-panel');
    const [yearLabel, year] = input('Anno d.C.', initial === undefined ? '' : initialParts.year, disabled || fixedYear !== undefined);
    const period = element('select');
    period.disabled = disabled;
    PERIODS.forEach(([name], index) => period.append(new Option(name, index)));
    period.value = initialParts.period;
    const [dayLabel, day] = input('Giorno', initial === undefined ? '' : initialParts.day,
        disabled, PERIODS[initialParts.period][1], 1);
    period.onchange = () => { day.max = PERIODS[Number(period.value)][1]; };
    const submit = button(label, null, disabled, 'primary');
    submit.type = 'submit';
    form.append(yearLabel, labelled('Periodo', period), dayLabel, submit);
    form.onsubmit = event => {
        event.preventDefault();
        apply(toDate(fixedYear ?? year.valueAsNumber, Number(period.value), day.valueAsNumber));
    };
    return form;
}

const messages = {
    CALENDAR_CONFLICT: 'Calendario modificato da un’altra scheda. Rivedi i dati e riprova.',
    CALENDAR_DATE: 'Data o avanzamento fuori dall’intervallo consentito.',
    CALENDAR_NOT_READY: 'Calendario non disponibile in scrittura.',
    CALENDAR_BACKUP: 'Backup del calendario non valido o appartenente a un altro ambiente.',
    CLOCK_CALENDAR_RESTORE: 'Il backup non contiene una data. Il clock condiviso richiede una data valida.',
    CLOCK_UNAVAILABLE: 'Orologio di campagna non disponibile. Riapri il Companion per riprovare.',
    CALENDAR_RESTORE_READBACK: 'Risultato del ripristino da verificare. Rileggi il calendario.',
};

export function createCalendarPanel({ canWrite, players, realm, mountClock }) {
    let store, state, stop, busy, notice, manifest, epoch = 0;

    function repaint() {
        const date = document.getElementById('master-calendar-date');
        if (date) {
            date.textContent = state?.clock ? formatDate(state.clock.date) : unavailableDate();
        }
        const home = document.getElementById('home-birthdays');
        if (home) renderHomeBirthdays(home);
        const module = document.getElementById('master-calendar');
        if (module) renderCalendar(module);
        const archive = document.getElementById('master-calendar-archive');
        if (archive) renderArchive(archive);
    }

    function connect(next) {
        ++epoch;
        stop?.();
        stop = undefined;
        store = next;
        state = manifest = undefined;
        notice = '';
        busy = false;
        const current = epoch;
        if (store) stop = store.watch(value => {
            if (current !== epoch) return;
            if (state?.revision === value.revision) return;
            state = value;
            repaint();
        }, () => {
            if (current !== epoch) return;
            state = undefined;
            notice = 'Calendario non disponibile.';
            repaint();
        });
        repaint();
    }

    const enabled = () => Boolean(store && state && canWrite() && !busy);

    async function task(work, success) {
        if (!enabled()) return;
        const current = epoch;
        const adapter = store;
        const expected = state;
        busy = true;
        notice = '';
        repaint();
        try {
            const result = await work(adapter, expected, () => current === epoch);
            if (current === epoch && result !== false) notice = success;
        } catch (error) {
            if (current === epoch) notice = messages[error.message] ?? 'Operazione sul calendario non riuscita.';
        } finally {
            if (current === epoch) {
                busy = false;
                repaint();
            }
        }
    }

    function write(mutate, success, operation) {
        return task(async (adapter, expected, live) => {
            const updated = await adapter.write(expected, mutate, operation);
            if (live() && (state?.revision ?? -1) <= updated.revision) state = updated;
        }, success);
    }

    function status() {
        const node = element('p', busy ? 'Operazione in corso…' : notice, 'work-notice');
        node.setAttribute('role', 'status');
        return node;
    }

    function unavailableDate() {
        if (state) return 'Data da impostare';
        if (!store || !navigator.onLine || notice) return 'Calendario non disponibile';
        return 'Calendario in aggiornamento…';
    }

    function upcoming(roster, births, date) {
        if (date === undefined) return [];
        return Object.entries(births).filter(([id]) => roster[id]?.active)
            .map(([id, birth]) => [id, nextBirthday(birth, date)])
            .filter(([, next]) => next !== null).sort((a, b) => a[1] - b[1]);
    }

    function renderHomeBirthdays(target) {
        const roster = players();
        const dates = upcoming(roster, state?.births ?? {}, state?.clock?.date).slice(0, 3);
        const fallback = state?.clock ? 'Nessuna ricorrenza disponibile.' : unavailableDate();
        target.replaceChildren(...(dates.length ? dates.map(([id, date]) =>
            element('p', roster[id].name + ' · ' + formatDate(date), 'home-event-next'))
            : [element('p', fallback, 'muted')]));
    }

    function renderCalendar(target) {
        const date = state?.clock?.date;
        const disabled = !enabled();
        const dateDisabled = disabled || store?.narrativeBlocked;
        const focus = target.contains(document.activeElement) ? document.activeElement.dataset.calendarAction : undefined;
        const correctionOpen = target.querySelector('[data-calendar-correction]')?.open;
        const management = element('div', undefined, 'calendar-management');
        const reference = element('div', undefined, 'calendar-reference');
        const info = element('p', date === undefined ? unavailableDate() : formatDate(date), 'calendar-current');
        const datePanel = section('Data della campagna', info);
        if (state?.clock && !navigator.onLine) {
            datePanel.append(element('p', 'Ultima data ricevuta · Connessione assente.', 'muted'));
        }
        reference.append(datePanel, calendarWheel(date));
        const current = section('Gestione della data');
        management.append(current);
        if (date !== undefined) {
            const controls = element('div', '', 'calendar-actions');
            const move = days => write(value => ({ ...value, clock: advance(value.clock, days) }), 'Data avanzata.', 'days');
            for (const days of [1, 5, 10]) {
                const quick = button('+' + days + (days === 1 ? ' giorno' : ' giorni'), () => move(days), dateDisabled, 'primary');
                quick.dataset.calendarAction = String(days);
                controls.append(quick);
            }
            const other = element('form', '', 'calendar-actions');
            const [label, amount] = input('Altri giorni', '', dateDisabled, 3650000, 1);
            const submit = button('Avanza', null, dateDisabled);
            submit.type = 'submit';
            submit.dataset.calendarAction = 'advance';
            other.append(label, submit);
            other.onsubmit = event => { event.preventDefault(); void move(amount.valueAsNumber); };
            current.append(controls, other);
        }
        if (!store?.narrativeDate) {
            const openingYear = date === undefined ? parts(START_DATE).year : undefined;
            const form = dateForm(date === undefined ? 'Imposta data iniziale' : 'Correggi data', date ?? START_DATE, disabled, next => {
                if (next < START_DATE) { notice = 'La data minima è il 94 della Veglia, 400 d.C.'; repaint(); return; }
                if (date !== undefined && !confirm('Correggere la data in ' + formatDate(next) + '?')) return;
                void write(value => ({ ...value, clock: { date: next } }), 'Data salvata.');
            }, openingYear);
            if (date === undefined) {
                current.append(element('p', 'Data iniziale dal 94 della Veglia, 400 d.C.', 'muted'), form);
            } else {
                const edit = element('details');
                edit.dataset.calendarCorrection = '';
                edit.open = Boolean(correctionOpen);
                edit.append(element('summary', 'Correggi la data'), form);
                current.append(edit);
            }
        }
        const feedback = status();
        if (!busy && !notice && disabled) feedback.textContent = 'Scrittura calendariale non disponibile.';
        current.append(feedback);
        const roster = players();
        const activeBirths = Object.fromEntries(Object.entries(state?.births ?? {}).filter(([id]) => roster[id]?.active));
        const recent = state?.clock?.from === undefined ? [] : crossedBirthdays(activeBirths, state.clock.from, date);
        const soon = upcoming(roster, activeBirths, date);
        const birthdays = section('Compleanni',
            element('h3', 'Ultimo avanzamento'),
            ...(recent.length ? recent.map(({ id, first, last, count }) => element('p', count === 1
                ? roster[id].name + ' · ' + formatDate(first)
                : roster[id].name + ' · ' + count + ' compleanni, dal ' + formatDate(first) + ' al ' + formatDate(last)))
                : [element('p', 'Nessun compleanno attraversato.', 'muted')]),
            element('h3', 'Prossimi compleanni'),
            ...(soon.length ? soon.map(([id, next]) => element('p', roster[id].name + ' · ' + formatDate(next)))
                : [element('p', 'Nessuna ricorrenza disponibile.', 'muted')]));
        reference.append(birthdays);
        const birthPanel = section('Date di nascita');
        for (const [id, player] of Object.entries(roster)) {
            const birth = state?.births[id];
            const years = birth === undefined || date === undefined ? null : ageOn(birth, date);
            const edit = element('details');
            const description = birth === undefined ? 'Da impostare' : formatDate(birth);
            const age = years !== null ? ' · ' + years + (years === 1 ? ' anno' : ' anni') :
                (birth !== undefined && date !== undefined ? ' · Non ancora nato' : '');
            edit.append(element('summary', player.name + ' · ' + description + age),
                dateForm('Salva nascita', birth, disabled, next => {
                    void write(value => ({ ...value, births: { ...value.births, [id]: next } }), 'Data di nascita salvata.');
                }));
            if (birth !== undefined) edit.append(button('Rimuovi data di nascita', () => {
                if (!confirm('Rimuovere la data di nascita di ' + player.name + '?')) return;
                void write(value => {
                    delete value.births[id];
                    return value;
                }, 'Data di nascita rimossa.');
            }, disabled));
            birthPanel.append(edit);
        }
        if (!Object.keys(roster).length) birthPanel.append(element('p', 'Nessun personaggio nel registro.', 'muted'));
        management.append(birthPanel);
        target.replaceChildren(management, reference);
        mountClock?.(management, reference);
        if (focus) {
            const restore = target.querySelector('button[data-calendar-action="' + focus + '"]:enabled');
            if (restore) restore.focus({ preventScroll: true });
            else {
                feedback.tabIndex = -1;
                feedback.dataset.calendarAction = focus;
                feedback.focus({ preventScroll: true });
            }
        }
    }

    function renderArchive(target) {
        const disabled = !enabled();
        const file = element('input');
        Object.assign(file, { type: 'file', accept: '.json,application/json', disabled: disabled || store?.narrativeBlocked });
        target.replaceChildren(section('Backup del Calendario della Ferita',
            element('p', 'Esporta anche questo file per salvare la data e le nascite. Puoi importarlo dopo aver ripristinato il registro dei personaggi dello stesso ambiente.', 'muted'),
            button('Esporta backup calendario', () => task(async (_adapter, expected, live) => {
                const backup = await makeCalendarBackup(expected, realm);
                if (!live()) return;
                manifest = backupManifest('calendar', backup);
                const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
                const link = element('a');
                link.href = url;
                link.download = `nightmares-calendar-r${expected.revision}.json`;
                document.body.append(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 30000);
            }, 'Download del calendario richiesto.'), disabled, 'primary'),
            labelled('Ripristina da backup calendario', file), ...(manifest ? [manifestPanel(manifest)] : []), status()));
        file.onchange = () => {
            const selected = file.files[0];
            if (!selected) return;
            void task(async (adapter, expected, live) => {
                if (selected.size > backupLimit) throw Error('CALENDAR_BACKUP');
                const text = await selected.text();
                const restored = await readCalendarBackup(text, realm);
                if (!live() || !target.isConnected) return false;
                if (Object.keys(restored.births).some(id => !Object.hasOwn(players(), id))) throw Error('CALENDAR_BACKUP');
                manifest = backupManifest('calendar', JSON.parse(text));
                if (!confirm('Sostituire solo il calendario con questo backup verificato? Verifica di aver esportato una copia dello stato corrente.')) {
                    notice = 'Ripristino del calendario annullato.';
                    return false;
                }
                if (!live() || !canWrite()) throw Error('CALENDAR_NOT_READY');
                const updated = await adapter.write(expected,
                    () => ({ ...restored, clock: restored.clock && { date: restored.clock.date } }), 'restore');
                if (!live()) return false;
                if (updated.clock?.date !== restored.clock?.date ||
                    Object.keys(updated.births).length !== Object.keys(restored.births).length ||
                    Object.entries(restored.births).some(([id, date]) => updated.births[id] !== date))
                    throw Error('CALENDAR_RESTORE_READBACK');
                if ((state?.revision ?? -1) <= updated.revision) state = updated;
                notice = 'Ripristino calendario verificato · revisione ' + updated.revision + '.';
                return false;
            });
        };
    }

    return { connect, repaint };
}
