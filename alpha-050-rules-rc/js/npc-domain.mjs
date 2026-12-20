import { canonical } from '../../alpha-020-b06d2-rc/js/backup.js';
import { dragonBreeds, dragonAges, dragonAlignments } from './dragon-data.mjs';
import { dragonFields, dragonNotes } from './dragon-generator.mjs';

export const NPC_PATH = 'masterContent/v1/npcs';
export const NPC_CAPACITY = 400;
export const MAX_NPC_BYTES = 3 * 1024 * 1024;
export const NPC_FIELDS = Object.freeze({
    name: 120, race: 80, sex: 9, age: 64, location: 120, occupation: 120, notes: 700,
});
export const raceLabels = Object.freeze({
    human: 'Umano', elf: 'Elfo', halfElf: 'Mezzelfo', dwarf: 'Nano', gnome: 'Gnomo',
    halfling: 'Halfling', halfOrc: 'Mezzorco',
});
export const sexLabels = Object.freeze({ male: 'Maschile', female: 'Femminile' });
export const ageLabels = Object.freeze({ child: 'Bambino', young: 'Giovane', adult: 'Adulto', elder: 'Anziano' });

const slotPattern = /^n[0-3][0-9]{2}$/;
const idPattern = /^n[0-3][0-9]{2}-[0-9a-f]{32}$/;
const noncePattern = /^[0-9a-f]{32}$/;
const kinds = ['save', 'delete', 'restore'];
const label = {
    name: 'Nome e cognome', race: 'Razza', sex: 'Sesso', age: 'Età',
    location: 'Località', occupation: 'Ruolo / Professione', notes: 'Annotazioni del Master',
};

const isObject = value => Boolean(value) && Object.getPrototypeOf(value) === Object.prototype;
export const nonce = () => crypto.randomUUID().replaceAll('-', '');

function hasOnly(value, allowed) {
    return isObject(value) && Object.keys(value).every(key => allowed.includes(key));
}

export function assertNpcSize(text) {
    if (new TextEncoder().encode(text).length > MAX_NPC_BYTES) throw Error('Il registro o il backup supera 3 MiB.');
}

export function normalizeNpc(raw) {
    if (!hasOnly(raw, Object.keys(NPC_FIELDS))) throw Error('Campi del PNG non riconosciuti.');
    const result = {};
    for (const [field, limit] of Object.entries(NPC_FIELDS)) {
        const input = Object.hasOwn(raw, field) ? raw[field] : '';
        if (typeof input !== 'string' || input.length > limit ||
            (field !== 'notes' && /[\r\n]/.test(input))) {
            throw Error(label[field] + ' non valido. Limite: ' + limit + ' caratteri.');
        }
        const value = (field === 'notes' ? input.replace(/\r\n?/g, '\n') : input.replace(/\t/g, ' ')).trim();
        if (field === 'sex' && value && !Object.values(sexLabels).includes(value)) throw Error('Sesso non valido.');
        if (value) result[field] = value;
    }
    if (!result.name) throw Error('Inserisci almeno un nome.');
    return result;
}

export function normalizeEntries(raw, strict = true) {
    if (!isObject(raw) || Object.keys(raw).length > NPC_CAPACITY) throw Error('Registro non valido o oltre 400 PNG.');
    const entries = {};
    for (const [slot, record] of Object.entries(raw)) {
        if (!slotPattern.test(slot) || !isObject(record)) throw Error('Posizione PNG non valida.');
        const { id, ...fields } = record;
        if (typeof id !== 'string' || !idPattern.test(id) || !id.startsWith(slot + '-')) throw Error('Identificativo PNG non valido.');
        const normalized = normalizeNpc(fields);
        if (strict && canonical(fields) !== canonical(normalized)) throw Error('Campi PNG in formato non normalizzato.');
        entries[slot] = { id, ...normalized };
    }
    assertNpcSize(JSON.stringify(entries));
    return entries;
}

