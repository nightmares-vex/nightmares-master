import assert from 'node:assert/strict';
import test from 'node:test';
import { canonical } from '../../alpha-020-b06d2-rc/js/backup.js';
import {
    NPC_CAPACITY, MAX_NPC_BYTES, NPC_PATH, deleteNpc, nextNpcDocument, normalizeEntries,
    normalizeNpc, npcDocumentForStorage, npcFromProposal, readNpcDocument, recordById, saveNpc, searchNpcs,
} from '../../alpha-050-rules-rc/js/npc-domain.mjs';
import { makeNpcBackup, parseNpcBackup } from '../../alpha-050-rules-rc/js/npc-backup.mjs';
import { NpcConflict, createNpcStore } from '../../alpha-050-rules-rc/js/npc-store.mjs';
import { ages, races, sexes, generateNames } from '../../alpha-050-rules-rc/js/name-generator.mjs';
import { nameData } from '../../alpha-050-rules-rc/js/name-data.mjs';
import { generateDragon, dragonNotes } from '../../alpha-050-rules-rc/js/dragon-generator.mjs';

test('DRAGON · narrative proposal maps to the existing PNG contract without a write', () => {
    const dragon = { ...generateDragon({ breed: 'red', age: 'adult' }, () => 0), name: 'Figura sintetica draconica' };
    const mapped = npcFromProposal({ kind: 'dragon', dragon });
    assert.deepEqual(mapped, { name: dragon.name, race: 'Drago rosso', age: 'Adulto', notes: dragonNotes(dragon) });
    assert.deepEqual(Object.keys(mapped).sort(), ['age', 'name', 'notes', 'race']);
    assert.ok(mapped.notes.includes('Indole (allineamento):'));
    assert.equal(saveNpc({}, mapped, { creation: 'a'.repeat(32) }).n000.notes, mapped.notes);
});

test('DRAGON · 700-character notes boundary is exact, with no silent truncation', () => {
    const dragon = generateDragon({ breed: 'blue', age: 'young' }, () => 0);
    const length = dragonNotes({ ...dragon, appearance: '' }).length;
    const exact = { ...dragon, appearance: 'x'.repeat(700 - length) };
    assert.equal(npcFromProposal({ kind: 'dragon', dragon: exact }).notes.length, 700);
    assert.throws(() => npcFromProposal({ kind: 'dragon', dragon: { ...exact, appearance: exact.appearance + 'x' } }));
    assert.throws(() => npcFromProposal({ kind: 'dragon', dragon: { ...dragon, name: 'x'.repeat(121) } }));
});

test('DRAGON · invalid or incompatible proposal is refused and names remain compatible', () => {
    const dragon = generateDragon({}, () => 0);
    for (const invalid of [{ ...dragon, breed: 'unknown' }, { ...dragon, age: 'unknown' },
        { ...dragon, alignment: 'unknown' }, { ...dragon, motivation: '' }, { ...dragon, hp: 100 }]) {
        assert.throws(() => npcFromProposal({ kind: 'dragon', dragon: invalid }));
    }
    const proposal = generateNames({ race: 'human', sex: 'male', age: 'adult', includeSurname: false }, () => 0)[0];
    assert.deepEqual(npcFromProposal(proposal), { name: proposal.displayName, race: 'Umano', sex: 'Maschile', age: 'Adulto' });
});

const first = '1'.repeat(32), second = '2'.repeat(32);
const realm = 'https://fixture.example.invalid';
const one = saveNpc({}, { name: 'Figura sintetica' }, { creation: first });
const record = one.n000;
const absent = readNpcDocument(null);
const initial = nextNpcDocument(absent, one, 'save', first);
const initialRaw = npcDocumentForStorage(initial);

test('REG-001 · an explicitly saved name alone creates a stable identifier', () => {
    assert.deepEqual(one, { n000: { id: 'n000-' + first, name: 'Figura sintetica' } });
    assert.equal(recordById(one, record.id), record);
    assert.deepEqual(initialRaw, {
        revision: 1, mutation: { id: first, kind: 'save' }, data: { entries: one },
    });
});

test('REG-001 · trimming does not admit a blank or incompatible name', () => {
    for (const name of ['', ' \t ', '\n', false, null, 2, 'x'.repeat(121)]) {
        assert.throws(() => normalizeNpc({ name }));
    }
    assert.throws(() => normalizeNpc({ name: 'Figura A', level: 1 }));
});

