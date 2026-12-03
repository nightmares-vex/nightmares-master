import { CALENDAR_PATH, YEAR_DAYS, WEEK, ageOn, calendarLegend, crossedBirthdays, formatDate,
    validateClock, watchPreview } from './calendar.mjs';

export function playerCalendar(target) {
    const date = target.querySelector('[data-calendar-date]');
    const birth = target.querySelector('[data-calendar-birth]');
    const birthday = target.querySelector('[data-calendar-birthday]');
    target.querySelector('[data-calendar-year]').textContent = calendarLegend();
    target.querySelector('[data-calendar-week]').textContent = '72 settimane ordinarie · ' + WEEK.join(', ');
    let clock, born, key, stop, crossed, epoch = 0;

    function render() {
        date.textContent = clock ? formatDate(clock.date) : 'Data della campagna non disponibile.';
        const years = born == null || !clock ? null : ageOn(born, clock.date);
        birth.textContent = born == null ? 'Data di nascita da impostare dal Master.'
            : 'Nascita · ' + formatDate(born) + (years === null ? '' : ` · ${years} ${years === 1 ? 'anno' : 'anni'}`);
        const today = years > 0 && clock.date % YEAR_DAYS === born % YEAR_DAYS;
        birthday.hidden = !today && !crossed;
        birthday.textContent = today ? 'Oggi è il compleanno del tuo personaggio!'
            : crossed ? 'Il compleanno del tuo personaggio è trascorso con l’ultimo avanzamento.' : '';
    }

    function setIdentity(account, character, source) {
        const next = character && source ? account + '/' + character.id : null;
        if (next === key) return;
        const current = ++epoch;
        stop?.();
        stop = undefined;
        key = next;
        target.hidden = !next;
        clock = born = null;
        crossed = false;
        render();
        if (!next) return;
        const id = character.id;
        let lastAdvance = null;
        let sawClock = false;
        stop = source(id, {
            clock(value) {
                if (current !== epoch) return;
                const changed = value?.date !== clock?.date || value?.from !== clock?.from;
                if (changed) {
                    lastAdvance = sawClock && value?.from !== undefined ? value : null;
                    crossed = false;
                }
                sawClock = true;
                clock = value;
                if (lastAdvance && born != null) {
                    crossed = crossedBirthdays({ [id]: born }, lastAdvance.from, lastAdvance.date).length > 0;
                }
                render();
            },
            birth(value) {
                if (current !== epoch) return;
                if (value !== born) crossed = false;
                born = value;
                render();
            },
            denied() {
                if (current !== epoch) return;
                clock = born = lastAdvance = null;
                crossed = false;
                sawClock = false;
                render();
            },
        });
    }
    return { setIdentity };
}

export function previewPlayerCalendar(id, consumer) {
    return watchPreview(state => {
        consumer.birth(Object.hasOwn(state.births, id) ? state.births[id] : null);
        consumer.clock(state.clock);
    }, consumer.denied);
}

export function cloudPlayerCalendar(sdk, db) {
    return (id, consumer) => {
        let blocked = false;
        const deny = () => { blocked = true; consumer.denied(); };
        const watch = (suffix, callback) => sdk.onValue(sdk.ref(db, CALENDAR_PATH + suffix), snap => {
            if (blocked) return;
            try { callback(snap.val()); } catch { deny(); }
        }, deny);
        const stopClock = watch('/clock', value => consumer.clock(value && validateClock(value)));
        const stopBirth = watch('/births/' + id, consumer.birth);
        return () => { stopClock(); stopBirth(); };
    };
}