export function readNpcDocument(raw) {
    if (raw === null) return { revision: 0, entries: {}, mutation: null };
    if (!hasOnly(raw, ['revision', 'mutation', 'data']) || !Number.isSafeInteger(raw.revision) || raw.revision < 1 ||
        !hasOnly(raw.mutation, ['id', 'kind']) || typeof raw.mutation.id !== 'string' ||
        !noncePattern.test(raw.mutation.id) || !kinds.includes(raw.mutation.kind) ||
        (Object.hasOwn(raw, 'data') && !hasOnly(raw.data, ['entries']))) {
        throw Error('Documento PNG non valido.');
    }
    return { revision: raw.revision, mutation: { ...raw.mutation }, entries: normalizeEntries(raw.data ? raw.data.entries : {}, false) };
}

export function nextNpcDocument(state, entries, kind, id = nonce()) {
    if (!Number.isSafeInteger(state.revision + 1) || !kinds.includes(kind) || !noncePattern.test(id) ||
        state.mutation?.id === id) throw Error('Revisione o operazione PNG non valida.');
    const content = normalizeEntries(entries);
    if ((kind === 'save' && !Object.keys(content).length) || (kind === 'delete' && state.revision === 0)) {
        throw Error('Operazione incompatibile con un registro vuoto.');
    }
    return { revision: state.revision + 1, mutation: { id, kind }, entries: content };
}

export function npcDocumentForStorage(state) {
    const { revision, mutation, entries } = state;
    const raw = { revision, mutation };
    if (Object.keys(entries).length) raw.data = { entries };
    assertNpcSize(JSON.stringify(raw));
    return raw;
}

export function recordById(entries, id) {
    const record = typeof id === 'string' && idPattern.test(id) ? entries[id.slice(0, 4)] : undefined;
    return record?.id === id ? record : undefined;
}

export function saveNpc(entries, fields, { id, creation } = {}) {
    const next = normalizeNpc(fields);
    if (id) {
        if (!recordById(entries, id)) throw Error('Il PNG è stato rimosso o sostituito. Apri nuovamente il registro.');
        return { ...entries, [id.slice(0, 4)]: { id, ...next } };
    }
    creation ??= nonce();
    if (!noncePattern.test(creation)) throw Error('Identificativo di creazione non valido.');
    if (Object.values(entries).some(record => record.id.endsWith('-' + creation))) {
        throw Error('Questo PNG è già presente. Apri la scheda dall’elenco.');
    }
    for (let index = 0; index < NPC_CAPACITY; index++) {
        const slot = 'n' + String(index).padStart(3, '0');
        if (!Object.hasOwn(entries, slot)) return { ...entries, [slot]: { id: slot + '-' + creation, ...next } };
    }
    throw Error('Il registro ha raggiunto il limite di 400 PNG.');
}

export function deleteNpc(entries, id) {
    if (!recordById(entries, id)) throw Error('Il PNG è già assente. Aggiorna il registro.');
    const result = { ...entries };
    delete result[id.slice(0, 4)];
    return result;
}

const collator = new Intl.Collator('it', { sensitivity: 'base' });
const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it');
export function searchNpcs(entries, query) {
    const term = fold(query.trim());
    return Object.values(entries).filter(record => ['name', 'race', 'location', 'occupation'].some(
        field => fold(record[field] ?? '').includes(term),
    )).sort((a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
}

export function npcFromProposal(proposal) {
    if (proposal?.kind === 'dragon') {
        const dragon = proposal.dragon;
        if (!hasOnly(dragon, Object.keys(dragonFields)) ||
            Object.keys(dragonFields).some(key => typeof dragon[key] !== 'string' || !dragon[key].trim()) ||
            !Object.hasOwn(dragonBreeds, dragon.breed) || !Object.hasOwn(dragonAges, dragon.age) ||
            !dragonAlignments.includes(dragon.alignment)) throw Error('Proposta draconica non valida.');
        return normalizeNpc({
            name: dragon.name, race: 'Drago ' + dragonBreeds[dragon.breed].label.toLocaleLowerCase('it'),
            age: dragonAges[dragon.age], notes: dragonNotes(dragon),
        });
    }
    if (!Object.hasOwn(raceLabels, proposal.race) || !Object.hasOwn(sexLabels, proposal.sex) ||
        !Object.hasOwn(ageLabels, proposal.age)) throw Error('Proposta di nome non valida.');
    return normalizeNpc({
        name: proposal.displayName, race: raceLabels[proposal.race],
        sex: sexLabels[proposal.sex], age: ageLabels[proposal.age],
    });
}