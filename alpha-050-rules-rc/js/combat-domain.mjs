export const MAX_PARTICIPANTS = 200;
export const MAX_ROUND = 1000000;
const ROLES = ['pg', 'enemy', 'ally', 'other'];

function integer(value, minimum, maximum, error) {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw Error(error);
    return value;
}

function participant(input) {
    const name = input.name?.trim();
    if (!name || name.length > 80 || !ROLES.includes(input.role)) throw Error('PARTICIPANT');
    const initiative = input.initiative == null ? null : integer(input.initiative, -999, 999, 'INITIATIVE');
    const pg = input.role === 'pg' ? input.pg : null;
    if (input.role === 'pg' && (!pg || typeof pg !== 'string')) throw Error('PARTICIPANT');
    const hp = input.role === 'pg' || !input.hp ? null : {
        enabled: input.hp.enabled === true,
        max: input.hp.max == null ? null : integer(input.hp.max, 1, 99999, 'HP'),
        current: input.hp.current == null ? null : integer(input.hp.current, -99999, 99999, 'HP'),
    };
    return { id: crypto.randomUUID(), name, role: input.role, initiative, pg, hp, excluded: false };
}

const priority = ({ initiative }) => initiative ?? -Infinity;

function insert(order, item) {
    const before = order.findIndex(other => priority(other) < priority(item));
    order.splice(before < 0 ? order.length : before, 0, item);
}

export function prepareCombat(present) {
    const state = { round: 0, current: null, spent: [], order: [], undo: null };
    return addParticipants(state, present.map(pg => ({ ...pg, role: 'pg' })), 1);
}

export function addParticipants(state, entries, quantity = 1) {
    integer(quantity, 1, MAX_PARTICIPANTS, 'QUANTITY');
    if (state.order.length + quantity * entries.length > MAX_PARTICIPANTS) throw Error('ROSTER_LIMIT');
    const order = [...state.order];
    for (const entry of entries) {
        for (let count = 0; count < quantity; count++) insert(order, participant(entry));
    }
    return { ...state, order };
}

function find(state, id) {
    const entry = state.order.find(row => row.id === id);
    if (!entry) throw Error('UNKNOWN_PARTICIPANT');
    return entry;
}

function update(state, id, updateEntry) {
    find(state, id);
    return { ...state, order: state.order.map(row => row.id === id ? updateEntry(row) : row) };
}

export function duplicate(state, id) {
    const source = find(state, id);
    if (source.role === 'pg') throw Error('DUPLICATE_PG');
    return addParticipants(state, [source]);
}

export function setInitiative(state, id, value) {
    const entry = find(state, id);
    const initiative = value == null ? null : integer(value, -999, 999, 'INITIATIVE');
    if (entry.initiative === initiative) return state;
    const order = state.order.filter(item => item.id !== id);
    insert(order, { ...entry, initiative });
    return { ...state, order };
}

export function move(state, id, delta) {
    const current = state.order.indexOf(find(state, id));
    const position = current + delta;
    const neighbor = state.order[position];
    if (!neighbor || ![-1, 1].includes(delta) ||
        (!state.round && neighbor.initiative !== state.order[current].initiative)) return state;
    const order = [...state.order];
    [order[current], order[position]] = [order[position], order[current]];
    return { ...state, order };
}

export function exclude(state, id, excluded) {
    return update(state, id, row => ({ ...row, excluded }));
}

export function start(state) {
    if (state.round) throw Error('ALREADY_ACTIVE');
    const first = state.order.find(row => !row.excluded);
    if (!first) throw Error('EMPTY_ROSTER');
    return { ...state, round: 1, current: first.id };
}

export function nextTurn(state) {
    if (!state?.round) return null;
    const eligible = state.order.filter(row => !row.excluded);
    return eligible.find(row => row.id !== state.current && !state.spent.includes(row.id)) ?? eligible[0] ?? null;
}

export function advance(state) {
    if (!state.round) throw Error('NOT_ACTIVE');
    const next = nextTurn(state);
    if (!next) throw Error('EMPTY_ROSTER');
    const spent = [...new Set([...state.spent, state.current])];
    const wraps = spent.includes(next.id);
    const round = integer(state.round + Number(wraps), 1, MAX_ROUND, 'ROUND_LIMIT');
    const undo = { round: state.round, current: state.current, spent: state.spent };
    return { ...state, round, current: next.id, spent: wraps ? [] : spent, undo };
}

export function skip(state, id) {
    if (state.current === id) return advance(state);
    const row = find(state, id);
    if (!state.round || row.excluded || state.spent.includes(id)) return state;
    return { ...state, spent: [...state.spent, id],
        undo: { round: state.round, current: state.current, spent: state.spent } };
}

export function correct(state) {
    return state.undo ? { ...state, ...state.undo, undo: null } : state;
}

export function hpSettings(state, id, settings) {
    return update(state, id, row => {
        if (row.role === 'pg') throw Error('HP_PLAYER');
        const { enabled, max, current } = settings;
        if (max != null) integer(max, 1, 99999, 'HP');
        if (current != null) integer(current, -99999, 99999, 'HP');
        return { ...row, hp: { enabled: enabled === true, max, current } };
    });
}

export function changeHp(state, id, amount, cure) {
    integer(amount, 1, 99999, 'HP');
    const { hp } = find(state, id);
    if (!hp?.enabled || hp.current == null) throw Error('HP_UNSET');
    return hpSettings(state, id, { ...hp, current: hp.current + (cure ? amount : -amount) });
}

export function projection(state, campaign) {
    if (!state?.round) return {};
    const current = state.order.find(row => row.id === state.current && !row.excluded);
    return Object.fromEntries(Object.entries(campaign.bindings ?? {}).filter(([uid, pg]) =>
        campaign.owners?.[pg] === uid && campaign.players[pg]?.active)
        .map(([uid, pg]) => [uid, { round: state.round, ownTurn: current?.pg === pg }]));
}
