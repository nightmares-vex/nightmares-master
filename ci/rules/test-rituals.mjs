import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import {
    acceptRitual, cancelRitual, configureRitual, evaluateRitualShare, resolveRitual,
} from '../../alpha-050-rules-rc/js/ritual-domain.mjs';
import { identities, preparation, session, terms } from './ritual-fixtures.mjs';

const create = (override = {}, current = session) => configureRitual(null, current, 0, { ...terms, ...override });
const acceptAll = ritual => Object.values(ritual.participants)
    .reduce((state, { pg, uid }) => acceptRitual(state, session, state.revision, uid, pg), ritual);
const ready = (override = {}, evidence = preparation) =>
    resolveRitual(acceptAll(create(override)), session, 1, evidence);

test('solitary ritual applies the general minimum to a level-zero slot', () => {
    const ritual = ready({ level: 0, slot: 0, assistants: [] });
    assert.equal(ritual.total, 1);
    assert.deepEqual(Object.keys(ritual.participants), ['celebrant']);
    assert.equal(ritual.participants.celebrant.share, 1);
});

test('cooperative shares are positive, sum to the slot and yield the celebrant remainder', () => {
    const ritual = create();
    assert.equal(ritual.total, 7);
    assert.deepEqual(Object.values(ritual.participants).map(seat => seat.share), [4, 2, 1]);
    for (const share of [0, -1, 0.5, 6, 8]) {
        assert.throws(() => create({ assistants: [{ ...terms.assistants[0], share }, terms.assistants[1]] }), /RITUAL_SHARE/);
    }
});

test('a fourth or repeated participant, an unbound identity and an absent PG are rejected', () => {
    assert.throws(() => create({ assistants: [...terms.assistants, { pg: 'fixture-d21', share: 1 }] }), /RITUAL_PARTICIPANTS/);
    assert.throws(() => create({ assistants: [{ pg: terms.celebrant, share: 2 }] }), /RITUAL_PARTICIPANTS/);
    assert.throws(() => create({}, { ...session, bindings: {} }), /RITUAL_PARTICIPANT/);
    assert.throws(() => create({}, { ...session, attendance: { [terms.celebrant]: true } }), /RITUAL_PARTICIPANT/);
});

test('only the current invited account can acknowledge an invitation once', () => {
    const ritual = create();
    const pg = terms.assistants[0].pg;
    assert.throws(() => acceptRitual(ritual, session, 1, identities[terms.celebrant], pg), /RITUAL_PARTICIPANT/);
    const accepted = acceptRitual(ritual, session, 1, identities[pg], pg);
    assert.equal(accepted.participants.assistant1.acceptedRevision, 1);
    assert.equal(ritual.participants.assistant1.acceptedRevision, undefined);
    assert.throws(() => acceptRitual(accepted, session, 1, identities[pg], pg), /RITUAL_ACCEPTED/);
});

test('a share edit invalidates every acceptance and stale commands', () => {
    const first = acceptAll(create());
    assert.equal(configureRitual(first, session, 1, terms), first);
    const edited = configureRitual(first, session, 1, { ...terms, slot: 8 });
    assert.equal(edited.revision, 2);
    assert.equal(edited.participants.celebrant.share, 5);
    assert.ok(Object.values(edited.participants).every(seat => seat.acceptedRevision === undefined));
    assert.throws(() => acceptRitual(edited, session, 1, identities[terms.celebrant], terms.celebrant), /RITUAL_REVISION/);
    assert.throws(() => resolveRitual(edited, session, 2, preparation), /RITUAL_ACCEPTANCES/);
});

test('cancellation is terminal and produces no applicable share', () => {
    const cancelled = cancelRitual(create(), session, 1);
    assert.equal(cancelled.phase, 'cancelled');
    assert.throws(() => resolveRitual(cancelled, session, 1, preparation), /RITUAL_PHASE/);
    assert.throws(() => evaluateRitualShare(cancelled, terms.celebrant, { load: 6 }), /RITUAL_PHASE/);
});

test('resolution requires a full attestation and cannot repeat', () => {
    const ritual = acceptAll(create());
    for (const invalid of [{ preparedMinutes: 9 }, { allPresentAndQualified: false }, { spellAccessible: false }]) {
        assert.throws(() => resolveRitual(ritual, session, 1, { ...preparation, ...invalid }), /RITUAL_PREPARATION/);
    }
    const resolved = resolveRitual(ritual, session, 1, preparation);
    assert.equal(resolved.phase, 'resolved');
    assert.throws(() => resolveRitual(resolved, session, 1, preparation), /RITUAL_PHASE/);
});

