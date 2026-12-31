import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { harness, inline, pgA, pgB, scope } from './r5201-player-fixture.mjs';

const labForm = 'https://docs.google.com/forms/d/e/SYNTHETIC_LAB_WP1_ONLY/viewform';
const marker = 'const BACKUP_FORM_URLS=Object.freeze({';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/r5201-r01-blackguard-v3.json', import.meta.url), 'utf8'));
const portrait = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=';
const { profile, personal: _identity, version: _version, ...state } = fixture.state;
const level = profile.classes.reduce((total, entry) => total + entry.level, 0);

function configured(values, { offline = false } = {}) {
    assert.equal(inline.split(marker).length, 2);
    let source = inline.replace(marker, marker + JSON.stringify(values).slice(1, -1) + ',');
    if (offline) {
        source = source.replace('restoreLocal();render();initOffline();', 'navigator.onLine=false;\nrestoreLocal();render();initOffline();');
    }
    return harness(undefined, source);
}

function seed(h) {
    return h.seed(pgA, level, state, { ...profile, player: 'Giocatrice sintetica È', portrait });
}

const withoutExportTime = ({ exportedAt, ...copy }) => copy;
const withoutRecoveryMetadata = ({ personal, ...persisted }) => persisted;

test('WP1 · il candidato disabilita Forms per default e mantiene export e import', async () => {
    const h = harness();
    seed(h);
    await h.act('settings');
    assert.equal(h.modal.title, 'Impostazioni');
    assert.match(h.modal.html, /<h3 id="backup-settings-title">Backup scheda<\/h3>/);
    assert.match(h.modal.html, /Modulo backup non disponibile per questo ambiente/);
    assert.match(h.modal.html, /data-act="export"/);
    assert.match(h.modal.html, /data-act="import"/);
    assert.doesNotMatch(h.modal.html, /backup-form-link|backup completato/i);
    assert.equal(h.downloads.length, 0);
});

test('WP1 · link di compilazione canonico, esplicito, esterno e senza identità del PG', async () => {
    const h = configured({ preview: labForm });
    seed(h);
    await h.act('settings');
    assert.match(h.modal.html, /<a class="backup-form-link" href="([^"]+)" target="_blank" rel="noopener noreferrer"/);
    assert.equal(h.modal.html.match(/<a class="backup-form-link" href="([^"]+)"/)[1], labForm);
    assert.match(h.modal.html, /La conferma dell’invio compare in Google Forms/);
    assert.doesNotMatch(h.modal.html, /backup completato|ultimo backup/i);
    assert.equal(h.downloads.length, 0);
});

test('WP1 · nessun fallback fra ambienti o accettazione di destinazioni non canoniche', async () => {
    const samples = [
        { definitive: labForm },
        { default: labForm },
        ...[
            '', labForm.replace('https:', 'http:'), labForm.replace('docs.google.com', 'docs.google.com.example.invalid'),
            labForm.replace('docs.google.com', 'docs.google.com:443'), labForm.replace('docs.google.com', 'user@docs.google.com'),
            labForm.replace('/viewform', '/edit'), 'https://forms.gle/SYNTHETIC_LAB_WP1_ONLY',
            labForm + '?entry.fake=value', labForm + '#fragment', labForm + '\n',
        ].map(preview => ({ preview })),
    ];
    for (const values of samples) {
        const h = configured(values);
        seed(h);
        await h.act('settings');
        assert.doesNotMatch(h.modal.html, /backup-form-link/);
        assert.match(h.modal.html, /Modulo backup non disponibile/);
        assert.match(h.modal.html, /data-act="export"/);
    }
});

test('WP1 · export da Impostazioni anche offline, byte locali e persistiti v3 preservati', async () => {
    const h = configured({ preview: labForm }, { offline: true });
    const expected = seed(h);
    const raw = h.storage.getItem(scope(pgA));
    await h.act('settings');
    assert.match(h.modal.html, /Se sei offline/);
    const exportAction = h.modal.html.match(/data-act="(export)"/)[1];
    await h.act(exportAction);
    assert.match(h.toast, /Download del JSON avviato/);
    assert.deepEqual(h.downloads[0].state, expected);
    assert.equal(h.downloads[0].characterId, pgA);
    assert.equal(h.downloads[0].schema, 3);
    assert.equal(h.storage.getItem(scope(pgA)), raw);

    const ordinary = harness(h.storage);
    ordinary.bind(pgA, level);
    await ordinary.act('export');
    assert.deepEqual(withoutExportTime(h.downloads[0]), withoutExportTime(ordinary.downloads[0]));

    const restored = harness();
    restored.bind(pgB, level);
    await restored.import(h.downloads[0]);
    assert.equal(restored.app.state.profile, null);
    restored.bind(pgA, level);
    await restored.import(h.downloads[0]);
    assert.deepEqual(withoutRecoveryMetadata(JSON.parse(restored.storage.getItem(scope(pgA)))), withoutRecoveryMetadata(expected));
    const saved = restored.storage.getItem(scope(pgA));
    const changed = structuredClone(h.downloads[0]);
    changed.state.profile.player = 'Valore sintetico diverso';
    await restored.import(changed);
    assert.equal(restored.storage.getItem(scope(pgA)), saved);
});

test('WP1 · il backup resta legato alla scheda attiva e al commit persistito', async () => {
    const h = harness();
    h.bind(pgA, level);
    await h.act('export');
    assert.equal(h.downloads.length, 0);

    const expected = seed(h);
    const raw = h.storage.getItem(scope(pgA));
    h.app.selectPersonal({ blocked: true });
    await h.act('export');
    assert.equal(h.downloads.length, 0);
    assert.equal(h.storage.getItem(scope(pgA)), raw);

    h.bind(pgA, level);
    h.storage.setItem(scope(pgA), JSON.stringify({ ...expected, stress: (expected.stress + 1) % 11 }));
    await assert.rejects(h.act('export'), /Riapri la scheda prima di esportare/);
    assert.equal(h.downloads.length, 0);

    h.seed(pgB, level);
    await h.act('export');
    assert.equal(h.downloads.length, 1);
    assert.equal(h.downloads[0].characterId, pgB);
    assert.equal(h.downloads[0].state.personal.scope, scope(pgB));
});

test('WP1 · import indipendente con UID, schema e limite file preesistenti', async () => {
    const source = harness();
    seed(source);
    await source.act('export');
    const copy = source.downloads[0];
    const dest = harness();
    const wrongIdentity = { uid: 'local-test-wp1-other', character: { id: pgA, name: copy.state.profile.name, level } };
    dest.app.selectPersonal(wrongIdentity);
    const wrongScope = dest.app.key;
    await dest.import(copy);
    assert.equal(dest.storage.getItem(wrongScope), null);
    assert.match(dest.toast, /Backup non valido o incompleto/);

    dest.bind(pgA, level);
    await dest.import({ ...copy, schema: 99 });
    assert.match(dest.toast, /Versione del backup non supportata/);
    await dest.import({ ...copy, padding: 'x'.repeat(8000001) });
    assert.match(dest.toast, /File troppo grande/);
    assert.equal(dest.storage.getItem(scope(pgA)), null);

    await dest.import(copy);
    assert.equal(JSON.parse(dest.storage.getItem(scope(pgA))).profile.player, copy.state.profile.player);
});
