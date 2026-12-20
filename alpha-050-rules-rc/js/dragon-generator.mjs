import { dragonBreeds, dragonAges, dragonAlignments, dragonNarrative } from './dragon-data.mjs';

export const dragonFields = Object.freeze({
    name: 'Nome', breed: 'Stirpe', age: 'Età', appearance: 'Aspetto', personality: 'Personalità',
    alignment: 'Indole (allineamento)', motivation: 'Motivazioni', peculiarity: 'Peculiarità',
});

export function dragonNames(breed) {
    if (!Object.hasOwn(dragonBreeds, breed)) throw RangeError('Stirpe draconica non valida.');
    const { names, combinations } = dragonBreeds[breed];
    return [...new Set([...names, ...combinations.map(([prefix, suffix]) => prefix + suffix)])];
}

function choose(values, random, previous) {
    const alternatives = values.filter(value => value !== previous);
    const pool = alternatives.length ? alternatives : values;
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw RangeError('Sorgente casuale non valida.');
    return pool[Math.floor(value * pool.length)];
}

function validateFilters(breed, age) {
    if (typeof breed !== 'string' || (breed !== '' && !Object.hasOwn(dragonBreeds, breed))) throw RangeError('Stirpe draconica non valida.');
    if (typeof age !== 'string' || (age !== '' && !Object.hasOwn(dragonAges, age))) throw RangeError('Categoria d’età non valida.');
}

export function generateDragon({ breed = '', age = '' } = {}, random = Math.random) {
    validateFilters(breed, age);
    const result = {
        breed: breed || choose(Object.keys(dragonBreeds), random),
        age: age || choose(Object.keys(dragonAges), random),
    };
    for (const field of Object.keys(dragonFields)) {
        if (field !== 'breed' && field !== 'age') result[field] = fieldValue(result, field, random);
    }
    return result;
}

function fieldValue(result, field, random) {
    switch (field) {
        case 'name': return choose(dragonNames(result.breed), random, result.name);
        case 'breed': return choose(Object.keys(dragonBreeds), random, result.breed);
        case 'age': return choose(Object.keys(dragonAges), random, result.age);
        case 'appearance': return choose(dragonBreeds[result.breed].appearances, random, result.appearance);
        case 'alignment': return choose(dragonAlignments, random, result.alignment);
        case 'personality':
        case 'motivation':
        case 'peculiarity': return choose(dragonNarrative[field], random, result[field]);
        default: throw RangeError('Campo draconico non valido.');
    }
}

export function regenerateDragonField(result, field, random = Math.random) {
    validateFilters(result.breed, result.age);
    if (!result.breed || !result.age) throw RangeError('Stirpe ed età richieste.');
    return { ...result, [field]: fieldValue(result, field, random) };
}

export function dragonNotes(result) {
    return ['appearance', 'personality', 'alignment', 'motivation', 'peculiarity']
        .map(field => dragonFields[field] + ': ' + result[field].trim()).join('\n');
}
