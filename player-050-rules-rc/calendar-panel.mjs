import { CALENDAR_PATH, PERIODS, YEAR_DAYS, WEEK, ageOn, calendarLegend, crossedBirthdays, formatDate,
    validateClock, watchPreview } from './calendar.mjs';

function yearProgress(date) {
    const track = document.createElement('div');
    track.className = 'player-calendar-progress';
    track.dataset.calendarProgress = '';
    track.setAttribute('role', 'img');
    track.hidden = true;
    const legend = document.createElement('ul');
    legend.className = 'player-calendar-legend';
    legend.setAttribute('aria-label', 'Legenda stagionale');
    legend.hidden = true;
    date.after(track, legend);

    const marker = document.createElement('span');
    marker.className = 'player-calendar-progress__marker';
    marker.dataset.calendarProgressMarker = '';
    let currentDate = null;
    let prepared = false;
    let loading = false;

    function display() {
        track.hidden = currentDate === null || !prepared;
        legend.hidden = track.hidden;
        if (track.hidden) {
            track.removeAttribute('aria-label');
            marker.style.removeProperty('--day-position');
            return;
        }
        const ordinal = currentDate % YEAR_DAYS;
        marker.style.setProperty('--day-position', `${100 * (ordinal + 0.5) / YEAR_DAYS}%`);
        track.setAttribute('aria-label', `Giorno ${ordinal + 1} di ${YEAR_DAYS} · ${formatDate(currentDate)}`);
    }

    async function prepare() {
        loading = true;
        try {
            // The public Master wheel owns the period palette. Read its arcs without mounting its controls.
            const { calendarWheel, seasonalPeriodLabel } = await import('../alpha-050-rules-rc/js/calendar-wheel.js');
            const palette = new Map(Array.from(calendarWheel().querySelectorAll('circle[data-period]'),
                arc => [arc.getAttribute('data-period'), arc.getAttribute('stroke')]));
            const periods = PERIODS.map(([name, days]) => {
                const tone = palette.get(name);
                if (!tone) throw Error('CALENDAR_PERIOD_TONE');
                const segment = document.createElement('span');
                segment.className = 'player-calendar-progress__period';
                segment.dataset.calendarPeriod = name;
                segment.style.setProperty('--period-days', String(days));
                segment.style.setProperty('--period-tone', tone);
                return segment;
            });
            const entries = PERIODS.map(([name, days]) => {
                const row = document.createElement('li');
                const swatch = document.createElement('span');
                swatch.className = 'dot';
                swatch.style.backgroundColor = palette.get(name);
                swatch.setAttribute('aria-hidden', 'true');
                row.append(swatch, `${seasonalPeriodLabel(name)} (${days} giorni)`);
                return row;
            });
            track.replaceChildren(...periods, marker);
            legend.replaceChildren(...entries);
            prepared = true;
            display();
        } catch {
            // A missing visual asset leaves the published date readable.
        } finally {
            loading = false;
        }
    }

    return value => {
        currentDate = value;
        display();
        if (currentDate !== null && !prepared && !loading) void prepare();
    };
}

export function playerCalendar(target) {
    const date = target.querySelector('[data-calendar-date]');
    const progress = yearProgress(date);
    const birth = target.querySelector('[data-calendar-birth]');
    const birthday = target.querySelector('[data-calendar-birthday]');
    target.querySelector('[data-calendar-year]').textContent = calendarLegend();
    target.querySelector('[data-calendar-week]').textContent = '72 settimane ordinarie · ' + WEEK.join(', ');
    let clock, born, key, activeSource, stop, crossed, epoch = 0;

    function render() {
        date.textContent = clock ? formatDate(clock.date) : 'Data della campagna non disponibile.';
        progress(clock?.date ?? null);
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
        const nextSource = next ? source : null;
        if (next === key && nextSource === activeSource) return;
        const current = ++epoch;
        stop?.();
        stop = undefined;
        key = next;
        activeSource = nextSource;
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
        let stops = [];
        let generation = 0;
        let active = true;
        function clear() {
            ++generation;
            for (const stop of stops) stop();
            stops = [];
        }
        function unavailable() {
            if (!active) return;
            clear();
            consumer.denied();
        }
        const connection = sdk.onValue(sdk.ref(db, '.info/connected'), snapshot => {
            if (!active) return;
            if (snapshot.val() !== true) { unavailable(); return; }
            if (stops.length) return;
            const current = ++generation;
            let blocked = false;
            const deny = () => {
                if (!active || current !== generation || blocked) return;
                blocked = true;
                consumer.denied();
            };
            const watch = (suffix, callback) => sdk.onValue(sdk.ref(db, CALENDAR_PATH + suffix), snap => {
                if (!active || current !== generation || blocked) return;
                try { callback(snap.val()); } catch { deny(); }
            }, deny);
            stops = [
                watch('/clock', value => consumer.clock(value && validateClock(value))),
                watch('/births/' + id, consumer.birth),
            ];
        }, unavailable);
        return () => {
            active = false;
            connection();
            clear();
        };
    };
}