test('REG-001 · normalizes optional fields, custom races and multiline notes', () => {
    assert.deepEqual(normalizeNpc({
        name: ' Figura A ', race: ' Stirpe sintetica ', sex: 'Femminile', age: ' Più antica dell’archivio ',
        location: 'Località sintetica', occupation: '', notes: ' Riga A\r\nRiga B ',
    }), {
        name: 'Figura A', race: 'Stirpe sintetica', sex: 'Femminile', age: 'Più antica dell’archivio',
        location: 'Località sintetica', notes: 'Riga A\nRiga B',
    });
    for (const fields of [{ sex: 'Casuale' }, { notes: 5 }, { occupation: 'Riga A\nRiga B' }, { race: null }]) {
        assert.throws(() => normalizeNpc({ name: 'Figura A', ...fields }));
    }
});

test('REG-001 · homonyms coexist and editing the name preserves the original ID', () => {
    const two = saveNpc(one, { name: record.name }, { creation: second });
    assert.deepEqual(searchNpcs(two, '').map(item => item.name), [record.name, record.name]);
    const updated = saveNpc(two, { name: 'Figura rinominata' }, { id: record.id });
    assert.deepEqual(updated, { n000: { ...record, name: 'Figura rinominata' }, n001: two.n001 });
    assert.throws(() => saveNpc(two, { name: 'Ripetizione' }, { creation: first }), /già presente/);
});

test('REG-001 · deletion retains a valid revision and reused slots get distinct IDs', () => {
    const empty = deleteNpc(one, record.id);
    const removed = nextNpcDocument(initial, empty, 'delete', second);
    assert.deepEqual(npcDocumentForStorage(removed), { revision: 2, mutation: { id: second, kind: 'delete' } });
    assert.deepEqual(readNpcDocument(npcDocumentForStorage(removed)), removed);
    const after = saveNpc(empty, { name: 'Altra figura' }, { creation: second });
    assert.notEqual(after.n000.id, record.id);
    assert.throws(() => deleteNpc(after, record.id), /assente/);
});

test('REG-001 · search matches the requested fields case-insensitively and orders by name', () => {
    const entries = {
        n001: { id: 'n001-' + second, name: 'Zéra', occupation: 'Cartografa', notes: 'Sempre assente' },
        n000: { ...record, name: 'Aléna', race: 'Fòglia', location: 'Città Alta' },
    };
    assert.deepEqual(searchNpcs(entries, '').map(({ name }) => name), ['Aléna', 'Zéra']);
    for (const [query, name] of [[' ALÉ ', 'Aléna'], ['foglia', 'Aléna'], ['CITTÀ', 'Aléna'], ['CARTOGRAFA', 'Zéra']]) {
        assert.deepEqual(searchNpcs(entries, query).map(item => item.name), [name]);
    }
    assert.deepEqual(searchNpcs(entries, 'sempre'), []);
});

test('REG-001 · enforces limits and validates slot, ID, shape and revision', () => {
    const full = Object.fromEntries(Array.from({ length: NPC_CAPACITY }, (_, index) => {
        const slot = 'n' + String(index).padStart(3, '0');
        return [slot, { id: slot + '-' + index.toString(16).padStart(32, '0'), name: 'Figura ' + index }];
    }));
    assert.equal(Object.keys(normalizeEntries(full)).length, 400);
    assert.throws(() => saveNpc(full, record, { creation: second }));
    assert.throws(() => saveNpc(full, { name: 'Eccedenza' }, { creation: second }), /400/);
    assert.throws(() => normalizeEntries({ n001: record }), /Identificativo/);
    for (const invalid of [{ revision: -1 }, { revision: 1, mutation: initial.mutation, data: [] },
        { ...initialRaw, data: { entries: { n000: { ...record, unknown: '' } } } }, { ...initialRaw, global: true }]) {
        assert.throws(() => readNpcDocument(invalid));
    }
    assert.throws(() => nextNpcDocument(initial, one, 'save', first), /Revisione/);
});

test('REG-001 · transfers resolved generator metadata into editable text fields', () => {
    const proposal = generateNames({ race: 'elf', sex: 'random', age: 'random', includeSurname: true }, () => 0.99)[0];
    assert.deepEqual(npcFromProposal(proposal), {
        name: proposal.displayName, race: 'Elfo', sex: 'Femminile', age: 'Anziano',
    });
    assert.throws(() => npcFromProposal({ ...proposal, sex: 'random' }));
    assert.deepEqual(saveNpc({}, { ...npcFromProposal(proposal), race: 'Stirpe rivista' }, { creation: first }).n000.race, 'Stirpe rivista');
});

