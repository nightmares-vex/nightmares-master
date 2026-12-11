
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allowSet } from '../../../M012.1/evidence/tools/payload.mjs';

const root=fileURLToPath(new URL('../../../..',import.meta.url));
const evidence=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(import.meta.url);
const { chromium }=require(process.env.NIGHTMARES_M0122_PLAYWRIGHT ||
  'C:/Users/Vex-Dev/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const chromePath=process.env.NIGHTMARES_M0122_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const master='/alpha-050-rules-rc/', player='/player-050-rules-rc/';
const widths=[['desktop',1440,900],['tablet-landscape',1280,800],['tablet-portrait',800,1280],['smartphone',390,844]];
const cssType={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png'};
const result={checks:[],screenshots:[],fonts:[],externalRequests:[],pageErrors:[]};
const server=createServer(async (req,res)=>{
  let path=new URL(req.url,'http://127.0.0.1').pathname.slice(1);
  if (path.endsWith('/')) path+='index.html';
  if (!allowSet.has(path)) { res.writeHead(404).end(); return; }
  try {
    const bytes=await readFile(resolve(root,path));
    res.writeHead(200,{'Content-Type':cssType[extname(path)]||'application/octet-stream','Cache-Control':'no-store'}).end(bytes);
  } catch { res.writeHead(404).end(); }
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:chromePath,headless:true,chromiumSandbox:true,args:[
  '--disable-background-networking','--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
]});
result.chrome=browser.version();
result.playwright=require(process.env.NIGHTMARES_M0122_PLAYWRIGHT ?
  join(process.env.NIGHTMARES_M0122_PLAYWRIGHT,'package.json') :
  'C:/Users/Vex-Dev/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json').version;
await mkdir(resolve(evidence,'logs'),{recursive:true});

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const addDialogAcceptance=page=>page.on('dialog',d=>void d.accept());
const waitText=async (page,selector,needle)=> {
  await page.waitForFunction(([selector,needle])=>Array.from(document.querySelectorAll(selector)).some(node=>node.textContent.includes(needle)),[selector,needle])
    .catch(error=>{throw Error(selector+' · '+needle+' · '+error.message);});
};
async function context(options={}) {
  const ctx=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block',...options});
  ctx.setDefaultTimeout(7500);
  await ctx.route('**/*',route=>{
    if (route.request().url().startsWith(origin+'/')) return route.continue();
    result.externalRequests.push(new URL(route.request().url()).hostname);
    return route.abort();
  });
  ctx.on('page',page=>page.on('pageerror',error=>result.pageErrors.push(error.message.slice(0,200))));
  return ctx;
}
async function check(name,work) {
  if (process.env.NIGHTMARES_M0122_CHECK && !name.includes(process.env.NIGHTMARES_M0122_CHECK)) return;
  try {
    await work();
    result.checks.push({name,status:'PASS'});
    console.log('PASS | '+name);
  } catch (error) {
    const reason=error.message.replace(/\u001b\[[0-9;]*m/g,'').split('\n').slice(0,18).join('\n');
    result.checks.push({name,status:'FAIL',reason});
    console.log('FAIL | '+name+' | '+reason);
  }
  await writeFile(resolve(evidence,'logs/browser.json'),JSON.stringify(result,null,2)+'\n');
}
async function menu(page,touch=false) {
  const viewport=page.viewportSize();
  if(viewport&&viewport.width>=1000)return;
  const toggle=page.locator('#master-menu');
  await toggle.waitFor({state:'visible'});
  if (await toggle.getAttribute('aria-expanded')==='false') {
    await page.bringToFront();
    await (touch?toggle.tap():toggle.click());
  }
}
async function navigate(page,id,touch=false) {
  await menu(page,touch);
  const control=page.locator('#master-navigation [data-open="'+id+'"]').first();
  await (touch?control.tap():control.click());
  await page.waitForFunction(id=>document.querySelector('#master-navigation [aria-current=page]')?.dataset.open===id,id);
}
async function shot(page,name,which=widths,options={}) {
  const {before, scroll}=options;
  for (const [view,w,h] of which) {
    await page.setViewportSize({width:w,height:h});
    if (before) await before(page);
    if (scroll) await page.locator(scroll).evaluate(node=>node.scrollIntoView({block:'start'}));
    else await page.evaluate('window.scrollTo(0,0)');
    await page.evaluate('document.fonts.ready.then(() => null)');
    const geometry=await page.evaluate('({width:innerWidth,height:innerHeight,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})');
    assert.equal(geometry.width,w);
    assert.equal(geometry.height,h);
    assert(geometry.scroll<=geometry.client+1, name+' '+view+' overflow '+JSON.stringify(geometry));
    const file='screens/'+name+'-'+view+'.png';
    await mkdir(resolve(evidence,file,'..'),{recursive:true});
    await page.screenshot({path:resolve(evidence,file),animations:'disabled'});
    result.screenshots.push({file,...geometry});
  }
}
async function fonts(page,selectors) {
  const session=await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const {root}=await session.send('DOM.getDocument');
    for (const selector of selectors) {
      const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector});
      if(!nodeId)continue;
      const {fonts}=await session.send('CSS.getPlatformFontsForNode',{nodeId});
      const declared=await page.locator(selector).first().evaluate(node=>({font:getComputedStyle(node).fontFamily,size:getComputedStyle(node).fontSize}));
      result.fonts.push({selector,declared,fonts});
    }
  } finally { await session.detach(); }
}
async function preview(ctx,app) {
  const page=await ctx.newPage();
  addDialogAcceptance(page);
  await page.goto(origin+app+'?preview=1');
  return page;
}

