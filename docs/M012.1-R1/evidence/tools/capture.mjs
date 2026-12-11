
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { browser, delay, viewports } from '../../../M012.1/evidence/tools/cdp.mjs';
import { allowSet } from '../../../M012.1/evidence/tools/payload.mjs';

const root = fileURLToPath(new URL('../../../..', import.meta.url));
const dir = fileURLToPath(new URL('..', import.meta.url));
const reference = resolve(process.env.NIGHTMARES_R1_REFERENCE || join(tmpdir(), 'nightmares-m012-1-r1-reference-f4f96a7'));
const executable = process.env.NIGHTMARES_R1_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const mode = process.argv[2] || 'design';
const historyFiles = new Set(['index.html','manifest.webmanifest','sw.js','icon-192.png','icon-512.png']);
const designFiles = new Set(['index.html','visual.css','visual.js','congrega.png','ritratto.png','anatomia.png']);
const mime = { '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8',
  '.css':'text/css; charset=utf-8','.png':'image/png','.webmanifest':'application/manifest+json' };

async function serve(files, location) {
  const handler = createServer(async (req,res) => {
    const name = new URL(req.url,'http://127.0.0.1').pathname.slice(1);
    if (!files.has(name)) { res.writeHead(404).end(); return; }
    try {
      const bytes=await readFile(resolve(location,name));
      res.writeHead(200,{'Content-Type':mime[extname(name)],'Cache-Control':'no-store'}).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  handler.listen(0,'127.0.0.1');
  await once(handler,'listening');
  return { origin:'http://127.0.0.1:'+handler.address().port, stop:() => {handler.closeAllConnections();handler.close();} };
}

const report={mode, screenshots:[], checks:[], network:[]};
async function capture(page, name, widths=viewports, locate) {
  await page.call('Page.bringToFront');
  for (const [device,w,h] of widths) {
    await page.size(w,h);
    await page.evaluate(locate || 'window.scrollTo(0,0)');
    await page.evaluate('document.fonts.ready.then(() => true)');
    await delay(50);
    const dimensions=await page.evaluate('({width:innerWidth,height:innerHeight,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth})');
    assert.equal(dimensions.width,w,pathName());
    assert.equal(dimensions.height,h,pathName());
    if (mode==='design') assert(dimensions.scrollWidth<=dimensions.clientWidth,pathName()+' scorre orizzontalmente');
    const capture=await page.call('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
    const path=pathName();
    await mkdir(resolve(dir,path,'..'),{recursive:true});
    await writeFile(resolve(dir,path),Buffer.from(capture.data,'base64'));
    report.screenshots.push({path, ...dimensions});
    function pathName() { return 'screens/'+name+'-'+device+'.png'; }
  }
}

async function fixture(page, role) {
  const bytes=await readFile(resolve(root,'docs/M012.1/evidence/prototype/ritratto.png'));
  const detail=JSON.stringify({name:'Neris Quarzol',portrait:'data:image/png;base64,'+bytes.toString('base64')});
  await page.evaluate('(() => {const detail='+detail+';S=blank();S.profile={...profileDefault(),player:"Campione",name:detail.name,hp:18,attrs:[10,12,12,16,11,9],fort:2,ref:2,will:3,conc:5,classes:[{name:"Mago",level:3}],magic:{Mago:magicDefaults("Mago",3,[10,12,12,16,11,9])},portrait:detail.portrait};S.stress=3;S.load=2;S.zones[0].w={dc:10,at:0,treated:true,days:1,mode:"rest",failedAt:null};S.preExisting={done:true,roll:null};save();render();})()');
  await page.ready('document.querySelector("#app .name")?.textContent==="Neris Quarzol"',role+' scheda');
}

let chrome;
const services=[];
try {
  chrome=await browser(executable);
  report.chrome=await chrome.version();
  if (mode==='history') {
    const proof=JSON.parse(await readFile(resolve(dir,'checks/provenance.json'),'utf8'));
    const {createHash}=await import('node:crypto');
    for (const name of historyFiles) {
      const bytes=await readFile(join(reference,name));
      assert.equal(createHash('sha256').update(bytes).digest('hex'),proof.files.find(file=>file.path===name).sha256);
    }
    const hist=await serve(historyFiles,reference);
    services.push(hist);
    const page=await chrome.page(hist.origin);
    await page.goto(hist.origin+'/index.html','typeof blank==="function" && typeof VERSION==="string"');
    assert.equal(await page.evaluate('VERSION'),'1.0.0');
    await fixture(page,'storico');
    await capture(page,'history/player-home');
    await page.evaluate('handleAction(document.querySelector("[data-act=settings]"));');
    await page.ready('!!document.querySelector("[data-act=editProfile]")','editor storico');
    await page.evaluate('document.querySelector("[data-act=editProfile]").click()');
    await page.ready('!!document.querySelector("#profileForm")','scheda storica');
    await capture(page,'history/player-sheet');
    for (const [route,name] of [['wounds','wounds'],['stress','stress'],['magic','magic']]) {
      await page.evaluate('navigate('+JSON.stringify(route)+')');
      await capture(page,'history/player-'+name);
    }
    for (const [name,color,casting] of [['Barbaro','#c27b6d',false],['Druido','#91ac85',true],['Stregone','#c28eb0',true]]) {
      await page.evaluate('(() => { S.profile.classes=[{name:'+JSON.stringify(name)+',level:3}];S.profile.magic='+
        (casting?'({['+JSON.stringify(name)+']:magicDefaults('+JSON.stringify(name)+',3,S.profile.attrs)})':'{}')+';navigate("home");})()');
      assert.equal(await page.evaluate('document.documentElement.style.getPropertyValue("--accent")'),color);
      await capture(page,'history/player-class-'+name.toLowerCase(),viewports.filter(v=>v[0].includes('tablet')));
    }
    assert(!(await page.evaluate('Boolean(document.querySelector("#campaign"))')));
    report.checks.push('Cinque viste storiche verificate sui byte originali. Tre classi supplementari su entrambi i tablet. Cooperazione assente.');
    report.network.push(page.network);
    await page.close();

    const baseline=await serve(allowSet,root);
    services.push(baseline);
    const current=await chrome.page(baseline.origin);
    await current.goto(baseline.origin+'/player-050-rules-rc/index.html','typeof blank==="function" && Boolean(KEY)');
    await fixture(current,'0.8.0 RC');
    for (const [route,name] of [['wounds','wounds'],['stress','stress']]) {
      await current.evaluate('navigate('+JSON.stringify(route)+')');
      await capture(current,'as-is-addendum/player-'+name);
    }
    report.checks.push('Ferite e Stress 0.8.0 RC documentate con fixture locale aggiuntiva. Le acquisizioni originali restano immutate.');
    report.network.push(current.network);
    await current.close();
  } else {
    const design=await serve(designFiles,resolve(dir,'prototype'));
    services.push(design);
    const page=await chrome.page(design.origin);
    const go=async (role,view,theme='Mago')=>{
      await page.goto(design.origin+'/index.html?role='+role+'&view='+view+'&class='+encodeURIComponent(theme),
        '!!document.querySelector("main h1") && document.body.dataset.view==='+JSON.stringify(view));
    };
    for (const [role,views] of [['master',['home','calendar','registry','rituals']],['player',['home','sheet','wounds','stress','magic','campaign','rituals']]]) {
      for (const view of views) {
        await go(role,view);
        await capture(page,'r1/'+role+'-'+view);
        if (role==='master' && view==='calendar') await capture(page,'r1/master-calendar-wheel',viewports,
          'document.querySelector(".calendar-wheel").scrollIntoView({block:"start"})');
        if (role==='player' && view==='home') await capture(page,'r1/player-home-progress',viewports,
          'document.querySelector(".campaign-date").scrollIntoView({block:"center"})');
      }
    }
    const classes=['Barbaro','Bardo','Chierico','Druido','Guerriero','Ladro','Mago','Monaco','Paladino','Ranger','Stregone'];
    const recordedThemes=new Set();
    for (const theme of classes) {
      await go('player','home',theme);
      for (const [,width,height] of viewports) {
        await page.size(width,height);
        const info=await page.evaluate('({theme:document.body.dataset.theme,ink:getComputedStyle(document.body).getPropertyValue("--class").trim(),wide:document.documentElement.scrollWidth>document.documentElement.clientWidth,magic:!!document.querySelector("#direct-magic"),expected:document.body.dataset.casting==="true",links:[...document.querySelector(".personal-nav").querySelectorAll("a")].map(e=>e.textContent)})');
        assert.equal(info.theme,theme.toLowerCase());
        assert.equal(info.magic,info.expected);
        assert(info.links.includes('Ferite') && info.links.includes('Stress'));
        assert(!info.links.includes('Meccaniche'));
        assert(!info.wide,theme+' '+width);
        recordedThemes.add(info.ink);
      }
      if (['Barbaro','Druido','Stregone'].includes(theme)) {
        await capture(page,'r1/player-class-'+theme.toLowerCase(),viewports.filter(v=>v[0].includes('tablet')));
      }
    }
    assert.equal(recordedThemes.size,classes.length);
    await go('player','home');
    const contract=await page.evaluate('({widths:[...document.querySelector(".year-strip svg").querySelectorAll("rect")].map(e=>Number(e.getAttribute("width"))),marker:Number(document.querySelector(".year-strip svg line").getAttribute("x1")),direct:document.querySelector(".long-date").nextElementSibling.className})');
    assert.deepEqual(contract.widths,[60,75,115,110,5]);
    assert.equal(contract.marker,95.5);
    assert.equal(contract.direct,'year-strip');
    await go('master','calendar');
    await page.size(1440,900);
    assert(await page.evaluate('document.querySelector(".calendar-ops").getBoundingClientRect().left < document.querySelector(".calendar-reference").getBoundingClientRect().left'));
    await page.size(390,844);
    assert(await page.evaluate('document.querySelector(".calendar-ops").getBoundingClientRect().top < document.querySelector(".calendar-reference").getBoundingClientRect().top'));
    await page.evaluate('document.querySelector("[data-day]").focus()');
    await page.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await page.call('Input.dispatchKeyEvent',{type:'char',text:'\r',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await page.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await page.ready('document.querySelector(".long-date").textContent.includes("Giorno 37")','avanzamento manuale');
    assert(await page.evaluate('document.activeElement.dataset.day==="1"'));
    await go('player','rituals');
    assert(await page.evaluate('document.querySelector("[data-ephemeral]").textContent.includes("Proposta rituale non più disponibile.")'));
    await page.evaluate('document.querySelector("[data-ephemeral] button").click()');
    assert(!(await page.evaluate('Boolean(document.querySelector("[data-ephemeral]"))')));
    await page.evaluate('document.querySelector("[data-join]").click()');
    assert(await page.evaluate('document.querySelector("[data-invite]").textContent.includes("Adesione confermata")'));
    await page.evaluate('document.querySelector("[data-declare]").click()');
    assert(await page.evaluate('document.querySelector("[data-share]").textContent.includes("Applicazione dichiarata al Master")'));
    await capture(page,'r1/player-rituals-declared');
    report.checks.push('44 controlli tema/viewport su 11 classi, colore distinto, accessi diretti e Carico condizionale.');
    report.checks.push('Calendario Master a colonne o in sequenza con comando manuale da tastiera e focus preservato. Barra Player subito sotto la data con segmenti e marker verificati.');
    report.checks.push('Avviso rituale neutro dismissibile, adesione e dichiarazione nel prototipo. Nessun caricamento esterno.');
    report.network.push(page.network);
    await page.close();
  }
  assert(report.network.every(row=>!row.blocked && !row.exceptions && row.missing.every(path=>path==='/favicon.ico')));
} catch (error) {
  report.failure=error.message;
  throw error;
} finally {
  await mkdir(resolve(dir,'checks'),{recursive:true});
  await writeFile(resolve(dir,'checks','browser-'+mode+'.json'),JSON.stringify(report,null,2)+'\n');
  if (chrome) await chrome.stop();
  for (const service of services) service.stop();
}
console.log('PASS | '+report.screenshots.length+' acquisizioni '+mode+', '+report.chrome);
