import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { compactBackup, recodeBackup } from './recode-v3.mjs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { harness, inline, pgA, pgB, scope } = await import(
    pathToFileURL(resolve('tests/r5201-player-fixture.mjs')).href
);
const guard = 'function handleAction(el){';
assert.equal(inline.split(guard).length, 2);
const source = inline.replace(guard, guard + "\n    if(el.dataset.act===\u0027edge-overhead\u0027)return recoveryMetadataBytes(el.dataset.personal);\n    if(el.dataset.act==='edge-write'){\n        writePersonal(JSON.parse(el.dataset.raw),{usesReserve:el.dataset.reserve});\n        return;\n    }\n    if(el.dataset.act==='edge-export'){\n        const original=downloadJSON;\n        try{\n            let captured;\n            downloadJSON=(text,name)=>{captured=text;original(text,name)};\n            exportBackup();\n            return captured;\n        }finally{downloadJSON=original}\n    }\n    if(el.dataset.act==='edge-import'){\n        const createElement=document.createElement;\n        document.createElement=tag=>{\n            const input=createElement(tag);\n            if(tag==='input')input.click=()=>{\n                const bytes=new TextEncoder().encode(el.dataset.text);\n                input.files=[{size:bytes.length,arrayBuffer:async()=>bytes.buffer}];\n                el.result=input.onchange();\n            };\n            return input;\n        };\n        try{importBackup()}finally{document.createElement=createElement}\n        return el.result;\n    }\n    if(el.dataset.act==='edge-complete'){\n        return commit(null,()=>{\n            S.pendingCast=null;\n            S.personal.receipts[0].phase='applied';\n        },{protectedStep:true});\n    }\n");
const localCap = 7800000;
const ordinaryCap = localCap - 65536;
const fileCap = 8000000;
const bytes = text => Buffer.byteLength(text, 'utf8');
const receiptId = '0'.repeat(32);

function fixture(h, target, pending, generation) {
    const state = h.seed(pgA, 1, {}, { name: 'PG sintetico È界' });
    state.personal.generation = generation;
    state.personal.receipts = Array.from({ length: 4096 }, (_, index) => ({
        id: index.toString(16).padStart(32, '0'), revision: 1, sessionId: 'sessione-lab',
        seat: 'assistant1', phase: pending && index === 0 ? 'cast-pending' : 'applied',
    }));
    if (pending) {
        state.profile.classes = [{ name: 'Mago', level: 1 }];
        state.profile.magic = { Mago: { enabled: true, li: 1, slot: 1, focus: 0, eco: 0, leaves: 0, anchor: false } };
        state.pendingCast = { key: 'Mago', slot: 1, cost: 1, full: 1, after: 1, excess: 1,
            ord: 0, over: 1, ordinary: 0, overBonus: 0, role: 'special', ritualKey: receiptId + ':1' };
    }
    state.history = Array.from({ length: 250 }, (_, t) => ({ t, msg: '' }));
    let remaining = target - bytes(JSON.stringify(state));
    for (const row of state.history) {
        const count = Math.min(10000, Math.floor(remaining / 3));
        row.msg = '界'.repeat(count);
        remaining -= count * 3;
        if (remaining <= 2 && count + remaining <= 10000) {
            row.msg += 'X'.repeat(remaining);
            remaining = 0;
            break;
        }
    }
    assert.equal(remaining, 0);
    return state;
}
async function writer(limit, pending, generation = 8) {
    const h = harness(undefined, source);
    const raw = fixture(h, limit, pending, generation);
    await h.act('edge-write', { raw: JSON.stringify(raw), reserve: pending });
    const text = h.storage.getItem(scope(pgA));
    assert.equal(bytes(text), limit);
    assert.equal(JSON.parse(text).personal.generation, generation + 1);
    return h;
}
async function receive(text, h = harness(undefined, source), pg = pgA) {
    if (h.app.key !== scope(pg)) h.bind(pg, 1);
    await h.act('edge-import', { text });
    const preview = h.modal?.title === 'Importa personaggio';
    if (preview) await h.act('confirmImport');
    return { h, preview, raw: h.storage.getItem(scope(pg)), message: h.toast };
}
async function exportFile(h) {
    const before = h.storage.getItem(scope(pgA));
    const text = await h.act('edge-export');
    assert.equal(text, JSON.stringify(JSON.parse(text)));
    assert.equal(JSON.stringify(JSON.parse(text).state), before);
    assert.equal(h.storage.getItem(scope(pgA)), before);
    assert.ok(bytes(text) <= fileCap);
    return text;
}


