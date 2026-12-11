
import assert from 'node:assert/strict';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { browser } from '../../../M012.1/evidence/tools/cdp.mjs';

const root=fileURLToPath(new URL('../../../..',import.meta.url));
const dir=fileURLToPath(new URL('..',import.meta.url));
const verified=JSON.parse(await readFile(resolve(dir,'checks/provenance.json'),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const reference=resolve(process.env.NIGHTMARES_R1_REFERENCE||join(tmpdir(),'nightmares-m012-1-r1-reference-f4f96a7'));
const source=await readFile(join(reference,'index.html'));
assert.equal(sha(source),verified.files.find(file=>file.path==='index.html').sha256);
const baseline=await readFile(resolve(root,'player-050-rules-rc/index.html'),'utf8');
const parts=html=>JSON.parse(/^const ART=(\{[^\n]+\});\r?$/m.exec(html)[1]);
const historical=parts(source.toString('utf8')), current=parts(baseline);
assert.deepEqual(historical,current);
const mark=/^const LOGO="data:image\/png;base64,([A-Za-z0-9+/=]+)"/m.exec(source)[1];
const baseArt=resolve(root,'docs/M012.1/evidence/prototype');
const target=resolve(dir,'prototype');
assert(Buffer.from(mark,'base64').equals(await readFile(resolve(baseArt,'congrega.png'))));
for (const name of ['congrega.png','ritratto.png']) await copyFile(resolve(baseArt,name),resolve(target,name));

const chrome=await browser(process.env.NIGHTMARES_R1_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe');
try {
  const page=await chrome.page('http://127.0.0.1');
  const paint=async plate=>{
    const canvas=Object.assign(document.createElement('canvas'),{width:plate.w,height:plate.h});
    const ctx=canvas.getContext('2d');
    ctx.strokeStyle='#a99a7c';
    ctx.globalAlpha=.18;
    ctx.beginPath();
    ctx.ellipse(plate.w/2,plate.h*.49,plate.w*.47,plate.h*.44,0,0,Math.PI*2);
    ctx.stroke();
    ctx.globalAlpha=1;
    const mask=new Path2D();
    plate.paths.forEach((value,index)=>{
      const part=new Path2D(value);
      mask.addPath(part);
      ctx.fillStyle=index===0?'#83aa8f':'#b4ab96';
      ctx.fill(part);
      ctx.strokeStyle='#5c5242';
      ctx.lineWidth=1.4;
      ctx.stroke(part);
    });
    const ink=new Image();
    ink.src=plate.ink;
    await ink.decode();
    ctx.save();ctx.clip(mask);
    ctx.drawImage(ink,0,0,plate.w,plate.h);ctx.restore();
    ctx.strokeStyle='#eddbaf';ctx.lineWidth=3.2;
    ctx.stroke(new Path2D(plate.paths[0]));
    return canvas.toDataURL('image/png').split(',')[1];
  };
  const rendered=Buffer.from(await page.evaluate('('+paint.toString()+')('+JSON.stringify(historical.Maschio)+')'),'base64');
  await writeFile(resolve(target,'anatomia.png'),rendered);
  await writeFile(resolve(dir,'checks/assets.json'),JSON.stringify({
    originalMarkHistoricalAndBaseline:true,anatomicalSourcesIdentical:Object.keys(historical),
    anatomySample:'Figura campione rasterizzata dai tracciati e dall’incisione originali, stato artificiale della testa trattata',
    artwork:{ mark:sha(Buffer.from(mark,'base64')),anatomy:sha(rendered),portrait:sha(await readFile(resolve(target,'ritratto.png'))) }
  },null,2)+'\n');
  await page.close();
} finally { await chrome.stop(); }
console.log('PASS | Marchio Congrega identico e composizione anatomica derivata dalla grafica originale.');
