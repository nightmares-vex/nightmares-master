import { projection, setInitiative } from './combat-domain.mjs';
import { COMBAT_PATH, PREVIEW_COMBAT, PREVIEW_REQUESTS, PREVIEW_ANSWERS } from '../../player-050-rules-rc/combat-indicator.mjs';

const turnKey = state => state?.round && state.order.some(row => row.id === state.current && !row.excluded)
    ? state.round + '/' + state.current : null;

function sharedState(state, campaign) {
    const views = projection(state, campaign);
    if (state?.turn) {
        for (const view of Object.values(views)) {
            if (view.ownTurn) view.turn = state.turn;
        }
    }
    const requests = {};
    const session = campaign.current;
    if (state?.request && !state.round && session?.id === state.session && session.state === 'active') {
        for (const row of state.order) {
            const uid = campaign.owners?.[row.pg];
            if (uid && !row.excluded && !state.withdrawn?.[row.id] && session.startedWith?.[row.pg] != null &&
                campaign.bindings?.[uid] === row.pg && campaign.players?.[row.pg]?.active) {
                requests[uid] = { id: state.request, session: state.session };
            }
        }
    }
    return { views, requests };
}

export function browserCombat(realm) {
    const key = 'nightmares-combat-040:' + realm;
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(key) : null;

    function read() {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : { state: null, device: null, synced: '{}', delivery: null };
    }

    async function update(mutator) {
        return navigator.locks.request(key, () => {
            const previous = read();
            const value = mutator(previous);
            if (value !== previous) {
                localStorage.setItem(key, JSON.stringify(value));
                channel?.postMessage(null);
            }
            return value;
        });
    }

    return {
        read,
        readClock: () => read().clockJournal ?? { pending: [], conflicts: [] },
        changeClock(fn) {
            return update(value => {
                const earlier = value.clockJournal ?? { pending: [], conflicts: [] };
                const clockJournal = fn(earlier);
                return clockJournal === earlier ? value : { ...value, clockJournal };
            });
        },
        clockLock: key + ':campaign-clock',
        async clockWriter() {
            return (await update(value => value.device ? value : { ...value, device: crypto.randomUUID() })).device;
        },
        save(change, clockIntents) {
            return update(value => {
                let state = change(value.state);
                if (clockIntents && state?.round && !value.state?.round) {
                    state = { ...state, clockBattle: crypto.randomUUID() };
                }
                const assigned = turnKey(state);
                if (state) state = { ...state, turn: assigned ?
                    (assigned === turnKey(value.state) && value.state.turn || crypto.randomUUID()) : null };
                const intents = clockIntents?.(value.state, state);
                const next = { ...value, state, device: value.device ?? crypto.randomUUID() };
                if (intents?.length) {
                    const clockJournal = value.clockJournal ?? { pending: [], conflicts: [] };
                    next.clockJournal = { ...clockJournal, pending: [...clockJournal.pending, ...intents] };
                }
                return next;
            });
        },
        accept(answers, campaign) {
            return update(value => {
                const state = value.state;
                if (!state?.request || state.round) return value;
                const { requests } = sharedState(state, campaign);
                const reported = { ...state.reported };
                let changed = false;
                const order = state.order.map(row => {
                    const uid = campaign.owners?.[row.pg];
                    const answer = answers?.[uid];
                    if (!requests[uid] || answer?.id !== state.request || Object.hasOwn(reported, row.id) ||
                        !Number.isInteger(answer.total) || Math.abs(answer.total) > 999) return row;
                    reported[row.id] = answer.total;
                    changed = true;
                    return row;
                });
                if (!changed) return value;
                let next = { ...state, order, reported };
                for (const row of order) {
                    if (row.initiative == null && !state.manual?.[row.id] && Object.hasOwn(reported, row.id)) {
                        next = setInitiative(next, row.id, reported[row.id]);
                    }
                }
                return { ...value, state: next };
            });
        },
        watch(callback) {
            if (channel) channel.addEventListener('message', callback);
            else window.addEventListener('storage', event => { if (event.key === key || !event.key) callback(); });
        },
        async sync(campaign, send) {
            return navigator.locks.request(key + ':sync', async () => {
                let payload;
                const current = await update(value => {
                    payload = sharedState(value.state, campaign());
                    const signature = JSON.stringify(payload);
                    const empty = !Object.keys(payload.views).length && !Object.keys(payload.requests).length;
                    if (empty && value.synced === '{}' && !value.delivery) return value;
                    if (!value.device || (signature === value.synced && !value.delivery)) return value;
                    if (value.delivery?.signature === signature) return value;
                    return { ...value, delivery: { signature, stamp: crypto.randomUUID() } };
                });
                if (!current.delivery) return;
                await send(current.device, current.delivery.stamp, payload);
                await update(value => value.delivery?.stamp === current.delivery.stamp ?
                    { ...value, synced: current.delivery.signature, delivery: null } : value);
            });
        },
    };
}

export function previewCombat() {
    const publish = async (_device, _stamp, { views, requests }) => navigator.locks.request(PREVIEW_REQUESTS, () => {
        const answers = JSON.parse(localStorage.getItem(PREVIEW_ANSWERS)) ?? {};
        const kept = Object.fromEntries(Object.entries(answers).filter(([uid, answer]) => requests[uid]?.id === answer.id));
        localStorage.setItem(PREVIEW_COMBAT, JSON.stringify(views));
        localStorage.setItem(PREVIEW_REQUESTS, JSON.stringify(requests));
        localStorage.setItem(PREVIEW_ANSWERS, JSON.stringify(kept));
    });
    publish.observe = receive => {
        const refresh = () => receive(JSON.parse(localStorage.getItem(PREVIEW_ANSWERS)) ?? {});
        const listener = event => { if (!event.key || event.key === PREVIEW_ANSWERS) refresh(); };
        addEventListener('storage', listener);
        refresh();
        return () => removeEventListener('storage', listener);
    };
    return publish;
}

export function cloudCombat(sdk, db, ready) {
    const target = sdk.ref(db, COMBAT_PATH);
    const publish = async (device, stamp, { views, requests }) => {
        if (!ready()) throw Error('NOT_READY');
        const initial = await sdk.get(target);
        function transition(value) {
            if (!ready() || value?.stamp === stamp) return undefined;
            if ((value?.views || value?.requests) && value.device !== device) throw Error('COMBAT_OTHER_DEVICE');
            const answers = Object.fromEntries(Object.entries(value?.answers ?? {}).filter(
                ([uid, answer]) => requests[uid]?.id === answer.id));
            return { revision: (value?.revision ?? 0) + 1, device, stamp,
                ...(Object.keys(views).length > 0 && { views }),
                ...(Object.keys(requests).length > 0 && { requests }),
                ...(Object.keys(answers).length > 0 && { answers }) };
        }
        if (initial.val()?.stamp === stamp) return;
        transition(initial.val());
        let error;
        const result = await sdk.runTransaction(target, value => {
            try { return transition(value); } catch (reason) { error = reason; return undefined; }
        }, { applyLocally: false });
        if (!result.committed && result.snapshot.val()?.stamp !== stamp) throw error ?? Error('NOT_READY');
    };
    publish.observe = receive => sdk.onValue(target, snap => receive(snap.val()?.answers ?? {}));
    return publish;
}