const small = harness(undefined, source);
small.seed(pgA, 1, {}, { name: 'PG "sintetico" È界' });
const oldExport = JSON.stringify(JSON.parse(await exportFile(small)), null, 2);
const fullFile = oldExport + ' '.repeat(fileCap - bytes(oldExport));
assert.ok((await receive(fullFile)).raw);
const tooLarge = await receive(fullFile + ' ');
assert.equal(tooLarge.preview, false);
assert.match(tooLarge.message, /File troppo grande/);
assert.equal((await receive(oldExport, undefined, pgB)).raw, null);
assert.equal((await receive(oldExport.replace('local-test-wp1', 'local-test-altro'))).raw, null);
console.log('PASS v3 indentato, guardie PG/UID e limite 8000000/8000001 B');

const max = Number.MAX_SAFE_INTEGER;
const meter = harness(undefined, source);
const maxOverhead = await meter.act('edge-overhead', {
    personal: { generation: max, restored: false, restoredFromGeneration: max - 1, sourceAbsenceConfirmed: false },
});
assert.equal(maxOverhead, 88);
assert.equal(await meter.act('edge-overhead', { personal: { generation: max, restored: false } }), 0);
console.log(JSON.stringify({ case: 'metadata-cap', maxBytes: maxOverhead, allowance: 128, result: 'PASS' }));

function assertRecovery(raw, original, generation, pending) {
    const { personal: initial, ...originalSheet } = original;
    const { personal, ...sheet } = JSON.parse(raw);
    assert.deepEqual(sheet, originalSheet);
    assert.deepEqual(personal.receipts, initial.receipts);
    assert.equal(personal.lineage, initial.lineage);
    assert.equal(personal.scope, initial.scope);
    assert.equal(personal.origin, initial.origin);
    assert.equal(personal.generation, generation);
    assert.equal(personal.restoredFromGeneration, generation - 1);
    assert.equal(personal.restored, pending);
    assert.ok(bytes(raw) <= localCap + 128);
}

let oldLarge;
for (const [label, cap, pending] of [
    ['ordinary', ordinaryCap, false], ['ritual-pending', localCap, true],
]) {
    const full = await writer(cap, pending);
    const original = JSON.parse(full.storage.getItem(scope(pgA)));
    const text = await exportFile(full);
    if (!pending) oldLarge = JSON.stringify(JSON.parse(text), null, 2);
    let successive = text;
    for (let generation = 10; generation <= 12; generation++) {
        const restored = await receive(successive);
        assert.ok(restored.raw, restored.message);
        assertRecovery(restored.raw, original, generation, pending);

        restored.h.bind(pgB, 1);
        restored.h.bind(pgA, 1);
        assert.equal(JSON.stringify(restored.h.app.state), restored.raw);
        const oversize = JSON.parse(restored.raw);
        oversize.history.at(-1).msg += 'X';
        await assert.rejects(restored.h.act('edge-write', { raw: JSON.stringify(oversize), reserve: pending }), /Spazio della scheda esaurito/);
        assert.equal(restored.h.storage.getItem(scope(pgA)), restored.raw);
        successive = await exportFile(restored.h);

        const duplicate = await receive(successive, restored.h);
        assert.equal(duplicate.raw, restored.raw);
        assert.match(duplicate.message, /già attiva/);
    }

    const occupied = harness(undefined, source);
    occupied.seed(pgA, 1);
    const occupiedRaw = occupied.storage.getItem(scope(pgA));
    const protectedResult = await receive(text, occupied);
    assert.equal(protectedResult.raw, occupiedRaw);
    assert.match(protectedResult.message, /non sostituisce/);
    const denied = harness(undefined, source);
    denied.storage.failNext = 'before';
    assert.equal((await receive(text, denied)).raw, null);
    assert.equal(full.storage.getItem(scope(pgA)), JSON.stringify(original));
    console.log(JSON.stringify({ case: label, localBytes: cap, exportBytes: bytes(text),
        restores: 3, generation: 12, rejectIntegrity: 'PASS', result: 'PASS' }));
}

