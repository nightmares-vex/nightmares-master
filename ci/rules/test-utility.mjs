import assert from 'node:assert/strict';
import test from 'node:test';
import { nameData } from '../../alpha-050-rules-rc/js/name-data.mjs';
import { ages, races, sexes, generateNames } from '../../alpha-050-rules-rc/js/name-generator.mjs';
import { calculateTrauma } from '../../alpha-050-rules-rc/js/trauma-calculator.mjs';
import { dragonBreeds, dragonAges, dragonAlignments } from '../../alpha-050-rules-rc/js/dragon-data.mjs';
import { dragonFields, dragonNames, generateDragon, regenerateDragonField, dragonNotes } from '../../alpha-050-rules-rc/js/dragon-generator.mjs';

const filters = { race: 'human', sex: 'male', age: 'adult', includeSurname: false };

test('DRAGON · exact permitted corpus and finite breed-specific phonetic combinations', () => {
    const breeds = Object.keys(dragonBreeds);
    const corpus = breeds.flatMap(breed => dragonBreeds[breed].names);
    assert.equal(breeds.length, 10);
    assert.equal(corpus.length, 97);
    assert.equal(new Set(corpus).size, 87);
    assert.equal(Object.keys(dragonAges).length, 12);
    assert.equal(dragonAlignments.length, 9);
    for (const breed of breeds) {
        const { names, combinations } = dragonBreeds[breed];
        assert.equal(combinations.length, 3);
        for (const [prefix, suffix] of combinations) {
            assert.ok(names.some(name => name.startsWith(prefix)));
            assert.ok(names.some(name => name.endsWith(suffix)));
        }
        assert.deepEqual(dragonNames(breed), [...names, ...combinations.map(parts => parts.join(''))]);
    }
    const catalogue = breeds.flatMap(dragonNames);
    assert.equal(catalogue.length, 127);
    assert.equal(new Set(catalogue).size, 117);
});

test('DRAGON · every pair of fixed breed and age generates all eight narrative fields', () => {
    for (const breed of Object.keys(dragonBreeds)) {
        for (const age of Object.keys(dragonAges)) {
            const dragon = generateDragon({ breed, age }, () => 0.999);
            assert.equal(dragon.breed, breed);
            assert.equal(dragon.age, age);
            assert.deepEqual(Object.keys(dragon).sort(), Object.keys(dragonFields).sort());
            assert.ok(Object.values(dragon).every(value => typeof value === 'string' && value.trim()));
            assert.ok(dragonNames(breed).includes(dragon.name));
            assert.ok(dragonNotes(dragon).length <= 700);
        }
    }
});

test('DRAGON · optional filters and all nine alignments for every breed', () => {
    const seenBreed = new Set(), seenAge = new Set();
    for (let index = 0; index < 120; index++) {
        const dragon = generateDragon({}, () => (index + 0.5) / 120);
        seenBreed.add(dragon.breed);
        seenAge.add(dragon.age);
    }
    assert.equal(seenBreed.size, 10);
    assert.equal(seenAge.size, 12);
    for (const breed of Object.keys(dragonBreeds)) {
        const alignments = new Set(dragonAlignments.map((_, index) =>
            generateDragon({ breed }, () => (index + 0.5) / 9).alignment));
        assert.deepEqual(alignments, new Set(dragonAlignments));
        assert.ok(Object.hasOwn(dragonAges, generateDragon({ breed }, () => 0).age));
    }
    assert.equal(generateDragon({ age: 'adult' }, () => 0).age, 'adult');
});

test('DRAGON · deterministic generation preserves the catalogue and can regenerate the entire result', () => {
    const before = JSON.stringify(dragonBreeds);
    const first = generateDragon({}, () => 0);
    assert.deepEqual(generateDragon({}, () => 0), first);
    assert.notDeepEqual(generateDragon({}, () => 0.999), first);
    assert.equal(JSON.stringify(dragonBreeds), before);
});

test('DRAGON · reroll changes exactly its field and preserves edited fields', () => {
    const original = generateDragon({ breed: 'red', age: 'adult' }, () => 0);
    const result = { ...original, name: 'Nome sintetico', appearance: 'Aspetto sintetico',
        personality: 'Personalità sintetica', motivation: 'Motivazione sintetica', peculiarity: 'Peculiarità sintetica' };
    for (const field of Object.keys(dragonFields)) {
        const rerolled = regenerateDragonField(result, field, () => 0);
        assert.notEqual(rerolled[field], result[field]);
        for (const other of Object.keys(dragonFields)) {
            if (other !== field) assert.equal(rerolled[other], result[other]);
        }
    }
    assert.equal(result.name, 'Nome sintetico');
});

