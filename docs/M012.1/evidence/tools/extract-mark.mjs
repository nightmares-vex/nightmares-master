
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const location = dirname(fileURLToPath(import.meta.url));
const root = resolve(location, '../../../..');
const master = readFileSync(resolve(root,'alpha-050-rules-rc/index.html'), 'utf8');
const player = readFileSync(resolve(root,'player-050-rules-rc/index.html'), 'utf8');
const mark = /class="brand"[^>]*>[\s\S]{0,800}?data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(master)?.[1];
const playerMark = /const LOGO\s*=\s*['"]data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(player)?.[1];
if (!mark || !playerMark || mark !== playerMark) throw Error('Confrontare i due marchi originali prima del riuso.');
const bytes = Buffer.from(mark, 'base64');
writeFileSync(resolve(location, '../prototype/congrega.png'), bytes);
console.log(createHash('sha256').update(bytes).digest('hex'));