const completed = await writer(localCap, true);
await completed.act('edge-complete');
const completedRaw = completed.storage.getItem(scope(pgA));
assert.ok(bytes(completedRaw) > ordinaryCap && bytes(completedRaw) <= localCap);
const completedFile = await exportFile(completed);
const completedState = JSON.parse(completedFile).state;
assert.equal(completedState.pendingCast, null);
assert.equal(completedState.personal.receipts[0].phase, 'applied');
let nextFile = completedFile;
for (let generation = 11; generation <= 13; generation++) {
    const restored = await receive(nextFile);
    assert.ok(restored.raw, restored.message);
    assertRecovery(restored.raw, completedState, generation, false);
    await assert.rejects(restored.h.act('edge-write', { raw: restored.raw, reserve: false }), /Spazio della scheda esaurito/);
    assert.equal(restored.h.storage.getItem(scope(pgA)), restored.raw);
    nextFile = await exportFile(restored.h);
}
console.log(JSON.stringify({ case: 'ritual-completed', localBytes: bytes(completedRaw),
    exportBytes: bytes(completedFile), restores: 3, ordinaryWrite: 'REJECTED_AS_EXPECTED', result: 'PASS' }));

const high = await writer(localCap, true, max - 5);
const highText = await exportFile(high);
const highRecovered = await receive(highText);
assert.ok(highRecovered.raw, highRecovered.message);
assertRecovery(highRecovered.raw, JSON.parse(highText).state, max - 3, true);
const highExtra = bytes(highRecovered.raw) - localCap;
assert.ok(highExtra > 0 && highExtra <= 128);
console.log(JSON.stringify({ case: 'generation-width', physicalExtraBytes: highExtra, result: 'PASS' }));

const exhausted = await writer(localCap, true, max - 1);
const exhaustedFile = await exportFile(exhausted);
assert.equal(JSON.parse(exhaustedFile).state.personal.generation, max);
const exhaustedResult = await receive(exhaustedFile);
assert.equal(exhaustedResult.raw, null);
assert.match(exhaustedResult.message, /Documento personale non valido/);
console.log(JSON.stringify({ case: 'generation-ceiling', result: 'EXISTING_SAFE_INTEGER_GUARD' }));

const originalBytes = Buffer.from(oldLarge);
assert.ok(originalBytes.length > fileCap);
const work = await mkdtemp(join(tmpdir(), 'wp1-recode-'));
const input = join(work, 'original.json');
const output = join(work, 'compact.json');
try {
    await writeFile(input, originalBytes, { flag: 'wx' });
    const details = await recodeBackup(input, output);
    assert.deepEqual(await readFile(input), originalBytes);
    await assert.rejects(recodeBackup(input, output), { code: 'EEXIST' });
    await assert.rejects(recodeBackup(input, input), /distinto/);
    const compact = await readFile(output, 'utf8');
    assert.equal(compact, JSON.stringify(JSON.parse(oldLarge)));
    assert.ok((await receive(compact)).raw);
    const tokens = '{"format":"twotn-player-companion", "schema":3, "state":{"version":3,"n":1.234567890123456789e8,"x":" È \\" / \\t "}}';
    assert.ok(compactBackup(Buffer.from(tokens)).toString().includes('1.234567890123456789e8'));
    assert.ok(compactBackup(Buffer.from(tokens)).toString().includes('" È \\" / \\t "'));
    const retainsWhitespace = '{"format":"twotn-player-companion","schema":3,"state":{"version":3,"text":"' + ' '.repeat(fileCap) + '"}}';
    assert.throws(() => compactBackup(Buffer.from(retainsWhitespace)), /supera/);
    console.log(JSON.stringify({ case: 'pc-compaction', originalBytes: details.original.bytes,
        compactBytes: details.compact.bytes, originalUntouched: true, result: 'PASS' }));
} finally {
    await unlink(input);
    await unlink(output).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(work);
}