test('DRAGON · invalid filters, field and random source are rejected', () => {
    for (const input of [{ breed: 'unknown' }, { age: 'unknown' }, { breed: null }, { age: 0 }]) {
        assert.throws(() => generateDragon(input, () => 0), RangeError);
    }
    assert.throws(() => dragonNames('unknown'), RangeError);
    const dragon = generateDragon({}, () => 0);
    assert.throws(() => regenerateDragonField(dragon, 'invalid', () => 0), RangeError);
    for (const value of [-1, 1, NaN, Infinity]) assert.throws(() => generateDragon({}, () => value), RangeError);
});

for (const race of races) {
    test(`GEN-001 · ${race}: availability and distinct names for every fixed sex and age`, () => {
        const namePools = new Set();
        for (const sex of sexes) {
            for (const age of ages) {
                const expected = new Set(nameData[race].given[sex][age]);
                assert.ok(expected.size >= 5);
                for (const givenName of expected) {
                    assert.ok(!namePools.has(givenName), `Shared name pool entry: ${givenName}`);
                    namePools.add(givenName);
                }
                for (const random of [() => 0, () => 0.999999]) {
                    const result = generateNames({ ...filters, race, sex, age }, random);
                    assert.equal(result.length, 5);
                    assert.equal(new Set(result.map(name => name.displayName)).size, 5);
                    for (const proposal of result) {
                        assert.ok(expected.has(proposal.givenName));
                        assert.deepEqual(proposal, {
                            race, sex, age, givenName: proposal.givenName, surname: null,
                            displayName: proposal.givenName,
                        });
                    }
                }
            }
        }
    });
}

test('GEN-001 · random sex and age draw from the allowed pools', () => {
    const draw = (sex, age, random) => generateNames({ ...filters, sex, age }, () => random)[0];
    assert.equal(draw('random', 'child', 0).sex, 'male');
    assert.equal(draw('random', 'child', 0.99).sex, 'female');
    assert.equal(draw('female', 'random', 0).age, 'child');
    assert.equal(draw('female', 'random', 0.99).age, 'elder');
    assert.equal(draw('random', 'adult', 0.99).age, 'adult');
});

test('GEN-001 · surnames come from the selected race and are separately reusable', () => {
    for (const race of races) {
        const result = generateNames({ ...filters, race, includeSurname: true }, () => 0.75);
        assert.equal(new Set(result.map(name => name.givenName)).size, 5);
        for (const name of result) {
            assert.ok(nameData[race].surnames.includes(name.surname));
            assert.equal(name.displayName, name.givenName + ' ' + name.surname);
        }
    }
});

test('GEN-001 · invalid and missing filters are rejected before random draws', () => {
    const draw = () => assert.fail('Unexpected random draw');
    for (const bad of [null, {}, { ...filters, race: 'toString' }, { ...filters, sex: 'other' },
        { ...filters, age: 2 }, { ...filters, includeSurname: 'true' }]) {
        assert.throws(() => generateNames(bad, draw), RangeError);
    }
});

test('GEN-001 · deterministic calls are repeatable and do not consume the dataset', () => {
    const selected = Object.freeze({ ...filters, sex: 'random', age: 'random', includeSurname: true });
    const sample = () => {
        let seed = 193;
        return generateNames(selected, () => {
            seed = (seed * 43 + 29) % 4093;
            return seed / 4093;
        });
    };
    const first = sample();
    first[0].displayName = 'Proposta modificata da un chiamante';
    assert.notDeepEqual(first, sample());
    assert.deepEqual(sample(), sample());
});

const trauma = { maxHp: 40, damage: 22, source: 'melee', strength: 3 };

for (const [maxHp, damage, options, threshold, reasons, bonus] of [
    [19, 9, {}, 10, [], 0],
    [19, 10, {}, 10, ['threshold'], 0],
    [47, 23, {}, 24, [], 0],
    [47, 24, {}, 24, ['threshold'], 0],
    [40, 14, { critical: true }, 20, ['critical'], 0],
    [40, 22, {}, 20, ['threshold'], 0],
    [40, 22, { critical: true }, 20, ['critical', 'threshold'], 2],
    [40, 22, { nonlethal: true }, 20, [], 0],
]) {
    const label = Object.keys(options)[0] ?? 'ordinario';
    test(`CALC-001 · caso di riferimento: ${maxHp} PF, ${damage} danni, ${label}`, () => {
        const result = calculateTrauma({ ...trauma, maxHp, damage, ...options });
        const requiresSave = reasons.length > 0;
        assert.deepEqual(result, {
            threshold, effectiveDamage: damage, reasons, bonus, requiresSave,
            baseDc: 18, finalDc: requiresSave ? 18 + bonus : null, errors: {},
        });
    });
}