await check('Shell, inventario delle 22 destinazioni, mobile, focus e accesso pubblico',async()=>{
  const ctx=await context({hasTouch:true});
  try {
    const guest=await ctx.newPage();
    await guest.goto(origin+master);
    assert(await guest.locator('#login').isVisible());
    assert(!(await guest.locator('#master-navigation').isVisible()));
    assert.equal(await guest.locator('#page').textContent(),'');
    await shot(guest,'accesso-negato',[widths[3]]);
    const m=await preview(ctx,master);
    await m.locator('#party-empty').waitFor();
    await shot(m,'plancia-vuota',[widths[0],widths[3]]);
    const top=await m.locator('#master-navigation [data-open]').evaluateAll(nodes=>nodes.map(node=>node.dataset.open));
    assert.deepEqual(top.sort(),['home','session','players','messages','calendar','places','pressure','combat','travel','rituals','npc','accounts','archive','dm','bestiary','spells','prices','utility','dragons','treasure'].sort());
    await m.locator('#search').fill('generatore di nomi');
    assert.equal(await m.locator('#search-results [data-open="names"]').count(),1);
    await m.locator('#search').fill('calcolatore trauma');
    assert.equal(await m.locator('#search-results [data-open="trauma"]').count(),1);
    await m.locator('#search').press('Escape');
    await navigate(m,'calendar');
    assert.equal(await m.evaluate('document.activeElement.id'),'page');
    await shot(m,'navigazione',widths,{before:async page=>{
      await menu(page);
    }});
    await m.locator('#master-navigation [data-open=calendar]').focus();
    await m.keyboard.press('Escape');
    assert.equal(await m.locator('#master-menu').getAttribute('aria-expanded'),'false');
    assert.equal(await m.evaluate('document.activeElement.id'),'master-menu');
    const toggle=await m.locator('#master-menu').boundingBox();
    assert(toggle.width>=44&&toggle.height>=44);
    await navigate(m,'utility',true);
    await m.locator('#utility-page [data-open=npc]').tap();
    await waitText(m,'#utility-page','Accesso P0 al Registro PNG non disponibile');
    assert.equal(await m.locator('#utility-page input').count(),0);
    await fonts(m,['.brand strong','#utility-page h1','#utility-page .utility-status']);
  } finally { await ctx.close(); }
});

