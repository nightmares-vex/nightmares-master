"""Loopback browser coverage of the application shell and a synthetic P0 adapter."""
import argparse
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'b06d3'))
from test_player import Handler, ROOT, button

MASTER = '/alpha-050-rules-rc/'
PLAYER = '/player-050-rules-rc/'


class RulesHandler(Handler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith((MASTER, PLAYER, '/alpha-030-calendar-rc/', '/player-030-calendar-rc/')) and '..' not in path and '%' not in path:
            return SimpleHTTPRequestHandler.do_GET(self)
        return super().do_GET()


@contextmanager
def serve():
    with ThreadingHTTPServer(('127.0.0.1', 0), lambda *a, **kw: RulesHandler(*a, directory=ROOT, **kw)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


ADAPTER = '''
import {initialState} from '../../alpha-020-b06d2-rc/js/session-domain.js';
const base='masterContent/v1', share='campaignContext/v1/place';
const records={
    [base+'/compendium/index']:{one:{title:'Regola sintetica',category:'Prova'}},
    [base+'/compendium/topics/one']:{answer:'Risposta sintetica',cases:'Esempio distinto',extended:'Spiegazione di prova',source:'Laboratorio'},
    [base+'/catalog']:{one:{name:'Corda di prova',category:'Equipaggiamento',original:'5 gp'},
         other:{name:'Servizio sintetico',category:'Prestazioni',detail:'Prezzo da concordare'}},
    [base+'/market']:{revision:1,data:{entries:{}}},
    [base+'/pressure']:{revision:1,data:{current:'one',places:{
         one:{label:'Località Alfa',pressure:8,note:'',circles:{
             a:{capacity:31,load:7,failed:false},
             b:{capacity:18,load:18,failed:false},
             c:{capacity:27,load:16,failed:false,compromised:true},
             d:{capacity:22,load:0,failed:true},
         }},
         two:{label:'Località Beta',pressure:13,note:''},
    }}},
};
export const connect=async(session,state,connection,error,access)=>{
    let live=true;
    const watchers=new Map();
    const cloud={
        ready:()=>live,read:async path=>structuredClone(records[path]??null),
        watch(path,cb){watchers.set(path,cb);queueMicrotask(cb);return ()=>watchers.delete(path);},
        async update(changes){
            Object.assign(records,structuredClone(changes));
            document.documentElement.dataset.shared=records[share]?.label??'';
            for(const callback of [...watchers.values()])callback();
        },
    };
    window.addEventListener('test-revoke',()=>{live=false;access(null);});
    session(true);state({...initialState(),revision:0});connection(true);access(cloud);
    return {logout:async()=>{live=false;access(null);session(false);}};
};
'''


def open_master_menu(page, *, touch=False):
    toggle = page.locator('#master-menu')
    if toggle.is_visible() and toggle.get_attribute('aria-expanded') == 'false':
        (toggle.tap if touch else toggle.click)()


def tools_navigation(page):
    return page.get_by_role('navigation', name='Strumenti Master', exact=True)


def dm_navigation(page):
    return button(tools_navigation(page), 'DM Screen')


def dm_shortcut(page):
    return button(page.locator('#home-shortcuts'), 'DM Screen')


def expect_private_dm_cleared(page):
    expect(page.locator('#dm-dialog')).to_be_hidden()
    expect(page.locator('#dm-links')).to_be_empty()


def run(args):
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        ctx = browser.new_context(viewport={'width': 1440, 'height': 1080}, service_workers='block')
        ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        public = ctx.new_page()
        public.goto(base + MASTER + '#dm-dialog')
        expect(public.locator('#login')).to_be_visible()
        expect(button(public, 'Apri DM Screen')).to_have_count(0)
        expect(dm_navigation(public)).to_have_count(0)
        expect(dm_shortcut(public)).to_have_count(0)
        for asset in ('rules-data.mjs', 'prices-data.mjs', 'defects-data.mjs'):
            assert public.request.get(base + MASTER + 'js/' + asset).status == 404
        public.goto(base + MASTER + '?preview=1')
        for entry in (dm_navigation(public), dm_shortcut(public)):
            entry.click()
            expect_private_dm_cleared(public)
        button(public, 'Luoghi').click()
        expect(public.get_by_text('Contenuti Master non disponibili.')).to_be_visible()
        public.close()

        pwa = browser.new_context(service_workers='allow')
        pwa.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        offline = pwa.new_page()
        offline.goto(base + '/alpha-030-calendar-rc/ux.css')
        old = 'twotn-master-rules:' + base + MASTER + ':synthetic-legacy'
        player = 'twotn-player-rules:' + base + PLAYER + ':synthetic-legacy'
        offline.evaluate('async keys => { for (const key of keys) await caches.open(key); }', [old, player])
        offline.goto(base + MASTER)
        offline.evaluate('navigator.serviceWorker.ready')
        offline.wait_for_function('Boolean(navigator.serviceWorker.controller)')
        keys = offline.evaluate('caches.keys()')
        assert old not in keys and player in keys
        pwa.set_offline(True)
        offline.reload()
        expect(offline.locator('#login')).to_be_visible()
        expect(offline.locator('#dm-dialog')).to_be_hidden()
        assert player in offline.evaluate('caches.keys()')
        expect(dm_navigation(offline)).to_have_count(0)
        expect(dm_shortcut(offline)).to_have_count(0)
        expect_private_dm_cleared(offline)
        pwa.set_offline(False)
        offline.reload()
        expect(offline.locator('#login')).to_be_visible()
        expect(dm_navigation(offline)).to_have_count(0)
        expect(dm_shortcut(offline)).to_have_count(0)
        expect_private_dm_cleared(offline)
        pwa.close()
        print('PASS | Shell pubblica, cache Master obsolete eliminate e cache Player preservata')

        ctx.route(base + MASTER + 'js/environment.js', lambda route: route.fulfill(
            content_type='text/javascript', body="export const resolveEnvironment=()=> 'campaign';"))
        ctx.route(base + MASTER + 'js/candidate-cloud.js', lambda route: route.fulfill(content_type='text/javascript', body=ADAPTER))
        master = ctx.new_page()
        master.goto(base + MASTER)
        args.screens.mkdir(parents=True, exist_ok=True)
        open_master_menu(master)
        dm_navigation(master).click()
        dm = master.locator('#dm-dialog')
        expect(dm.get_by_text('Risposta sintetica')).to_be_visible()
        button(dm, 'Casi particolari').click()
        expect(dm.get_by_text('Esempio distinto')).to_be_visible()
        expect(dm.get_by_text('Risposta sintetica')).to_have_count(0)
        button(dm, 'Regola estesa').click()
        expect(dm.get_by_text('Spiegazione di prova')).to_be_visible()
        master.screenshot(path=args.screens / 'p0-dm-desktop.png', animations='disabled')
        master.set_viewport_size({'width': 360, 'height': 780})
        assert dm.evaluate('(el) => el.scrollWidth <= el.clientWidth')
        master.screenshot(path=args.screens / 'p0-dm-mobile.png', animations='disabled')
        button(dm, 'Chiudi DM Screen').click()
        print('PASS | Apertura autorizzata, tre livelli e layout del compendio')

        nav = master.locator('#bottom-nav')
        open_master_menu(master)
        expect(button(nav, 'Luoghi')).to_have_count(1)
        expect(button(nav, 'Pressione')).to_have_count(0)
        expect(button(nav, 'Cerchi')).to_have_count(0)
        button(nav, 'Home').click()
        button(master, 'Apri Luoghi').click()
        expect(nav.locator('button[data-open=places]')).to_have_attribute('aria-current', 'page')
        for query in ('Luoghi', 'Pressione', 'Cerchi'):
            master.locator('#search').fill(query)
            search_results = master.locator('#search-results')
            expect(search_results.get_by_role('button')).to_have_count(1)
            search_results.get_by_role('button', name='Luoghi').click()
            expect(nav.locator('button[data-open=places]')).to_have_attribute('aria-current', 'page')
        registry = master.locator('#world-pressure')
        expect(registry.locator('.world-pressure-value')).to_have_text('8 / 100')
        for alias in ('pressure', 'circles'):
            master.evaluate("""alias => {
                const link = document.createElement('button');
                link.dataset.open = alias;
                document.getElementById('page').append(link);
                link.click();
            }""", alias)
            expect(nav.locator('button[data-open=places]')).to_have_attribute('aria-current', 'page')
            expect(registry.locator('.world-pressure-value')).to_have_text('8 / 100')
        circles = registry.locator('.world-circle-section')
        expect(circles.get_by_role('heading', name='Cerchi Abiurativi')).to_be_visible()
        cards = circles.locator('.world-circle')
        expect(cards).to_have_count(4)
        for card, state, statuses in zip(
            cards.all(), ('active', 'saturated', 'active', 'failed'),
            (['Attivo'], ['Saturo'], ['Attivo', 'Compromesso'], ['Ceduto']), strict=True,
        ):
            expect(card).to_have_attribute('data-state', state)
            expect(card.locator('.world-circle-status')).to_have_text(statuses)
        compromised = cards.nth(2)
        expect(compromised).to_have_class('world-circle is-compromised')
        summary = compromised.locator('summary')
        summary.focus()
        summary.press('Enter')
        expect(compromised.get_by_role('button', name='Aggiorna Carico')).to_be_enabled()
        expect(compromised.get_by_role('button', name='Conferma cedimento')).to_be_enabled()
        summary.press('Enter')
        failed = cards.nth(3)
        failed.locator('summary').click()
        expect(failed.get_by_role('button', name='Aggiorna Carico')).to_be_disabled()
        expect(failed.get_by_role('button', name='Ripristina Cerchio')).to_be_enabled()
        failed.locator('summary').click()
        for device, viewport in (
            ('desktop', {'width': 1440, 'height': 1080}),
            ('mobile', {'width': 390, 'height': 844}),
        ):
            master.set_viewport_size(viewport)
            assert circles.evaluate('el => el.scrollWidth <= el.clientWidth')
            # Keep the fixed navigation from covering a card in the tall section capture.
            circles.screenshot(path=args.screens / f'm0082-cerchi-{device}.png', animations='disabled',
                               style='#bottom-nav{visibility:hidden}')
        button(registry, 'Condividi il nome effettivo').click()
        expect(master.locator('html')).to_have_attribute('data-shared', 'Località Alfa')
        expect(button(registry, 'Ritira la condivisione')).to_be_enabled()
        registry.get_by_label('Etichetta da condividere').fill('Nome alternativo')
        button(registry, 'Condividi etichetta').click()
        expect(master.locator('html')).to_have_attribute('data-shared', 'Nome alternativo')
        button(registry, 'Ritira la condivisione').click()
        expect(master.locator('html')).to_have_attribute('data-shared', '')
        button(registry, 'Condividi il nome effettivo').click()
        expect(master.locator('html')).to_have_attribute('data-shared', 'Località Alfa')
        registry.get_by_label('Località', exact=True).select_option('two')
        button(registry, 'Imposta come località corrente').click()
        expect(master.locator('html')).to_have_attribute('data-shared', '')
        master.screenshot(path=args.screens / 'p0-pressure-mobile.png', animations='disabled')
        print('PASS | Pressione unificata, quattro stati Cerchi e gestione, condivisione e cambio di località')

        open_master_menu(master)
        button(tools_navigation(master), 'Prezzi').click()
        market = master.locator('#world-market')
        market.get_by_label('Ricerca').fill('corda')
        expect(market.get_by_role('status').first).to_have_text('1 risultati')
        expect(market.get_by_text('Servizio sintetico')).to_have_count(0)
        master.screenshot(path=args.screens / 'p0-prices-mobile.png', animations='disabled')
        print('PASS | Catalogo remoto sintetico e pertinenza della ricerca')

        open_master_menu(master)
        dm_navigation(master).click()
        button(dm, 'Riferimento rapido').click()
        expect(dm.get_by_text('Risposta sintetica')).to_be_visible()
        master.evaluate("window.dispatchEvent(new Event('test-revoke'))")
        expect(dm).to_be_hidden()
        expect(master.get_by_text('Risposta sintetica')).to_have_count(0)
        expect(master.get_by_label('Ricerca')).to_have_count(0)
        open_master_menu(master)
        dm_navigation(master).click()
        expect(dm).to_be_hidden()
        print('PASS | Revoca svuota il DOM e blocca la riapertura')
        expect_private_dm_cleared(master)

        shortcut = ctx.new_page()
        shortcut.goto(base + MASTER)
        dm_shortcut(shortcut).click()
        shortcut_dialog = shortcut.locator('#dm-dialog')
        expect(shortcut_dialog.get_by_text('Risposta sintetica')).to_be_visible()
        button(shortcut_dialog, 'Chiudi DM Screen').click()
        expect(dm_shortcut(shortcut)).to_be_focused()
        dm_shortcut(shortcut).click()
        expect(shortcut_dialog.get_by_text('Risposta sintetica')).to_be_visible()
        shortcut.evaluate("window.dispatchEvent(new Event('test-revoke'))")
        expect_private_dm_cleared(shortcut)
        dm_shortcut(shortcut).click()
        expect_private_dm_cleared(shortcut)
        shortcut.close()
        print('SUPPLEMENTAL | DM Screen via Strumenti Master: accesso, revoca, offline e riconnessione')
        print('SUPPLEMENTAL | DM Screen via plancia: accesso, focus, revoca, offline e riconnessione')
        print(json.dumps({'PASS': 5, 'FAIL': 0, 'SKIPPED': 0, 'BLOCKED': 0}))
        browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', required=True, type=Path)
    run(parser.parse_args())
