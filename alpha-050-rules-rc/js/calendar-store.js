import { canonical } from '../../alpha-020-b06d2-rc/js/backup.js';
import { CALENDAR_PATH, PREVIEW_KEY, validateState, watchPreview } from '../../player-050-rules-rc/calendar.mjs';

export const backupLimit = 1024 * 1024;

function stored(state) {
    return {
        revision: state.revision,
        ...(state.clock && { clock: state.clock }),
        ...(Object.keys(state.births).length && { births: state.births }),
    };
}

function transition(raw, expected, mutate) {
    const current = validateState(raw);
    if (canonical(current) !== canonical(expected)) throw Error('CALENDAR_CONFLICT');
    return stored(validateState({ ...stored(mutate(current)), revision: current.revision + 1 }));
}

export function previewCalendar() {
    return {
        watch: watchPreview,
        write(expected, mutate) {
            return navigator.locks.request(PREVIEW_KEY, () => {
                const next = transition(JSON.parse(localStorage.getItem(PREVIEW_KEY)), expected, mutate);
                localStorage.setItem(PREVIEW_KEY, JSON.stringify(next));
                const channel = new BroadcastChannel(PREVIEW_KEY);
                channel.postMessage(null);
                channel.close();
                return validateState(next);
            });
        },
    };
}

export function cloudCalendar(sdk, db, canWrite) {
    const target = sdk.ref(db, CALENDAR_PATH);
    return {
        watch(onValue, onError) {
            return sdk.onValue(target, snap => {
                try { onValue(validateState(snap.val())); } catch { onError(); }
            }, onError);
        },
        async write(expected, mutate) {
            if (!canWrite()) throw Error('CALENDAR_NOT_READY');
            const first = await sdk.get(target);
            transition(first.val(), expected, mutate);
            let failure;
            const result = await sdk.runTransaction(target, raw => {
                try {
                    if (!canWrite()) throw Error('CALENDAR_NOT_READY');
                    return transition(raw, expected, mutate);
                } catch (error) {
                    failure = error;
                    return undefined;
                }
            }, { applyLocally: false });
            if (!result.committed) throw failure ?? Error('CALENDAR_CONFLICT');
            return validateState(result.snapshot.val());
        },
    };
}

async function digest(payload) {
    const bytes = new TextEncoder().encode(canonical(payload));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function makeCalendarBackup(state, realm) {
    const payload = { format: 'nightmares-calendar', version: 1, realm,
        exportedAt: new Date().toISOString(), calendar: stored(state) };
    return { ...payload, sha256: await digest(payload) };
}

export async function readCalendarBackup(text, realm) {
    if (new TextEncoder().encode(text).length > backupLimit) throw Error('CALENDAR_BACKUP');
    const { sha256, ...payload } = JSON.parse(text);
    if (payload.format !== 'nightmares-calendar' || payload.version !== 1 || payload.realm !== realm ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(payload.exportedAt) ||
        Object.keys(payload).length !== 5 || sha256 !== await digest(payload)) throw Error('CALENDAR_BACKUP');
    return validateState(payload.calendar);
}