async function setUpCampaign(ctx) {
  const gm=await preview(ctx,master);
  await gm.locator('#party-empty').waitFor();
  await navigate(gm,'session');
  assert(await button(gm,'Apri lobby').isDisabled());
  await navigate(gm,'players');
  const people=['Neris Quarzol','Iria Falcite','Timo Feltro','Vela Selce','Miro Vetro'];
  for(const [index,name] of people.entries()){
    await gm.getByLabel('Nome del PG',{exact:true}).fill(name);
    await gm.getByLabel('Livello',{exact:true}).fill(index===0?'3':'1');
    await gm.getByLabel('EXP iniziali',{exact:true}).fill(index===0?'3327':'19');
    await button(gm,'Aggiungi PG').click();
    await waitText(gm,'#page',name);
  }
  await navigate(gm,'accounts');
  for(const index of [1,2,3,4,5]){
    await gm.getByLabel('UID account',{exact:true}).first().fill('local-test-'+index);
    await button(gm,'Associa').first().click();
    await waitText(gm,'#page','Associazioni · '+index+'/5');
  }
  await navigate(gm,'session');
  await gm.getByLabel('Titolo della sessione',{exact:true}).fill('Ponte di Vetro · Prova 34');
  await button(gm,'Apri lobby').click();
  const players=[];
  for(const index of [1,2,3,4,5]){
    const p=await preview(ctx,player);
    await p.getByLabel('Identità fittizia').fill('local-test-'+index);
    await button(p,'Apri anteprima').click();
    await button(p,'PARTECIPA').click();
    players.push(p);
    if(index===4)assert(await button(gm,'Avvia sessione').isDisabled());
  }
  await button(gm,'Avvia sessione').click();
  await button(gm,'Concludi sessione').waitFor();
  return {gm,players,people};
}

await check('Sessione, quorum, roster ed EXP; calendario Master/Player e ricorrenze',async()=>{
  const ctx=await context();
  try{
    const {gm,players,people}=await setUpCampaign(ctx);
    const lead=players[0];
    await navigate(gm,'calendar');
    await button(gm,'Imposta data iniziale').click();
    await waitText(gm,'.calendar-current','Giorno 94');
    const birth=gm.locator('.calendar-management details').filter({hasText:people[0]});
    await birth.locator('summary').click();
    await birth.getByLabel('Anno d.C.').fill('398');
    await birth.getByLabel('Periodo').selectOption({label:'Veglia'});
    await birth.getByLabel('Giorno').fill('96');
    await button(birth,'Salva nascita').click();
    await waitText(gm,'.calendar-reference','Neris Quarzol · Giorno 96');
    await navigate(gm,'home');
    const row=gm.locator('#party-rows tr').filter({hasText:people[0]});
    const cells=await row.locator('th,td').allTextContents();
    cells[2]=cells[2].replace(/[.\s]/g,'');
    assert.deepEqual(cells,[people[0],'3','3327','Presente']);
    await waitText(gm,'#home-birthdays','Neris Quarzol · Giorno 96');
    await waitText(lead,'#campaign-calendar','Giorno 94');
    await shot(gm,'plancia');
    await gm.setViewportSize({width:1440,height:900});
    await fonts(gm,['#page h1','.home-session h2','.home-clock','.home-card .party-table td']);
    await gm.locator('.home-session').screenshot({path:resolve(evidence,'screens/palatino-compact.png'),animations:'disabled'});
    await gm.setViewportSize({width:1440,height:900});
    await navigate(gm,'calendar');
    await shot(gm,'calendario');
    await shot(gm,'ruota',widths,{scroll:'.calendar-structure'});
    await gm.setViewportSize({width:1440,height:900});
    assert((await gm.locator('.calendar-reference').boundingBox()).x>(await gm.locator('.calendar-management').boundingBox()).x);
    const reference=await gm.locator('.calendar-structure').boundingBox();
    await gm.locator('.calendar-management details').last().locator('summary').click();
    assert.equal((await gm.locator('.calendar-structure').boundingBox()).y,reference.y);
    await gm.setViewportSize({width:390,height:844});
    assert((await gm.locator('.calendar-reference').boundingBox()).y>(await gm.locator('.calendar-management').boundingBox()).y);
    await gm.setViewportSize({width:1440,height:900});
    await button(gm,'+1 giorno').focus();
    await gm.keyboard.press('Enter');
    await waitText(lead,'#campaign-calendar','Giorno 95');
    await waitText(gm,'.calendar-current','Giorno 95');
    assert.equal(await gm.evaluate('document.activeElement.dataset.calendarAction'),'1');
    const custom=gm.getByLabel('Altri giorni',{exact:true});
    await custom.fill('2');
    await button(gm,'Avanza').click();
    await waitText(lead,'#campaign-calendar','Giorno 97');
    await waitText(gm,'.calendar-reference','Ultimo avanzamento');
    const change=gm.locator('[data-calendar-correction]');
    await change.locator('summary').click();
    await change.getByLabel('Giorno',{exact:true}).fill('98');
    await button(change,'Correggi data').click();
    await waitText(lead,'#campaign-calendar','Giorno 98');
    await waitText(gm,'.calendar-current','Giorno 98');
    await ctx.setOffline(true);
    await waitText(gm,'.calendar-reference','Ultima data ricevuta');
    assert(await button(gm,'+1 giorno').isDisabled());
    await ctx.setOffline(false);
    await button(gm,'+1 giorno').waitFor();
    await navigate(gm,'session');
    await button(gm,'Concludi sessione').click();
    await gm.getByLabel('EXP complessivi',{exact:true}).fill('15');
    await button(gm,'Conferma e archivia').click();
    await waitText(gm,'#page','Nessuna sessione attiva');
    await navigate(gm,'home');
    await waitText(gm,'.home-session','Ultima sessione terminata');
  }finally{await ctx.close();}
});

