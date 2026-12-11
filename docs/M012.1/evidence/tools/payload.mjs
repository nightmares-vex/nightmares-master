
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

export const baseline = '657e3291bdd38806ce050561bf2e7b24761720c6';
export const tree = '9ab1959af6666c7b7a23e5db7a2be7adbac65c51';
export const master = 'alpha-050-rules-rc';
export const player = 'player-050-rules-rc';
const support = 'alpha-020-b06d2-rc/js/';
const appFiles = ['icon-192.png','icon-512.png','index.html','manifest.webmanifest','sw.js'];
const paths = (dir, text) => text.trim().split(/\s+/).map(file => dir + file);
export const allow = [
  '.nojekyll',
  ...[master, player].flatMap(dir => appFiles.map(file => dir + '/' + file)),
  ...paths(master+'/', 'BESTIARIO-LICENZA.md OPEN-GAME-LICENSE.md rules.css ux.css'),
  ...paths(master+'/js/',
    'app.js bestiary-data.mjs bestiary.mjs calendar-panel.js calendar-store.js calendar-wheel.js candidate-cloud.js candidate-preview.js combat-domain.mjs combat-panel.mjs combat-store.mjs dm-screen.mjs environment.js name-data.mjs name-generator.mjs npc-backup.mjs npc-domain.mjs npc-panel.mjs npc-store.mjs prices-panel.mjs private-session.mjs register-sw.js ritual-domain.mjs ritual-panel.mjs rules-search.mjs trauma-calculator.mjs travel-data.mjs travel-domain.mjs travel-panel.mjs utility-panel.mjs ux-elements.js world-domain.mjs world-panel.mjs world-store.mjs'),
  ...paths(player+'/',
    'calendar-panel.mjs calendar.mjs campaign.mjs combat-indicator.mjs deployment.mjs invite-dialog.mjs mail-dialog.mjs ritual-exchange.mjs ritual-notices.mjs'),
  ...paths(support,
    'backup.js bindings.js cloud-store.js environment.js firebase-config.js identity-reader.js inbox-reader.js messages.js preview-store.js session-domain.js session-reader.js shared-session.js transaction.js'),
].sort();
export const allowSet = new Set(allow);

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (root, ...args) => execFileSync('git', args, {cwd:root, maxBuffer:16*1024*1024});

function references(files, file, text) {
  function check(relative) {
    if (!relative || /^(https?:|data:|#|\$)/.test(relative)) return;
    const target = posix.normalize(posix.join(posix.dirname(file), relative));
    assert(files.has(target), file + ' → ' + target);
  }
  if (/\.(m?js|html)$/.test(file)) {
    for (const match of text.matchAll(/\b(?:from\s+|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g)) check(match[1]);
  }
  if (file.endsWith('/index.html')) {
    for (const match of text.matchAll(/<(?:link|script)\b[^>]*?\b(?:href|src)="([^"]+)"/g)) check(match[1]);
  }
  if (file.endsWith('/campaign.mjs')) {
    const prefix = /const masterModules = '([^']+)'/.exec(text)[1];
    for (const match of text.matchAll(/import\(masterModules \+ '([^']+)'\)/g)) check(prefix + match[1]);
  }
  if (file.endsWith('/manifest.webmanifest')) {
    const definition = JSON.parse(text);
    assert.equal(definition.id, './');
    assert.equal(definition.scope, './');
    assert.equal(definition.start_url, './index.html');
    check(definition.start_url);
    for (const icon of definition.icons) check(icon.src);
  }
  if (file.endsWith('/sw.js')) {
    const list = /(?:new Set\(\[|ASSETS=\[)([\s\S]+?)\]/.exec(text)[1];
    for (const match of list.matchAll(/'([^']+)'/g)) check(match[1]);
  }
}

export function inspect(root, output) {
  assert.equal(git(root, 'rev-parse', baseline+'^{tree}').toString().trim(), tree);
  assert.equal(allowSet.size, allow.length);
  const items = git(root, 'ls-tree', '-rz', baseline).toString().split('\0').filter(Boolean);
  const blobs = new Map(items.map(item => {
    const [meta, path] = item.split('\t');
    return [path, meta.split(' ')];
  }));
  const files = new Map();
  for (const file of allow) {
    assert.match(file, /^(?:\.nojekyll|[a-z0-9._/-]+)$/i);
    assert(file.split('/').every(part => part && !['.', '..'].includes(part)));
    assert.deepEqual(blobs.get(file)?.slice(0, 2), ['100644', 'blob'], file);
    files.set(file, git(root, 'cat-file', 'blob', blobs.get(file)[2]));
  }
  assert.equal(new Set(allow.map(path => path.toLowerCase())).size, allow.length);
  for (const [file, bytes] of files) {
    const location = join(output, file);
    mkdirSync(resolve(location, '..'), {recursive:true});
    writeFileSync(location, bytes, {flag:'wx'});
    assert(readFileSync(location).equals(bytes));
    if (/\.(m?js|html|webmanifest)$/.test(file)) references(files, file, bytes.toString('utf8'));
  }
  const actual = readdirSync(output, {recursive:true, withFileTypes:true})
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(output.length + 1).replaceAll('\\','/')).sort();
  assert.deepEqual(actual, allow);
  const negatives = [
    'ci', 'docs', '.github', 'index.html', 'alpha', 'player-200-b06d3-rc', 'alpha-020-b06d2-rc/index.html',
    'alpha-020-b06d2-rc/js/app.js', 'alpha-050-rules-rc/README.md', 'MISSION-011.2-REPORT.md',
  ];
  for (const path of negatives) assert(!existsSync(join(output, path)), path);
  const omitted = [...blobs.keys()].filter(file => !allowSet.has(file));
  assert(omitted.length > 200);
  for (const path of omitted) assert(!existsSync(join(output, path)));
  return { schema:1, baseline, tree, files:[...files].map(([path, bytes]) => ({
    path, bytes:bytes.length, sha256:sha(bytes)
  })), negativePaths:negatives, excludedBaselinePaths:omitted.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
  const scratch = mkdtempSync(join(tmpdir(), 'nightmares-m012-payload-'));
  try {
    const payload = JSON.stringify(inspect(root, join(scratch, 'first')), null, 2) + '\n';
    assert.equal(payload, JSON.stringify(inspect(root, join(scratch, 'second')), null, 2) + '\n');
    const evidence = fileURLToPath(new URL('../checks/payload-manifest.json', import.meta.url));
    mkdirSync(resolve(evidence, '..'), {recursive:true});
    writeFileSync(evidence, payload);
    console.log('PASS | ' + allow.length + ' file, dipendenze statiche e precache, esclusioni, due build equivalenti.');
    console.log('SHA256 manifest | ' + sha(payload));
  } finally { rmSync(scratch, {recursive:true,force:true}); }
}
