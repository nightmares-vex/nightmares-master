export const PERIODS = Object.freeze([
    ['Soglia', 60], ['Luce', 75], ['Cenere', 115], ['Veglia', 110], ['Giorni Fuori dal Tempo', 5],
].map(Object.freeze));
export const WEEK = Object.freeze(['Soglia', 'Opera', 'Vincolo', 'Custodia', 'Quiete']);
export const YEAR_DAYS = 365;
export const MAX_YEAR = 9999;
export const MAX_DATE = (MAX_YEAR + 1) * YEAR_DAYS - 1;
export const CALENDAR_PATH = 'calendar/v1';
export const PREVIEW_KEY = 'nightmares-world-calendar-preview-v1';

export function watchPreview(onValue, onError) {
    const channel = new BroadcastChannel(PREVIEW_KEY);
    const refresh = () => {
        try { onValue(validateState(JSON.parse(localStorage.getItem(PREVIEW_KEY)))); }
        catch { onError(); }
    };
    const onStorage = event => {
        if (event.key === PREVIEW_KEY || event.key === null) refresh();
    };
    channel.onmessage = refresh;
    window.addEventListener('storage', onStorage);
    refresh();
    return () => {
        channel.close();
        window.removeEventListener('storage', onStorage);
    };
}

function integer(value, min, max) {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw Error('CALENDAR_DATE');
    return value;
}

export function toDate(year, period, day) {
    integer(year, 0, MAX_YEAR);
    integer(period, 0, PERIODS.length - 1);
    integer(day, 1, PERIODS[period][1]);
    return year * YEAR_DAYS + PERIODS.slice(0, period).reduce((sum, item) => sum + item[1], 0) + day - 1;
}

export const START_DATE = toDate(400, 3, 94);

export function parts(date) {
    integer(date, 0, MAX_DATE);
    const ordinal = date % YEAR_DAYS;
    let day = ordinal + 1;
    const period = PERIODS.findIndex(([, length]) => {
        if (day <= length) return true;
        day -= length;
        return false;
    });
    return { year: Math.floor(date / YEAR_DAYS), period, day,
        weekday: ordinal < 360 ? WEEK[ordinal % WEEK.length] : null };
}

export function formatDate(date) {
    const { year, period, day, weekday } = parts(date);
    const label = period === 4 ? `Giorno ${day} · Giorni Fuori dal Tempo` : `Giorno ${day} · ${PERIODS[period][0]}`;
    return `${label} · ${year} d.C.${weekday ? ' · ' + weekday : ''}`;
}

export function ageOn(birth, date) {
    parts(birth);
    parts(date);
    if (birth > date) return null;
    return Math.floor(date / YEAR_DAYS) - Math.floor(birth / YEAR_DAYS) -
        Number(date % YEAR_DAYS < birth % YEAR_DAYS);
}

export function nextBirthday(birth, date) {
    const { year } = parts(date);
    parts(birth);
    const inYear = year * YEAR_DAYS + birth % YEAR_DAYS;
    const next = Math.max(birth + YEAR_DAYS, inYear > date ? inYear : inYear + YEAR_DAYS);
    return next > MAX_DATE ? null : next;
}

export function crossedBirthdays(births, from, to) {
    parts(from);
    parts(to);
    return Object.entries(births).flatMap(([id, birth]) => {
        const first = nextBirthday(birth, from);
        if (first === null || first > to) return [];
        const count = 1 + Math.floor((to - first) / YEAR_DAYS);
        return [{ id, first, last: first + (count - 1) * YEAR_DAYS, count }];
    }).sort((a, b) => a.first - b.first || a.id.localeCompare(b.id));
}

export function validateClock(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).some(key => !['date', 'from'].includes(key))) throw Error('CALENDAR_CLOCK');
    integer(raw.date, START_DATE, MAX_DATE);
    if (Object.hasOwn(raw, 'from')) integer(raw.from, START_DATE, raw.date - 1);
    return raw;
}

export function validateState(raw) {
    if (raw === null) return { revision: 0, clock: null, births: {} };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).some(key => !['revision', 'clock', 'births'].includes(key))) throw Error('CALENDAR_STATE');
    const revision = integer(raw.revision, 0, Number.MAX_SAFE_INTEGER);
    const clock = Object.hasOwn(raw, 'clock') ? validateClock(raw.clock) : null;
    const births = raw.births ?? {};
    if (typeof births !== 'object' || Array.isArray(births)) throw Error('CALENDAR_STATE');
    for (const [id, birth] of Object.entries(births)) {
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || ['constructor', 'prototype', '__proto__'].includes(id)) throw Error('CALENDAR_CHARACTER');
        integer(birth, 0, MAX_DATE);
    }
    return { revision, clock, births: { ...births } };
}

export function advance(clock, days) {
    if (!clock) throw Error('CALENDAR_NOT_SET');
    integer(days, 1, MAX_DATE);
    return validateClock({ date: clock.date + days, from: clock.date });
}

export function calendarLegend() {
    return PERIODS.map(([period, length]) => `${period} · ${length} giorni`).join(' / ');
}