await check('Concorrenza calendariale: due scritture sulla stessa revisione producono un conflitto',async()=>{
  const ctx=await context();
  try{
    const a=await preview(ctx,master), b=await preview(ctx,master), gate=await preview(ctx,master);
    await a.locator('#party-empty').waitFor();
    await b.locator('#party-empty').waitFor();
    await navigate(a,'calendar');
    await button(a,'Imposta data iniziale').click();
    await navigate(b,'calendar');
    await waitText(a,'.calendar-current','Giorno 94');
    await waitText(b,'.calendar-current','Giorno 94');
    await gate.evaluate(async () => {
      const {PREVIEW_KEY}=await import('/player-050-rules-rc/calendar.mjs');
      await new Promise(resolve=>{
        void navigator.locks.request(PREVIEW_KEY,()=>new Promise(release=>{window.releaseCalendarTest=release;resolve();}));
      });
    });
    await Promise.all([button(a,'+1 giorno').click(),button(b,'+1 giorno').click()]);
    await waitText(a,'.calendar-management [role=status]','Operazione in corso');
    await waitText(b,'.calendar-management [role=status]','Operazione in corso');
    await gate.evaluate('window.releaseCalendarTest()');
    await waitText(a,'.calendar-current','Giorno 95');
    await waitText(b,'.calendar-current','Giorno 95');
        await Promise.race([a,b].map(page=>waitText(page,'.calendar-management [role=status]','modificato da un’altra scheda')));
    const messages=await Promise.all([a,b].map(page=>page.locator('.calendar-management [role=status]').innerText()));
    assert(messages.some(value=>value.includes('modificato da un’altra scheda')));
  }finally{ await ctx.close(); }
});