test('individual overload uses the spell level, the personal excess and the qualified celebrant bonus', () => {
    const ritual = ready();
    const sheet = { load: 8, personalLimit: 9, concentrationBonus: 4 };
    assert.deepEqual(evaluateRitualShare(ritual, terms.celebrant, sheet),
        { before: 8, after: 12, personalLimit: 9, excess: 3, dc: 20, ritualBonus: 2, concentrationBonus: 6 });
    assert.deepEqual(evaluateRitualShare(ritual, terms.assistants[0].pg, sheet),
        { before: 8, after: 10, personalLimit: 9, excess: 1, dc: 18, ritualBonus: 0, concentrationBonus: 4 });
    assert.equal(evaluateRitualShare(ritual, terms.assistants[1].pg, sheet).dc, null);
    for (const evidence of [{ conditionsAdequate: false }, { uninterrupted: false }]) {
        assert.equal(evaluateRitualShare(ready({}, { ...preparation, ...evidence }), terms.celebrant, sheet).ritualBonus, 0);
    }
});

test('the session ID and active state guard every mutation while a resolved share can still be evaluated', () => {
    const ritual = acceptAll(create());
    const ended = { ...session, state: 'closed' };
    const other = { ...session, id: 'fixture-other-session' };
    assert.throws(() => create({}, ended), /RITUAL_SESSION/);
    assert.throws(() => acceptRitual(create(), ended, 1, identities[terms.celebrant], terms.celebrant), /RITUAL_SESSION/);
    assert.throws(() => resolveRitual(ritual, other, 1, preparation), /RITUAL_SESSION/);
    assert.throws(() => cancelRitual(ritual, ended, 1), /RITUAL_SESSION/);
    assert.equal(evaluateRitualShare(ready(), terms.celebrant,
        { load: 0, personalLimit: 9, concentrationBonus: 3 }).after, 4);
});

const b3 = '4975d7f81e97b95ba54b17da7ea5bb7055e71420';
const html = execFileSync('git', ['show', b3 + ':player-050-rules-rc/index.html'], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
});
const save = html.match(/^\s*(function save\(\).*?)\r?$/m)?.[1];
const confirmImport = html.match(/^\s*(function confirmImport\(\)\{[\s\S]*?^\s*\})\r?\n\s*function recoveryScreen/m)?.[1];
assert.ok(save && confirmImport, 'Player baseline save and import functions must be found');

function player(storage, state, lastStored) {
    const context = createContext({
        KEY: 'synthetic-sheet', localStorage: storage, S: state, lastStored,
        recoveryRaw: null, storageWarning: false, personalEpoch: 1,
        validateImport() {}, closeModal() {}, render() {}, toast() {},
        undoStack: [], view: 'home', zone: 0, magicDraft: null, profileDraft: null, traumaDraft: null,
    });
    runInContext(save + '\n' + confirmImport, context);
    return context;
}

test('baseline evidence: two valid same-origin writers can both save and lose a personal change', () => {
    let stored = JSON.stringify({ load: 3, stress: 1 });
    const initial = stored;
    let afterRead;
    const storage = {
        getItem() {
            const snapshot = stored;
            const interleave = afterRead;
            afterRead = null;
            interleave?.();
            return snapshot;
        },
        setItem(_key, raw) { stored = raw; },
    };
    const first = player(storage, { load: 7, stress: 1 }, initial);
    const concurrent = player(storage, { load: 3, stress: 4 }, initial);
    afterRead = () => assert.equal(concurrent.save(), true);
    assert.equal(first.save(), true);
    assert.deepEqual(JSON.parse(stored), { load: 7, stress: 1 });
});

test('baseline evidence: a stale backup replaces the load and any incidentally stored operation marker', () => {
    const old = { load: 5, stress: 3 };
    let stored = JSON.stringify({ ...old, load: 9, ritualMarker: 'synthetic-operation' });
    const storage = { getItem: () => stored, setItem(_key, raw) { stored = raw; } };
    const device = player(storage, JSON.parse(stored), stored);
    device.importedState = { state: old, characterId: null, epoch: 1 };
    device.confirmImport();
    assert.deepEqual(JSON.parse(stored), old);
});

test('baseline evidence: two device stores for the same PG can each persist without a shared checkpoint', () => {
    const initial = JSON.stringify({ load: 4, stress: 3 });
    const devices = Array.from({ length: 2 }, () => {
        let stored = initial;
        const storage = { getItem: () => stored, setItem(_key, raw) { stored = raw; } };
        const client = player(storage, { load: 7, stress: 3 }, initial);
        assert.equal(client.save(), true);
        return JSON.parse(stored);
    });
    assert.deepEqual(devices, [{ load: 7, stress: 3 }, { load: 7, stress: 3 }]);
});
