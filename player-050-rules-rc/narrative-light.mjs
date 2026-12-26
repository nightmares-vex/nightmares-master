import { DAY, MAX_POSITION } from './campaign-time.mjs';
import { START_DATE, YEAR_DAYS } from './calendar.mjs';

export function formatLightMinute(minute) {
    if (minute == null) return '—';
    return [Math.floor(minute / 60), minute % 60].map(value => String(value).padStart(2, '0')).join(':');
}

// Ordinali zero-based delle quattro ancore di metà periodo.
const REFERENCES = [
    [29, 420, 1140], [97, 340, 1245], [192, 450, 1110], [304, 510, 990],
    [29 + YEAR_DAYS, 420, 1140],
];

export function narrativeLight(position) {
    if (!Number.isSafeInteger(position) || position < START_DATE * DAY || position > MAX_POSITION) return null;
    const ordinal = Math.floor(position / DAY) % YEAR_DAYS;
    if (ordinal >= 360) return { phase: 'Notte', sunrise: null, sunset: null };
    const x = ordinal < REFERENCES[0][0] ? ordinal + YEAR_DAYS : ordinal;
    const index = REFERENCES.findIndex(([middle]) => middle > x);
    const [left, riseLeft, setLeft] = REFERENCES[index - 1];
    const [right, riseRight, setRight] = REFERENCES[index];
    const length = right - left;
    const interpolate = (a, b) => Math.floor((2 * (a * (right - x) + b * (x - left)) + length) / (2 * length));
    const sunrise = interpolate(riseLeft, riseRight);
    const sunset = interpolate(setLeft, setRight);
    const minute = (position % DAY) / 60_000;
    const phase = minute < sunrise || minute >= sunset ? 'Notte'
        : minute < 720 ? 'Mattino'
        : minute < sunset - 120 ? 'Pomeriggio' : 'Sera';
    return { phase, sunrise, sunset };
}
