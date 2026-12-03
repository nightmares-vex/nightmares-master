// Open Game Content, see ../BESTIARIO-LICENZA.md.
import DATA from './bestiary-data.mjs';

export const BESTIARY = Object.freeze(DATA.map(record => Object.freeze(record)));

function normalize(value) {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

export function searchBestiary(query) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    return BESTIARY.filter(record => words.every(word => normalize(record.en + ' ' + (record.it ?? '')).includes(word)));
}
