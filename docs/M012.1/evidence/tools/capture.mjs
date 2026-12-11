
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, server, viewports, delay } from './cdp.mjs';
import { allowSet, master, player } from './payload.mjs';

const root = fileURLToPath(new URL('../../../..', import.meta.url));
const dir = fileURLToPath(new URL('..', import.meta.url));
const chromePath = process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const { app, origin } = await server(root, resolve(dir, 'prototype'), allowSet);
const chrome = await browser(chromePath);
const results = { browser: await chrome.version(), evidence: [], actions: [], unexpected: [] };
const screenshot = async (page, state, role, view, location) => {
  await page.call('Page.bringToFront');
  for (const [device, w, h] of viewports) {
    await page.size(w,h);
    await page.evaluate(location || 'window.scrollTo(0,0)');
    await delay(65);
    const metrics = await page.evaluate('({ width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth, scrollY:Math.round(scrollY),title:document.title })');
    assert.equal(metrics.width,w);
    assert.equal(metrics.height,h);
    const img = await page.call('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
    const path = 'screens/'+state+'/'+role+'-'+view+'-'+device+'.png';
    await mkdir(resolve(dir,path,'..'),{recursive:true});
    await writeFile(resolve(dir,path),Buffer.from(img.data,'base64'));
    results.evidence.push({path, ...metrics});
  }
};
const expr = value => JSON.stringify(value);
function tools(page, scope='document') {
  return {
    select: selector => page.evaluate(scope + '.querySelector('+expr(selector)+').click()'),
    nav: async id => {
      await page.ready('!!document.querySelector('+expr('button[data-open="'+id+'"]')+')','navigation '+id);
      await page.evaluate('document.querySelector('+expr('button[data-open="'+id+'"]')+').click()');
    },
    click: async (name, root='document') => {
      const match = 'Array.from('+root+'.querySelectorAll("button")).find(b => !b.disabled && b.getClientRects().length && b.textContent.trim() === '+expr(name)+')';
      await page.ready('!!('+match+')','button '+name);
      await page.evaluate('('+match+').click()');
    },
    field: async (name, value, root='document') => {
      const field = 'Array.from('+root+'.querySelectorAll("label")).find(l => l.textContent.trim() === '+expr(name)+')?.querySelector("input,select")';
      await page.ready('!!('+field+')','field '+name);
      await page.evaluate('(() => {const e=('+field+');if(e.type==="checkbox")e.checked='+expr(value)+
        ';else e.value='+expr(String(value))+';e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));})()');
    },
  };
}

try {
  const gm = await chrome.page(origin);
  const a = tools(gm);
  await gm.size(1440,900);
  await gm.goto(origin+'/'+master+'/index.html?preview=1',
    'document.querySelector("#preview-banner")?.getClientRects().length && !!document.querySelector("button[data-open=players]")');
  await a.nav('players');
  for (const [name, level, exp] of [['Neris Quarzol',3,3220],['Iria Falcite',2,1280],['Timo Feltro',2,1190],['Vela Selce',1,420],['Miro Vetro',1,270]]) {
    await a.field('Nome del PG',name);
    await a.field('Livello',level);
    await a.field('EXP iniziali',exp);
    await a.click('Aggiungi PG');
    await gm.ready('document.querySelector("#page").textContent.includes('+expr(name)+')','roster '+name);
  }
  await a.nav('accounts');
  for (const [index, account] of [1,2,3,4,5].map(index => [index,'local-test-'+index])) {
    await a.field('UID account',account);
    await a.click('Associa');
    await gm.ready('document.querySelector("#page").textContent.includes("Associazioni · '+index+'/5")','binding '+index);
  }

  await a.nav('calendar');
  await a.click('Imposta data iniziale');
  await gm.ready('!!document.querySelector(".calendar-actions")','calendar set');
  const more = 'Array.from(document.querySelectorAll("form.calendar-actions")).find(f => f.textContent.includes("Altri giorni"))';
  const date = 'Giorno 36 · Luce · 427 d.C. · Soglia';
  const jump = (427-400)*365 + 95 - (60+75+115+93);
  await gm.evaluate('(() => { const f='+more+'; f.querySelector("input").value='+jump+';f.requestSubmit();})()');
  await gm.ready('document.querySelector(".calendar-current")?.textContent.includes('+expr(date)+')','synthetic calendar');
  await screenshot(gm,'as-is','master','calendar');
  await screenshot(gm,'as-is','master','calendar-wheel','document.querySelector(".calendar-structure").scrollIntoView({block:"start"})');
  await a.nav('npc');
  await gm.ready('Array.from(document.querySelectorAll("h1")).some(h=>h.textContent==="Registro PNG")','registry');
  await screenshot(gm,'as-is','master','registry-gate');
  await gm.evaluate('('+ (async () => {
    const { mountNpcPanel } = await import('/alpha-050-rules-rc/js/npc-panel.mjs');
    const root = document.querySelector('#utility-page');
    root.replaceChildren();
    let snapshot = null;
    mountNpcPanel(root).connect({
      ready: () => true,
      read: async () => snapshot,
      update: async changes => { snapshot = Object.values(changes)[0]; },
      watch: (_path, changed) => { queueMicrotask(changed); return () => {}; },
    }, true);
  }).toString() + ')()');
  for (const [name, location, occupation] of [['Ada Cobalto','Officina del Vetro','Vetraia'],['Elio Frassino','Passerella Nord','Custode']]) {
    await a.click('Nuovo PNG');
    for (const [key,value] of [['name',name],['location',location],['occupation',occupation]]) {
      await gm.evaluate('(() => {const e=document.querySelector('+expr('.npc-panel [name="'+key+'"]')+');e.value='+expr(value)+';e.dispatchEvent(new Event("input",{bubbles:true}));})()');
    }
    await a.click('Salva');
    await gm.ready('document.querySelector(".npc-results")?.textContent.includes('+expr(name)+')','registry '+name);
  }
  await screenshot(gm,'as-is','master','registry');

  await a.nav('session');
  await a.field('Titolo della sessione','Officina del Vetro');
  await a.click('Apri lobby');
  const ppl=[];
  for (const index of [1,2,3,4,5]) {
    const p = await chrome.page(origin);
    await p.size(1440,900);
    await p.goto(origin+'/'+player+'/index.html?preview=1','document.querySelector("#campaign-preview")?.getClientRects().length');
    const t=tools(p);
    await t.field('Identità fittizia','local-test-'+index);
    await t.click('Apri anteprima');
    await t.click('PARTECIPA');
    ppl.push(p);
  }
  await a.click('Avvia sessione');
  await gm.ready('document.querySelector("#page").textContent.includes("Concludi sessione")','session active');
  await a.nav('home');
  await screenshot(gm,'as-is','master','home');
  const p = ppl[0];
  const b = tools(p);
  const portrait = (await readFile(resolve(dir,'prototype','ritratto.png'))).toString('base64');
  await p.ready('typeof personalCharacter !== "undefined" && !!personalCharacter && !personalCharacter.offline && !!KEY','bound sheet');
  await p.evaluate('S=blank();S.profile={...profileDefault(),player:"Campione",name:"Neris Quarzol",hp:18,attrs:[10,12,12,16,11,9],fort:2,ref:2,will:3,conc:5,classes:[{name:"Mago",level:3}],magic:{Mago:magicDefaults("Mago",3)},portrait:'+expr('data:image/png;base64,'+portrait)+'};S.stress=3;S.load=2;S.zones[0].w={dc:10,at:0,treated:true,days:1,mode:"rest",failedAt:null};S.preExisting={done:true,roll:null};save();render();');
  await p.ready('document.querySelector("#app .name")?.textContent==="Neris Quarzol"','personal sheet fixture');
  await screenshot(p,'as-is','player','home');
  await screenshot(p,'as-is','player','home-personal','document.querySelector(".timebar").scrollIntoView({block:"start"})');
  await b.select('button[data-act=settings]');
  await b.click('Modifica profilo');
  await p.ready('!!document.querySelector("#profileForm")','profile dialog');
  await screenshot(p,'as-is','player','sheet');
  await p.evaluate('closeModal();navigate("magic")');
  await screenshot(p,'as-is','player','mechanics');
  await p.evaluate('navigate("home")');
  await p.ready('document.querySelector("#campaign-calendar")?.textContent.includes('+expr(date)+')','received date');
  await screenshot(p,'as-is','player','campaign','document.querySelector("#campaign").scrollIntoView({block:"start"})');

  await a.nav('rituals');
  await a.click('Configura rituale');
  for (const [label, value] of [['Incantesimo','Risonanza del Vetro'],['Livello effettivo',2],['Livello dello slot',5],['Quota assistente 1',2]]) {
    await a.field(label,value);
  }
  for (const [label,name] of [['Celebrante','Neris Quarzol'],['Assistente 1','Iria Falcite']]) {
    await gm.evaluate('(() => {const l=[...document.querySelectorAll("#ritual-module label")].find(l=>l.firstElementChild?.textContent.trim()==='+expr(label)+'); const s=l.querySelector("select");s.value=[...s.options].find(o=>o.textContent==='+expr(name)+').value;s.dispatchEvent(new Event("change",{bubbles:true}));})()');
  }
  await a.click('Invia proposta');
  await gm.ready('!!document.querySelector("#ritual-module article")','ritual draft stored');
  await screenshot(gm,'as-is','master','rituals');
  await p.ready('!document.querySelector("#campaign-rituals")?.hidden','player ritual available');
  await p.evaluate('document.querySelector("#campaign-rituals").open=true');
  const ritualScroll = 'document.querySelector("#campaign-rituals").scrollIntoView({block:"start"})';
  await screenshot(p,'as-is','player','rituals',ritualScroll);
  for (const t of ppl.slice(0,2)) {
    await t.evaluate('document.querySelector("#campaign-rituals").open=true');
    await tools(t).click('Aderisci al rituale');
  }
  await p.ready('document.querySelector("#campaign-rituals")?.textContent.includes("Adesione confermata")','accepted notice');
  await screenshot(p,'as-is','player','rituals-confirmed',ritualScroll);

  await a.click('Attesta e risolvi');
  await a.field('Minuti di preparazione',12);
  for (const label of ['Partecipanti qualificati e presenti per tutta la preparazione','Incantesimo normalmente accessibile al celebrante',
    'Condizioni adeguate','Preparazione senza interruzioni']) await a.field(label,true);
  await a.click('Risolvi e comunica le quote');
  await p.ready('document.querySelector("#campaign-rituals")?.textContent.includes("In attesa di applicazione")','resolved notice');
  await screenshot(p,'as-is','player','rituals-resolved',ritualScroll);
  results.actions.push('Anteprima runtime: cinque associazioni artificiali, data Master ricevuta dal Player, scheda sintetica, proposta, adesioni, risoluzione e quota Player visualizzata.');
  for (const t of [gm,...ppl]) { results.unexpected.push(t.network); await t.close(); }

  const design = await chrome.page(origin);
  for (const [role, views] of [['master',['home','calendar','registry','rituals']],['player',['home','sheet','mechanics','campaign','rituals']]]) {
    for (const view of views) {
      await design.goto(origin+'/design/index.html?role='+role+'&view='+view,'!!document.querySelector("h1")');
      await screenshot(design,'to-be',role,view);
      if (role==='master' && view==='calendar') {
        await screenshot(design,'to-be','master','calendar-wheel','document.querySelector(".calendar .ref").scrollIntoView({block:"start"})');
      }
    }
  }
  assert(await design.evaluate('document.querySelector("h1").textContent.includes("Rituali")'));
  await design.evaluate('document.querySelector("[data-ritual=join]").click()');
  assert(await design.evaluate('document.body.textContent.includes("Adesione confermata")'));
  await design.evaluate('document.querySelector("[data-ritual=declare]").click()');
  assert(await design.evaluate('document.body.textContent.includes("Applicazione dichiarata al Master")'));
  await screenshot(design,'to-be','player','rituals-declared');
  await design.goto(origin+'/design/index.html?role=master&view=calendar','!!document.querySelector("#sample-date")');
  await design.size(1440,900);
  assert(await design.evaluate('document.querySelector(".time-ops").getBoundingClientRect().left < document.querySelector(".current").getBoundingClientRect().left'));
  await design.size(390,844);
  assert(await design.evaluate('document.querySelector(".time-ops").getBoundingClientRect().top > document.querySelector(".current").getBoundingClientRect().top'));
  await design.call('Page.bringToFront');
  await design.evaluate('document.querySelector("[data-day]").focus()');
  await design.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await design.call('Input.dispatchKeyEvent',{type:'char',text:'\r',unmodifiedText:'\r',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await design.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await design.ready('document.querySelector("#sample-date").textContent.includes("Giorno 37")','keyboard calendar advance');
  assert(await design.evaluate('document.activeElement.dataset.day==="1"'));
  const point=await design.evaluate('(() => {const e=document.querySelector(".time-ops summary"); e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  await design.call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await design.call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await design.ready('document.querySelector(".time-ops details").open','touch disclosure');
  await design.evaluate('document.querySelector("[data-demo]").click()');
  assert(await design.evaluate('document.querySelector("dialog").open'));
  await design.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await design.ready('!document.querySelector("dialog")','close dialog');
  assert(await design.evaluate('document.activeElement.dataset.demo==="Apri correzione"'));
  assert(results.evidence.filter(row=>row.path.includes('/to-be/')).every(row=>row.width>=row.scrollWidth));
  assert.equal(design.network.exceptions,0);
  assert.equal(design.network.blocked,0);
  assert.equal(design.network.missing.filter(path=>path!=='/favicon.ico').length,0);
  results.actions.push('Prototipi: ordine colonne desktop/mobile, apertura aiuto via touch, invocazione da tastiera, focus dopo aggiornamento e chiusura del dialog, adesione/dichiarazione simulate, assenza di overflow orizzontale globale e traffico esterno.');
  results.unexpected.push(design.network);
  await design.close();
} catch (error) {
  results.failure = error.message;
  throw error;
} finally {
  await mkdir(resolve(dir,'checks'),{recursive:true});
  await writeFile(resolve(dir,'checks','browser.json'),JSON.stringify(results,null,2)+'\n');
  await chrome.stop();
  app.closeAllConnections();
  app.close();
}
console.log('PASS | '+results.evidence.length+' screenshot in quattro viewport, '+results.browser);