test('GEN-001 · curated pools preserve volume, cross-filter distinction and pronunciation-friendly form', () => {
    for (const race of races) {
        const distinct = new Set();
        for (const sex of sexes) for (const age of ages) {
            const names = nameData[race].given[sex][age];
            assert.ok(names.length >= 12);
            for (const name of names) {
                assert.match(name, /^\p{Lu}\p{L}{1,15}$/u);
                distinct.add(name);
            }
        }
        assert.ok(distinct.size >= 96);
        assert.equal(new Set(nameData[race].surnames).size, 8);
    }
});

test('REG-001 · a dedicated backup round trip preserves IDs and multiline text', async () => {
    const entries = { n000: { ...record, notes: 'Riga A\nRiga B', race: 'Stirpe sintetica' } };
    const text = await makeNpcBackup(entries, realm, new Date('2026-02-20T12:03:00.000Z'));
    const raw = JSON.parse(text);
    assert.equal(raw.kind, 'nightmares-master-npcs');
    assert.equal(raw.version, 1);
    assert.equal(raw.realm, realm);
    await assert.rejects(parseNpcBackup(text, 'https://alt.example.invalid'), /ambiente/);
    assert.match(raw.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(await parseNpcBackup(text, realm), { exportedAt: raw.exportedAt, entries });
});

test('REG-001 · an empty backup can replace the content without importing the old revision', async () => {
    const backup = await parseNpcBackup(await makeNpcBackup({}, realm), realm);
    const after = nextNpcDocument(initial, backup.entries, 'restore', second);
    assert.deepEqual(npcDocumentForStorage(after), { revision: 2, mutation: { id: second, kind: 'restore' } });
});

test('REG-001 · rejects corrupted, incompatible and over-limit backup content', async () => {
    const clean = JSON.parse(await makeNpcBackup(one, realm));
    const incompatible = [{ ...clean, version: 2 }, { ...clean, revision: 1 }, { ...clean, sha256: '0'.repeat(64) },
        { ...clean, entries: { n000: { ...record, name: 'Alterazione' } } }];
    await Promise.all(incompatible.map(backup => assert.rejects(parseNpcBackup(JSON.stringify(backup)))));
    await assert.rejects(parseNpcBackup('['));
    await assert.rejects(parseNpcBackup('z'.repeat(MAX_NPC_BYTES + 1)), /3 MiB/);
    const { sha256, ...body } = { ...clean, entries: { n000: { ...record, level: 1 } } };
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(body)))).toString('hex');
    await assert.rejects(parseNpcBackup(JSON.stringify({ ...body, sha256: digest }), realm), /Campi/);
});

function cloudFixture(raw = null) {
    return {
        value: raw, writes: [], allowed: true,
        ready() { return this.allowed; },
        read() { return this.value; },
        update(changes) { this.writes.push(changes); this.value = changes[NPC_PATH]; },
    };
}

test('REG-001 · only an explicit store write initializes the previously absent branch', async () => {
    const cloud = cloudFixture();
    const store = createNpcStore(cloud);
    assert.deepEqual(await store.read(), absent);
    assert.deepEqual(cloud.writes, []);
    const result = await store.write(0, 'save', () => one);
    assert.equal(result.revision, 1);
    assert.deepEqual(Object.keys(cloud.writes[0]), [NPC_PATH]);
});

test('REG-001 · stale writes return the latest authorized revision without a mutation', async () => {
    const cloud = cloudFixture(initialRaw);
    const store = createNpcStore(cloud);
    await assert.rejects(store.write(0, 'restore', () => ({})), error =>
        error instanceof NpcConflict && error.state.revision === 1);
    assert.deepEqual(cloud.writes, []);
});

test('REG-001 · a lost acknowledgement is recovered only by matching the backend receipt', async () => {
    const cloud = cloudFixture();
    const original = cloud.update;
    cloud.update = function (changes) { original.call(this, changes); throw Error('Interrupted'); };
    const result = await createNpcStore(cloud).write(0, 'save', () => one);
    assert.equal(result.mutation.id, cloud.value.mutation.id);
    assert.equal(cloud.writes.length, 1);
});

test('REG-001 · an unconfirmed write is never replayed automatically', async () => {
    const cloud = cloudFixture();
    let attempts = 0;
    cloud.update = () => { attempts++; throw Error('Interrupted'); };
    await assert.rejects(createNpcStore(cloud).write(0, 'save', () => one), /non confermato/);
    assert.equal(attempts, 1);
    assert.equal(cloud.value, null);
});

test('REG-001 · loss of authorization before the confirmation invalidates pending I/O', async () => {
    const cloud = cloudFixture(initialRaw);
    cloud.read = () => Promise.resolve().then(() => { cloud.allowed = false; return initialRaw; });
    await assert.rejects(createNpcStore(cloud).write(1, 'restore', () => ({})), /Sessione privata/);
    assert.deepEqual(cloud.writes, []);
});