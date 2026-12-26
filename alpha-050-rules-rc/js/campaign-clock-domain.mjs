import { START_DATE } from '../../player-050-rules-rc/calendar.mjs';
import { CLOCK_PATH, DAY, MAX_POSITION, projected, shown } from '../../player-050-rules-rc/campaign-time.mjs';

export { CLOCK_PATH, DAY, projected, shown };
export const LEASE = 30_000;
export const RENEW_AFTER = 15_000;
const MIN = START_DATE * DAY;
const MAX = MAX_POSITION;

export const dayOf = value => Math.floor(value / DAY);

export function trackerEvents(before, after, activeSession, at) {
    if (!activeSession) return [];
    if (!before?.round && after?.round) {
        return [{ type: 'fight', session: activeSession, battle: after.clockBattle, at }];
    }
    if (!before?.clockBattle) return [];
    const scope = { session: activeSession, battle: before.clockBattle, at };
    if (!after?.round) return [{ ...scope, type: 'end-fight' }];
    if (after.round === before.round + 1) return [{ ...scope, type: 'round', round: before.round }];
    return [];
}

export function transition(current, intent, writer, now, calendar, active) {
    const previous = current?.snapshot;
    const type = intent.type;
    const cutoff = Math.min(now, intent.at);
    if (!calendar.clock && !(type === 'initialize' && Number.isSafeInteger(intent.position))) {
        throw Error('CLOCK_CALENDAR_NOT_SET');
    }
    const manual = ['date', 'set-time', 'days', 'hours', 'restore'].includes(type);
    if (!previous && type !== 'initialize') throw Error('CLOCK_NOT_INITIALIZED');
    if (previous && type === 'initialize') throw Error('CLOCK_ALREADY_INITIALIZED');
    if (previous && cutoff < previous.anchor) throw Error('CLOCK_STALE_CUTOFF');
    if (current && intent.generation !== previous.generation) throw Error('CLOCK_GENERATION_CHANGED');
    if (!['initialize', 'close', 'recover-close'].includes(type) && intent.session !== active) throw Error('CLOCK_SESSION_CHANGED');
    const betweenSessions = type === 'start' && previous?.mode === 'stopped' && !current.control.session && Boolean(active);
    const recovery = type === 'recover-close';
    if (current && current.control.writer !== writer &&
        !(betweenSessions || ((type === 'resume' || recovery) && previous.leaseUntil <= now))) {
        throw Error('CLOCK_OTHER_WRITER');
    }
    const expired = previous && now >= previous.leaseUntil && ['ordinary', 'combat'].includes(previous.mode);
    if (expired && !manual && !['resume', 'summary', 'return', 'pause', 'close', 'recover-close'].includes(type)) {
        throw Error('CLOCK_LEASE_EXPIRED');
    }
    if ((type === 'initialize' || type === 'set-time') && intent.expected !== undefined &&
        (intent.expected !== (previous?.revision ?? 0) || intent.calendarRevision !== calendar.revision)) {
        throw Error('CLOCK_PREVIEW_CHANGED');
    }

    const control = current ? { ...current.control } : {
        writer, session: '', battle: '', through: 0, paused: false, summary: false,
        calendarRevision: calendar.revision,
    };
    control.command = intent.id;
    control.op = type;
    const takeover = control.writer !== writer;
    control.writer = writer;
    let base = previous ? projected(previous, cutoff) : intent.position ?? calendar.clock.date * DAY + intent.time;
    let mode = previous?.mode ?? 'stopped';
    if (expired && manual) {
        control.paused = true;
        mode = 'held';
    }

    switch (type) {
        case 'initialize':
        case 'start':
            if (previous && control.session) throw Error('CLOCK_SESSION_CHANGED');
            Object.assign(control, { session: active, battle: '', through: 0, summary: false, paused: false });
            mode = active ? 'ordinary' : 'stopped';
            break;
        case 'close':
        case 'recover-close':
            if (active || !control.session || intent.session !== control.session) throw Error('CLOCK_SESSION_CHANGED');
            if (recovery) {
                if (now < previous.leaseUntil) throw Error('CLOCK_RECOVERY_TOO_EARLY');
                // A missing ACK cannot attest elapsed time or unseen rounds.
                base = previous.position;
                control.recoveredSession = control.session;
            }
            Object.assign(control, { session: '', battle: '', through: 0, paused: false, summary: false });
            mode = 'stopped';
            break;
        case 'pause':
        case 'summary':
        case 'return':
        case 'resume':
            if (!active || active !== control.session) throw Error('CLOCK_SESSION_CHANGED');
            if (type === 'pause') control.paused = true;
            if (type === 'summary') control.summary = true;
            if (type === 'return') {
                control.summary = false;
                if (now >= previous.leaseUntil) control.paused = true;
            }
            if (type === 'resume') control.paused = false;
            // Taking ownership stays held until the new writer explicitly resumes.
            if (takeover) control.paused = true;
            mode = control.paused || control.summary ? 'held' : control.battle ? 'combat' : 'ordinary';
            break;
        case 'fight':
            if (control.session !== active || control.battle) throw Error('CLOCK_FIGHT_CONTEXT');
            Object.assign(control, { battle: intent.battle, through: 0 });
            mode = control.paused || control.summary ? 'held' : 'combat';
            break;
        case 'end-fight':
        case 'round':
            if (control.session !== active || control.battle !== intent.battle) throw Error('CLOCK_FIGHT_CONTEXT');
            if (type === 'end-fight') {
                Object.assign(control, { battle: '', through: 0 });
                mode = control.paused || control.summary ? 'held' : 'ordinary';
            } else {
                if (intent.round !== control.through + 1) throw Error('CLOCK_ROUND_SEQUENCE');
                control.through = intent.round;
                if (mode === 'combat') base += 6000;
            }
            break;
        case 'reconcile':
            if (intent.scope === control.session && intent.battle === control.battle) {
                if (intent.round !== control.through + 1) throw Error('CLOCK_ROUND_SEQUENCE');
                control.through = intent.round;
            }
            if (intent.credit) base += 6000;
            break;
        case 'date':
            if (calendar.revision !== intent.calendarRevision) throw Error('CLOCK_CALENDAR_CHANGED');
            base = intent.date * DAY + base % DAY;
            break;
        case 'set-time':
            base = intent.position;
            break;
        case 'restore':
            if (calendar.revision !== intent.calendarRevision) throw Error('CLOCK_CALENDAR_CHANGED');
            base = intent.date * DAY + base % DAY;
            break;
        case 'days':
        case 'hours': {
            if (type === 'days' && calendar.revision !== intent.calendarRevision) throw Error('CLOCK_CALENDAR_CHANGED');
            const amount = type === 'days' ? intent.days : intent.hours;
            if (!Number.isSafeInteger(amount) || amount < 1) throw Error('CLOCK_ADVANCE_RANGE');
            base += amount * (type === 'days' ? DAY : 3_600_000);
            break;
        }
        case 'renew':
            if (!active || active !== control.session || !['ordinary', 'combat'].includes(mode)) throw Error('CLOCK_NOT_RUNNING');
            break;
        default:
            throw Error('CLOCK_UNKNOWN_INTENT');
    }
    if (!Number.isSafeInteger(base) || base < MIN || base > MAX) throw Error('CLOCK_DATE_RANGE');
    const date = dayOf(base);
    // Keep an ordinary segment continuous across renewals, including SDK round trips.
    const retainAnchor = type === 'renew' && date === previous.day;
    const snapshot = {
        revision: (previous?.revision ?? 0) + 1,
        generation: (previous?.generation ?? 1) + Number(takeover),
        position: retainAnchor ? previous.position : base,
        anchor: retainAnchor ? previous.anchor : cutoff,
        leaseUntil: mode === 'stopped' ? now : now + LEASE,
        day: date, mode,
    };
    const changes = {};
    const set = type === 'set-time' || type === 'initialize' || type === 'restore' || type === 'date';
    const old = calendar.clock;
    const overwriteFrom = set && old?.from !== (type === 'date' ? intent.from : undefined);
    if (date !== old?.date || overwriteFrom || type === 'restore') {
        const clock = { date };
        if (type === 'date' && intent.from !== undefined) clock.from = intent.from;
        if (!set && old && date > old.date) clock.from = old.date;
        control.calendarRevision = calendar.revision + 1;
        changes.calendar = { ...calendar, revision: control.calendarRevision, clock,
            ...(type === 'restore' && { births: intent.births }) };
        if (!Object.keys(changes.calendar.births ?? {}).length) delete changes.calendar.births;
    }
    return { clock: { snapshot, control }, ...changes };
}
