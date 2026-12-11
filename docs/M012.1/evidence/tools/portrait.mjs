
import { writeFile } from 'node:fs/promises';
import { browser } from './cdp.mjs';

const executable = process.argv[2] ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = await browser(executable);
try {
  const page = await chrome.page('http://127.0.0.1');
  const png = await page.evaluate((() => {
    const canvas = Object.assign(document.createElement('canvas'), {width:288,height:360});
    const ctx = canvas.getContext('2d');
    const g = ctx.createLinearGradient(0,0,290,360);
    g.addColorStop(0,'#1d222d'); g.addColorStop(.55,'#405268'); g.addColorStop(1,'#141920');
    ctx.fillStyle=g; ctx.fillRect(0,0,288,360);
    const radial=ctx.createRadialGradient(154,133,30,154,133,139);
    radial.addColorStop(0,'#d7c6a9a0'); radial.addColorStop(1,'#35415200');
    ctx.fillStyle=radial; ctx.fillRect(0,0,288,360);
    ctx.strokeStyle='#e3d0a757'; ctx.lineWidth=1;
    for (const r of [84,92,104]) {ctx.beginPath();ctx.arc(149,139,r,0,Math.PI*2);ctx.stroke();}
    const path = (d,fill) => {ctx.fillStyle=fill;ctx.fill(new Path2D(d));};
    path('M17 360 L25 302 Q63 272 103 249 L105 216 L183 211 L195 254 Q247 272 273 311 L285 360Z','#1a2636');
    path('M53 356 L70 303 L116 254 L141 280 L121 360Z','#61798c');
    path('M166 279 L192 252 L238 299 L260 360 L182 360Z','#344c62');
    path('M113 216 L177 207 L181 248 L153 278 L116 251Z','#a26b5b');
    path('M90 151 Q91 79 144 69 Q199 75 213 134 L208 176 L188 219 L163 244 Q139 248 116 223 Q99 205 91 175Z','#c08d72');
    path('M169 93 Q207 100 213 138 L208 181 L183 217 L163 243 L150 239 L174 209 L181 180 L169 157Z','#9b6b60');
    path('M116 117 Q136 116 152 125 L152 141 L136 145 L110 139Z','#b4826f');
    path('M125 154 L145 154 L141 156 L129 158Z','#221f23');
    path('M169 152 L187 148 L185 152 L171 156Z','#221f23');
    path('M157 151 L151 182 L166 182 L161 188 L145 185Z','#985e53');
    path('M135 203 Q151 196 172 202 L163 206 L144 207Z','#744744');
    path('M82 187 Q64 134 77 103 Q92 63 130 57 Q171 43 198 67 Q225 88 224 129 L209 172 L202 133 Q183 120 175 91 Q146 124 102 132 L98 163 L108 201 L98 211Z','#222631');
    path('M82 114 Q85 72 140 64 Q175 51 203 77 Q152 62 119 95 L103 119Z','#566274');
    path('M101 127 Q162 119 174 89 Q161 133 102 145Z','#353746');
    path('M101 248 L139 277 L125 300 L94 276Z','#b0aa96');
    path('M190 245 L154 278 L175 298 L206 270Z','#8d8a82');
    path('M145 277 L151 270 L158 278 L152 289Z','#d4bb87');
    ctx.strokeStyle='#dcc69a96';ctx.lineWidth=2;ctx.strokeRect(8,8,272,344);
    return canvas.toDataURL('image/png').split(',')[1];
  }).toString().replace(/^/, '(') + ')()');
  await writeFile(new URL('../prototype/ritratto.png',import.meta.url), Buffer.from(png,'base64'));
  await page.close();
} finally { await chrome.stop(); }
