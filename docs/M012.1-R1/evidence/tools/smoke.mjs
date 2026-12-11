
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser } from '../../../M012.1/evidence/tools/cdp.mjs';

const dir=fileURLToPath(new URL('..',import.meta.url));
const prototype=resolve(dir,'prototype');
const webAssets=new Set(['visual.js','visual.css','index.html','congrega.png','ritratto.png','anatomia.png']);
const type={ '.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.png':'image/png' };
const server=createServer(async (req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname.slice(1);
  if (!webAssets.has(path)) { res.writeHead(404).end(); return; }
  res.writeHead(200,{'Content-Type':type[extname(path)]});
  res.end(await readFile(resolve(prototype,path)));
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const chrome=await browser(process.env.NIGHTMARES_R1_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe');
const page=await chrome.page(origin);
const checks=[];
try {
  const go=async (role,view)=>{
    await page.goto(origin+'/index.html?role='+role+'&view='+view,'document.body.dataset.view==='+JSON.stringify(view));
    await page.call('Page.bringToFront');
  };
  await page.size(390,844);
  await go('master','rituals');
  const help=await page.evaluate('(() => {const e=document.querySelector("details summary");e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  await page.call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[help]});
  await page.call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.ready('document.querySelector("details").open','help aperto da tap');
  const key=(type,name,code,text)=>page.call('Input.dispatchKeyEvent',{type,key:name,code:name,windowsVirtualKeyCode:code,text});
  await page.evaluate('document.querySelector("button[data-demo]").focus()');
  await key('rawKeyDown','Enter',13);
  await key('char','Enter',13,'\r');
  await key('keyUp','Enter',13);
  await page.ready('!!document.querySelector("dialog[open]")','dialog aperto da tastiera');
  assert.equal(await page.evaluate('document.activeElement.textContent'),'Chiudi');
  await key('rawKeyDown','Escape',27);
  await key('keyUp','Escape',27);
  await page.ready('!document.querySelector("dialog") && !!document.activeElement.dataset.demo','focus restituito');
  checks.push('Help Rituali Master aperto con tap emulato. Dialog aperto da tastiera, focus iniziale, Escape e ritorno al comando.');
  const destinations={Ferite:'wounds',Stress:'stress','Carico Magico':'magic'};
  for (const [label,view] of Object.entries(destinations)) {
    await go('player','home');
    const target=await page.evaluate('(() => {const link=[...document.querySelector(".personal-nav").querySelectorAll("a")].find(a=>a.textContent==='+JSON.stringify(label)+'); const r=link.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height};})()');
    assert(target.width>=44 && target.height>=44);
    const point={x:target.x,y:target.y};
    await page.call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await page.call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.ready('document.body.dataset.view==='+JSON.stringify(view),'accesso diretto '+label);
  }
  checks.push('Ferite, Stress e Carico Magico raggiunti in un tap dalla barra a 390 px, tre target >= 44 × 44 CSS px.');
  await go('master','registry');
  await page.evaluate('document.querySelector("[data-png=elio]").click()');
  assert.equal(await page.evaluate('document.querySelector(".registry-detail h2").textContent'),'Elio Frassino');
  await page.evaluate('(() => {const field=document.querySelector("#registry-filter");field.value="Cobalto";field.dispatchEvent(new Event("input",{bubbles:true}));})()');
  assert.equal(await page.evaluate('document.querySelector("#registry-count").textContent'),'1 risultato');
  checks.push('Registro Master: selezione aggiorna il dettaglio e la ricerca filtra la lista.');
  assert(!page.network.blocked && !page.network.exceptions);
  assert(page.network.missing.every(path=>path==='/favicon.ico'));
} finally {
  await page.close();
  await chrome.stop();
  server.closeAllConnections();
  server.close();
}

const channels=color=>color.match(/[0-9a-f]{2}/gi).map(value=>parseInt(value,16)/255);
const blend=(a,b,w)=>a.map((value,i)=>value*w+b[i]*(1-w));
function luminance(srgb) {
  return srgb.map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4)
    .reduce((sum,value,i)=>sum+value*[.2126,.7152,.0722][i],0);
}
function ratio(a,b) {const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
const stylesheet=await readFile(resolve(prototype,'visual.css'),'utf8');
const colors=[...stylesheet.matchAll(/\[data-theme=(\w+)\]\{--class:(#[a-f0-9]{6})\}/g)];
assert.equal(colors.length,11);
const contrasts=colors.map(([,theme,accent])=>{
  const selected=channels(accent), ink=channels('#eee9df');
  const tinted=blend(selected,channels('#1d1f21'),.25);
  const caption=blend(selected,ink,.68);
  return {theme, accent, primary:ratio(selected,channels('#151619')),
    navigation:ratio(selected,channels('#242628')), heroCaption:ratio(caption,tinted)};
});
for (const result of contrasts) {
  for (const name of ['primary','navigation','heroCaption']) {
    assert(result[name]>=4.5,result.theme+' '+name);
    result[name]=Number(result[name].toFixed(2));
  }
}
checks.push('33 coppie cromatiche Player campionate: azione primaria, navigazione attiva e intestazione su superficie tinta, tutte >= 4,5:1.');
await writeFile(resolve(dir,'checks/interaction.json'),JSON.stringify({checks,contrasts,network:page.network},null,2)+'\n');
console.log('PASS | '+checks.length+' gruppi di interazione e contrasto.');
