
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { once } from 'node:events';

export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
export const viewports = [
  ['desktop', 1440, 900], ['tablet-landscape', 1280, 800],
  ['tablet-portrait', 800, 1280], ['smartphone', 390, 844],
];

const mime = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.png':'image/png', '.webmanifest':'application/manifest+json',
};

export async function server(root, prototype, allowed) {
  const app = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const design = url.pathname.startsWith('/design/');
      const path = url.pathname.slice(design ? 8 : 1);
      const base = design ? prototype : root;
      const file = resolve(base, path);
      if (relative(base, file).startsWith('..') || !(design ? /^(index\.html|visual\.css|visual\.js|congrega\.png|ritratto\.png)$/.test(path) : allowed.has(path))) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
      res.end(await readFile(file));
    } catch { res.destroy(); }
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  return { app, origin: 'http://127.0.0.1:' + app.address().port };
}

async function connect(address) {
  const ws = new WebSocket(address);
  await once(ws, 'open');
  let sequence = 0;
  const waiting = new Map(), listeners = new Map();
  ws.addEventListener('message', ({ data }) => {
    const event = JSON.parse(data);
    if (!event.id) {
      for (const listener of listeners.get(event.method) || []) listener(event.params);
      return;
    }
    const task = waiting.get(event.id);
    if (!task) return;
    waiting.delete(event.id);
    clearTimeout(task.timer);
    if (event.error) task.reject(Error(event.error.message));
    else task.resolve(event.result);
  });
  return {
    close: () => ws.close(),
    on(name, callback) {
      const entries = listeners.get(name) || [];
      entries.push(callback);
      listeners.set(name, entries);
    },
    call(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => { waiting.delete(id); reject(Error(method + ' timeout')); }, 9000);
        waiting.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
  };
}

export async function browser(executable) {
  const profile = await mkdtemp(join(tmpdir(), 'nightmares-m012-'));
  const child = spawn(executable, [
    '--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--disable-background-networking', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-default-apps', '--disable-extensions',
    '--no-first-run', '--no-default-browser-check', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let address;
  for (let i = 0; i < 80; i++) {
    try { address = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; break; }
    catch { await delay(100); }
  }
  if (!address) { child.kill(); throw Error('Chromium non disponibile'); }
  const base = 'http://127.0.0.1:' + address;
  return {
    version: async () => (await (await fetch(base + '/json/version')).json()).Browser,
    async stop() {
      const done = once(child, 'exit').catch(() => {});
      child.kill();
      await Promise.race([done, delay(2500)]);
      await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    },
    async page(origin) {
      const target = await (await fetch(base + '/json/new?about:blank', { method:'PUT' })).json();
      const session = await connect(target.webSocketDebuggerUrl);
      const { call, on } = session;
      const network = { blocked: 0, missing: [], exceptions: 0 };
      on('Fetch.requestPaused', request => {
        const local = request.request.url.startsWith(origin + '/') || request.request.url.startsWith('data:');
        if (!local) network.blocked++;
        void call(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', local ? { requestId: request.requestId } :
          { requestId: request.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      });
      on('Network.responseReceived', ({response}) => {
        if (response.status >= 400) network.missing.push(new URL(response.url).pathname);
      });
      on('Runtime.exceptionThrown', () => network.exceptions++);
      on('Page.javascriptDialogOpening', () => void call('Page.handleJavaScriptDialog', {accept:true}).catch(() => {}));
      await Promise.all(['Page.enable','Runtime.enable','Network.enable','Fetch.enable'].map(method => call(method)));
      await call('Network.setBypassServiceWorker', { bypass:true });
      async function evaluate(expression) {
        const result = await call('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || 'JavaScript della vista');
        return result.result.value;
      }
      async function ready(expression, label, timeout=6000) {
        const limit = Date.now() + timeout;
        while (Date.now() < limit) {
          if (await evaluate(expression).catch(() => false)) return;
          await delay(90);
        }
        throw Error('Timeout: ' + label);
      }
      return {
        call, evaluate, ready, network,
        async goto(url, condition) {
          const result = await call('Page.navigate', {url});
          if (result.errorText) throw Error(result.errorText);
          await ready(condition, url);
        },
        async size(width, height) {
          await call('Emulation.setDeviceMetricsOverride', {
            width, height, deviceScaleFactor:1, mobile:false, screenWidth:width, screenHeight:height
          });
          await call('Emulation.setTouchEmulationEnabled', {enabled:width <= 800, maxTouchPoints:1});
        },
        async close() {
          session.close();
          await fetch(base + '/json/close/' + target.id);
        },
      };
    },
  };
}
