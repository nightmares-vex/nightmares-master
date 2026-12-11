
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, server } from './cdp.mjs';
import { allow, allowSet, inspect, master, player } from './payload.mjs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('../../../..', import.meta.url));
const dir = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(resolve(dir,'checks/payload-manifest.json'),'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
assert.deepEqual(manifest.files.map(entry=>entry.path), allow);
const scratch = await mkdtemp(join(tmpdir(), 'nightmares-m012-pwa-'));
const payload = join(scratch,'payload');
assert.deepEqual(inspect(root,payload),manifest);
for (const file of manifest.files) {
  const bytes = await readFile(resolve(payload,file.path));
  assert.equal(digest(bytes),file.sha256,file.path);
}
const {app,origin} = await server(payload,resolve(dir,'prototype'),allowSet);
const chrome = await browser(process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const summary = { browser:await chrome.version(), checks:[] };
try {
  for (const path of ['ci/run.py','docs/CI.md','index.html','alpha-020-b06d2-rc/index.html','alpha-050-rules-rc/README.md']) {
    assert.equal((await fetch(origin+'/'+path)).status,404);
  }
  summary.checks.push('HTTP: cinque URL di sviluppo esclusi restituiscono 404; byte serviti verificati contro il manifest.');
  const m = await chrome.page(origin), p = await chrome.page(origin);
  for (const [tab,path] of [[m,master],[p,player]]) {
    await tab.call('Network.setBypassServiceWorker',{bypass:false});
    await tab.goto(origin+'/'+path+'/index.html','document.readyState==="complete"');
    await tab.ready('Boolean(navigator.serviceWorker.controller)','controller '+path,10000);
    const scope = await tab.evaluate('navigator.serviceWorker.ready.then(r=>new URL(r.scope).pathname)');
    assert.equal(scope,'/'+path+'/');
  }
  const both = await p.evaluate('caches.keys()');
  assert.equal(both.length,2);
  assert(both.some(key=>key.startsWith('twotn-master-rules:')&&key.includes('/'+master+'/')));
  assert(both.some(key=>key.startsWith('twotn-player-rules:')&&key.includes('/'+player+'/')));
  summary.checks.push('Scope e cache: i due service worker controllano le pagine e i due prefissi coesistono.');
  await p.ready('typeof blank==="function" && !!KEY','local player state');
  await p.evaluate('S=blank();S.profile={...profileDefault(),player:"Campione",name:"Neris Quarzol"};save();render();');
  await Promise.all([m,p].map(tab=>tab.call('Network.emulateNetworkConditions',{
    offline:true,latency:0,downloadThroughput:0,uploadThroughput:0
  })));
  app.closeAllConnections();
  app.close();
  await m.goto(origin+'/'+master+'/index.html','!!document.querySelector("#login")');
  await p.goto(origin+'/'+player+'/index.html','document.querySelector("#app .name")?.textContent==="Neris Quarzol"');
  assert(await m.evaluate('document.querySelector("#login").getClientRects().length > 0'));
  assert(await p.evaluate('document.querySelector("h2") !== null'));
  const keys = await p.evaluate('caches.keys()');
  assert.equal(keys.length,2);
  summary.checks.push('Riapertura con server spento: Master torna al gate di accesso; Player rilegge la scheda artificiale dal medesimo profilo browser.');
  for (const tab of [m,p]) {
    assert.equal(tab.network.blocked,0);
    assert.equal(tab.network.exceptions,0);
    await tab.close();
  }
} catch (error) {
  summary.failure = error.message;
  throw error;
} finally {
  await writeFile(resolve(dir,'checks/pwa-smoke.json'),JSON.stringify(summary,null,2)+'\n');
  await chrome.stop();
  if (app.listening) app.close();
  await rm(scratch,{recursive:true,force:true});
}
console.log('PASS | '+summary.checks.length+' gruppi di verifica PWA');