test('CALC-001 · critical immunity removes the critical trigger and the bonus only', () => {
    const options = { ...trauma, critical: true, immuneToCritical: true };
    assert.deepEqual(calculateTrauma(options).reasons, ['threshold']);
    assert.equal(calculateTrauma(options).finalDc, 18);
    assert.equal(calculateTrauma({ ...options, damage: 19 }).requiresSave, false);
});

test('CALC-001 · nonlethal damage overrides both ordinary triggers', () => {
    const result = calculateTrauma({ ...trauma, nonlethal: true, critical: true });
    assert.equal(result.requiresSave, false);
    assert.deepEqual(result.reasons, []);
    assert.equal(result.bonus, 0);
});

test('CALC-001 · explicit risk can require a save for nonlethal or zero damage', () => {
    for (const options of [{ nonlethal: true, critical: true }, { damage: 0, immuneToCritical: true }]) {
        const result = calculateTrauma({ ...trauma, ...options, explicitRisk: true });
        assert.deepEqual(result.reasons, ['explicit']);
        assert.equal(result.finalDc, 18);
    }
});

test('CALC-001 · a confirmed critical requires effective lethal damage', () => {
    const result = calculateTrauma({ ...trauma, damage: 0, critical: true });
    assert.equal(result.requiresSave, false);
    assert.deepEqual(result.reasons, []);
});

test('CALC-001 · multiple criteria add the critical/threshold bonus only once', () => {
    const result = calculateTrauma({ ...trauma, critical: true, explicitRisk: true, bab: 17 });
    assert.deepEqual(result.reasons, ['critical', 'threshold', 'explicit']);
    assert.equal(result.finalDc, 20);
});

for (const [source, fields, expected] of [
    ['melee', { strength: -16 }, -1],
    ['ranged', { dexterity: -3, strength: 11 }, 12],
    ['spellSave', { spellDc: 17.25 }, 17.25],
    ['spellNoSave', { spellLevel: 0, castingModifier: -2 }, 8],
    ['spellNoSave', { spellLevel: 12, castingModifier: 8 }, 30],
    ['effect', { effectDc: 103.5 }, 103.5],
]) {
    test(`CALC-001 · ${source}: base CD ${expected} without artificial limits or rounding`, () => {
        const result = calculateTrauma({ ...trauma, source, ...fields, critical: true });
        assert.equal(result.baseDc, expected);
        assert.equal(result.finalDc, expected + 2);
    });
}

test('CALC-001 · missing PF or damage cannot produce a save decision', () => {
    for (const key of ['maxHp', 'damage']) {
        const result = calculateTrauma({ ...trauma, [key]: undefined, explicitRisk: true });
        assert.deepEqual(result.errors, { [key]: true });
        assert.equal(result.requiresSave, null);
        assert.equal(result.finalDc, null);
    }
});

test('CALC-001 · invalid vital and spell values are rejected independently', () => {
    const result = calculateTrauma({ maxHp: 0, damage: -1, source: 'spellNoSave', spellLevel: 2.5, castingModifier: Infinity });
    assert.deepEqual(result.errors, { maxHp: true, damage: true, spellLevel: true, castingModifier: true });
    assert.equal(result.threshold, null);
    assert.equal(result.effectiveDamage, null);
    for (const value of ['40', NaN, 0.5]) {
        assert.deepEqual(calculateTrauma({ ...trauma, maxHp: value }).errors, { maxHp: true });
        assert.deepEqual(calculateTrauma({ ...trauma, damage: value }).errors, { damage: true });
    }
});

test('CALC-001 · missing contextual values leave a required save without a final CD', () => {
    const effect = calculateTrauma({ ...trauma, source: 'effect' });
    assert.equal(effect.requiresSave, true);
    assert.equal(effect.finalDc, null);
    assert.deepEqual(effect.errors, { effectDc: true });
    const below = calculateTrauma({ ...trauma, damage: 0, source: 'effect' });
    assert.equal(below.requiresSave, false);
    assert.deepEqual(below.errors, {});
    assert.deepEqual(calculateTrauma({ ...trauma, source: '__proto__' }).errors, { source: true });
});