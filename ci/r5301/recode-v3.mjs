import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const fileLimit = 8000000;

export function compactBackup(original) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(original);
    const backup = JSON.parse(text);
    if (backup?.format !== 'twotn-player-companion' || backup.schema !== 3 || backup.state?.version !== 3) {
        throw new Error('Serve un export Player Companion con envelope e documento v3.');
    }
    const parts = [];
    let start = 0;
    let quoted = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === '"') quoted = false;
        } else if (c === '"') {
            quoted = true;
        } else if (' \t\r\n'.includes(c)) {
            if (start < i) parts.push(text.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(text.slice(start));
    const compact = Buffer.from(parts.join(''), 'utf8');
    if (compact.length > fileLimit) throw new Error('Anche il file compatto supera 8.000.000 byte.');
    return compact;
}

export async function recodeBackup(inputPath, outputPath) {
    if (resolve(inputPath) === resolve(outputPath)) throw new Error('Scegli un file di destinazione distinto.');
    const original = await readFile(inputPath);
    const compact = compactBackup(original);
    await writeFile(outputPath, compact, { flag: 'wx' });
    const describe = data => ({ bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
    return { original: describe(original), compact: describe(compact) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        if (process.argv.length !== 4) throw new Error('Uso: node recode-v3.mjs originale.json copia-compatta.json');
        console.log(JSON.stringify(await recodeBackup(process.argv[2], process.argv[3])));
    } catch (error) {
        console.error(error instanceof SyntaxError ? 'Il file non contiene JSON valido.' : error.message);
        process.exitCode = 1;
    }
}