const fixtureJs=async path=>{
  const data=await readFile(resolve(root,path),'utf8');
  const match=/^ADAPTER = ('''|""")\r?\n([\s\S]+?)^\1/m.exec(data);
  assert(match,path);
  return match[2];
};
const fixtureRoutes=async (ctx,script)=>{
  await ctx.route(origin+master+'js/environment.js',route=>route.fulfill({contentType:'text/javascript',
    body:"export const resolveEnvironment=()=> 'campaign';"}));
  await ctx.route(origin+master+'js/candidate-cloud.js',route=>route.fulfill({contentType:'text/javascript',body:script}));
};

await check('Pressione Locale, Cerchi, compendio e revoca P0 con fixture locale esistente',async()=>{
  const ctx=await context();
  try{
    await fixtureRoutes(ctx,await fixtureJs('ci/rules/test_browser.py'));
    const gm=await ctx.newPage();
    await gm.goto(origin+master);
    await waitText(gm,'[data-field=location]','Località Alfa');
    await waitText(gm,'[data-field=pressure]','8 / 100');
    await waitText(gm,'[data-field=circles]','3');
    await navigate(gm,'pressure');
    await waitText(gm,'.world-pressure-value','8 / 100');
    assert.deepEqual(await gm.locator('.world-circle').evaluateAll(nodes=>nodes.map(node=>node.dataset.state)),
      ['active','saturated','active','failed']);
    await shot(gm,'pressione', widths,{scroll:'.world-pressure-value'});
    await shot(gm,'cerchi',widths,{scroll:'.world-circle-section'});
    await menu(gm);
    await button(gm.locator('#quick-nav'),'DM Screen').click();
    await waitText(gm,'#dm-dialog','Risposta sintetica');
    await gm.evaluate('window.dispatchEvent(new Event("test-revoke"))');
    assert(!(await gm.locator('#dm-dialog').isVisible()));
    assert.equal(await gm.getByText('Risposta sintetica',{exact:true}).count(),0);
    await navigate(gm,'pressure');
    await waitText(gm,'#world-pressure','Contenuti Master non disponibili');
    await shot(gm,'accesso-p0-revocato',[widths[0]]);
  }finally{await ctx.close();}
});

await check('Registro PNG reale in laboratorio: elenco/dettaglio, ricerca, bozza, backup, riduzione viewport e revoca',async()=>{
  const ctx=await context();
  let document=null,writes=0;
  try{
    await ctx.exposeBinding('npcTestIo',(_origin,operation,path,changes)=>{
      if(path!=='masterContent/v1/npcs')return null;
      if(operation==='read')return structuredClone(document);
      assert.equal(operation,'write');
      assert.deepEqual(Object.keys(changes),[path]);
      assert.equal(changes[path].revision,(document?.revision??0)+1);
      document=structuredClone(changes[path]);writes++;
      return changes;
    });
    await fixtureRoutes(ctx,await fixtureJs('ci/rules/test_npc_ui.py'));
    const gm=await ctx.newPage();
    await gm.goto(origin+master);
    await button(gm,'Accedi').waitFor();
    await gm.waitForFunction(()=>!document.querySelector('#login-button').disabled);
    await gm.evaluate('window.dispatchEvent(new Event("npc-fixture-login"));window.dispatchEvent(new Event("npc-fixture-grant"));');
    await navigate(gm,'npc');
    const panel=gm.locator('.npc-panel');
    for(const name of ['Ada Cobalto','Elio Frassino']){
      await button(panel,'Nuovo PNG').click();
      await panel.locator('#npc-name').fill(name);
      await button(panel,'Salva').click();
      await button(panel.locator('.npc-results'),name).waitFor();
    }
    await panel.getByLabel('Cerca nel Registro PNG',{exact:true}).fill('Cobalto');
    assert.equal(await panel.locator('.npc-results button').count(),1);
    await panel.getByLabel('Cerca nel Registro PNG',{exact:true}).clear();
    await button(panel,'Ada Cobalto').click();
    await panel.locator('#npc-name').fill('Bozza artificiale');
    await button(panel,'Elio Frassino').click();
    await waitText(gm,'.npc-confirm','Scartare le modifiche');
    await button(panel,'Torna alla scheda').click();
    assert.equal(await panel.locator('#npc-name').inputValue(),'Bozza artificiale');
    await button(panel,'Elio Frassino').click();
    await button(panel,'Scarta e continua').click();
    assert.equal(await panel.locator('#npc-name').inputValue(),'Elio Frassino');
    assert.equal(writes,2);
    await shot(gm,'registro-png');
    await gm.setViewportSize({width:1280,height:800});
    assert(await panel.locator('.npc-list-panel').isVisible());
    assert((await panel.locator('.npc-editor-panel').boundingBox()).x>(await panel.locator('.npc-list-panel').boundingBox()).x);
    await button(panel,'Annulla').click();
    assert(await panel.locator('.npc-backup summary').isVisible());
    await gm.evaluate('window.dispatchEvent(new Event("npc-fixture-revoke"))');
    await waitText(gm,'.npc-panel','Accesso P0 al Registro PNG non disponibile');
    assert.equal(await panel.locator('input').count(),0);
    assert.equal(writes,2);
  }finally{await ctx.close();}
});

await check('Rituali, help da mouse/tastiera/touch e Scenario B tra Master e Player',async()=>{
  const ctx=await context({hasTouch:true});
  try {
    const {gm,players,people}=await setUpCampaign(ctx);
    const [lead,assistant,other]=players;
    await lead.waitForFunction(()=>typeof blank==='function' && Boolean(personalCharacter));
    await lead.evaluate('S=blank();S.profile={...profileDefault(),player:"Campione",name:"Neris Quarzol",classes:[{name:"Mago",level:3}],magic:{Mago:magicDefaults("Mago",3,[10,10,10,16,10,10])}};save();render();');
    const before=await lead.evaluate('JSON.stringify(S)');
    await navigate(gm,'messages');
    await gm.getByLabel('Destinatario',{exact:true}).selectOption({label:people[0]});
    await gm.getByLabel('Testo messaggio',{exact:true}).fill('Comunicazione artificiale R2-34.');
    await button(gm,'Invia').click();
    await waitText(lead,'body','Comunicazione artificiale R2-34.');
    assert(!(await other.locator('body').innerText()).includes('Comunicazione artificiale R2-34.'));
    await button(lead,'LEGGI').click();
    await button(lead,'Chiudi comunicazione').click();
    await navigate(gm,'rituals');
    const panel=gm.locator('#ritual-module');
    const overview=button(panel,'Guida ai rituali');
    await overview.click();
    const modal=gm.getByRole('dialog',{name:'Guida ai rituali'});
    assert(await modal.isVisible());
    await gm.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
    assert(await overview.evaluate(e=>document.activeElement===e));
    await overview.press('Enter');
    await button(modal,'Chiudi aiuto').click();
    await modal.waitFor({state:'hidden'});
    await gm.setViewportSize({width:390,height:844});
    await overview.tap();
    assert(await modal.isVisible());
    await button(modal,'Chiudi aiuto').tap();
    await gm.setViewportSize({width:1440,height:900});
    await button(panel,'Configura rituale').click();
    await panel.getByLabel('Incantesimo',{exact:true}).fill('Eco sintetico R2-34');
    await panel.getByLabel('Livello effettivo',{exact:true}).fill('2');
    await panel.getByLabel('Livello dello slot',{exact:true}).fill('4');
    await panel.getByLabel('Celebrante',{exact:true}).selectOption({label:people[0]});
    await panel.getByLabel('Assistente 1',{exact:true}).selectOption({label:people[1]});
    await panel.getByLabel('Quota assistente 1',{exact:true}).fill('1');
    await button(panel,'Invia proposta').click();
    const card=panel.locator('article').filter({hasText:'Eco sintetico R2-34'});
    await card.waitFor();
    assert(await button(card,'Attesta e risolvi').isDisabled());
    await shot(gm,'rituali');
    await shot(gm,'aiuto-rituali',widths,{before:async ()=>{
      if(!(await modal.isVisible()))await overview.click();
    }});
    await button(modal,'Chiudi aiuto').click();
    await gm.setViewportSize({width:1440,height:900});
    for(const p of [lead,assistant]){
      const rituals=p.locator('#campaign-rituals');
      await rituals.waitFor();
      if(!(await rituals.evaluate(node=>node.open)))await rituals.locator('summary').click();
      await button(rituals,'Aderisci al rituale').click();
    }
    assert(!(await other.locator('#campaign-rituals').isVisible()));
    await button(card,'Attesta e risolvi').click();
    await panel.getByLabel('Minuti di preparazione').fill('12');
    await panel.getByLabel('Partecipanti qualificati e presenti per tutta la preparazione').check();
    await panel.getByLabel('Incantesimo normalmente accessibile al celebrante').check();
    await button(panel,'Risolvi e comunica le quote').click();
    await waitText(lead,'#campaign-rituals','In attesa di applicazione');
    assert.equal(await lead.evaluate('JSON.stringify(S)'),before);
    await button(lead.locator('#campaign-rituals'),'Dichiaro di aver applicato la quota').click();
    await waitText(gm,'#ritual-module article','Applicazione dichiarata');
    assert.equal(await lead.evaluate('JSON.stringify(S)'),before);
    await ctx.setOffline(true);
    await gm.waitForFunction(()=>!navigator.onLine);
    await waitText(gm,'#ritual-module','accesso Master attivo');
    assert(!(await card.isVisible()));
    await ctx.setOffline(false);
    await card.waitFor();
    await shot(gm,'rituale-risolto',[widths[0]]);
  }finally{await ctx.close();}
});

await check('PWA Master/Player: scope distinti, cache isolate, offline e riapertura scheda locale',async()=>{
  const ctx=await context({serviceWorkers:'allow'});
  try{
    const gm=await ctx.newPage(), p=await ctx.newPage();
    await gm.goto(origin+master);
    await gm.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    await p.goto(origin+player);
    await p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    const caches=await p.evaluate('caches.keys()');
    assert(caches.some(key=>key.startsWith('twotn-master-rules:')&&key.endsWith('p0-2-080-ritual-2-m012-2')));
    assert(caches.some(key=>key.startsWith('twotn-player-rules:')));
    assert.equal(await gm.evaluate('navigator.serviceWorker.ready.then(r=>new URL(r.scope).pathname)'),master);
    assert.equal(await p.evaluate('navigator.serviceWorker.ready.then(r=>new URL(r.scope).pathname)'),player);
    await p.evaluate('S=blank();S.profile={...profileDefault(),player:"Campione",name:"Scheda sintetica R2"};save();render();');
    await ctx.setOffline(true);
    await gm.reload();
    await p.reload();
    assert(await gm.locator('#login').isVisible());
    assert(!(await gm.locator('#master-navigation').isVisible()));
    await waitText(p,'#app .name','Scheda sintetica R2');
    assert.deepEqual((await p.evaluate('caches.keys()')).sort(),caches.sort());
    await shot(gm,'shell-offline',[widths[0]]);
  }finally{await ctx.close();}
});

try {
  assert.equal(result.externalRequests.length,0);
  assert.equal(result.pageErrors.length,0);
  if (!process.env.NIGHTMARES_M0122_CHECK) {
    assert(result.fonts.some(node=>node.fonts.some(font=>/Palatino/i.test(font.familyName))));
    assert(result.fonts.some(node=>node.fonts.some(font=>!/Palatino/i.test(font.familyName))));
  }
} catch(error) {
  result.checks.push({name:'Perimetro rete, errori browser e font risolti',status:'FAIL',reason:error.message});
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
result.total=Object.fromEntries(['PASS','FAIL'].map(status=>[status,result.checks.filter(row=>row.status===status).length]));
await writeFile(resolve(evidence,'logs/browser.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result.total));
if(result.total.FAIL)process.exitCode=1;
