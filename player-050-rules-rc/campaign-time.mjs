import { MAX_DATE, START_DATE } from './calendar.mjs';

export const CLOCK_PATH = 'narrative/v1';
export const DAY = 86_400_000;
const MIN = START_DATE * DAY;
export const MAX_POSITION = (MAX_DATE + 1) * DAY - 1;

export function projected(snapshot, at) {
    const real = Math.max(0, Math.min(at, snapshot.leaseUntil) - snapshot.anchor);
    return Math.min(MAX_POSITION, snapshot.position + (snapshot.mode === 'ordinary' ? 3 * real : 0));
}

export function shown(snapshot, at) {
    // Quantize elapsed time before adding the large absolute position to avoid rounding across a boundary.
    const real = Math.max(0, Math.min(at, snapshot.leaseUntil) - snapshot.anchor);
    const position = snapshot.position + (snapshot.mode === 'ordinary' ? Math.floor(3 * real) : 0);
    return Math.min(position, (snapshot.day + 1) * DAY - 1);
}

export function readSnapshot(raw) {
    if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 8 ||
        !['revision', 'generation', 'position', 'day', 'anchor', 'leaseUntil', 'committedAt']
            .every(field => Number.isSafeInteger(raw[field])) ||
        raw.revision < 1 || raw.generation < 1 || raw.generation > raw.revision ||
        raw.position < MIN || raw.position > MAX_POSITION || Math.floor(raw.position / DAY) !== raw.day ||
        raw.anchor < 0 || raw.committedAt < raw.anchor - 500 || raw.leaseUntil < raw.anchor ||
        raw.leaseUntil > raw.committedAt + 30_500 ||
        !['ordinary', 'combat', 'held', 'stopped'].includes(raw.mode)) return null;
    return raw;
}

export function clockText(snapshot, calendar, at) {
    if (!snapshot || snapshot.day !== calendar?.date || !Number.isFinite(at)) return '';
    const minutes = Math.floor(shown(snapshot, at) % DAY / 60_000);
    return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}
