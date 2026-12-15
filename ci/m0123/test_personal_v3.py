"""Synthetic browser oracles for the M012.3 v3 personal document."""
import argparse
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from mimetypes import guess_type
from threading import Thread
from urllib.parse import urlsplit
from zipfile import ZipFile
import json
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'rules'))
from test_assisted_ritual_ui import notice, open_inbox
from test_browser import MASTER, PLAYER, ROOT, RulesHandler, button, serve
from test_player import backup, fixture, select, setup_master
from test_travel_ui import context

SPELL = 'Risonanza artificiale Q17'
PROFILE = 'PG 1'
FORM = '#specialForm'


def raw(page):
    return page.evaluate('localStorage.getItem(KEY)')


def phase(page, expected, load):
    page.wait_for_function(
        """([phase, load]) => {
            const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
            return saved?.personal.receipts.at(-1)?.phase === phase && saved.load === load;
        }""", arg=[expected, load])


def open_player(ctx, base, n=1, join=False):
    page = ctx.new_page()
    page.goto(base + PLAYER + '?preview=1')
    select(page, n)
    page.wait_for_function("() => KEY?.includes(':pg:')")
    if join:
        button(page, 'PARTECIPA').click()
    return page


def initialize(page, *, load=3, bonus=2, li=1):
    doc = fixture(page, PROFILE)
    doc['state']['profile'].update(classes=[{'name': 'Mago', 'level': 1}], conc=bonus)
    doc['state']['profile']['magic'] = page.evaluate("li => ({Mago:{...magicDefaults('Mago',1),li}})", li)
    doc['state'].update(load=load, clock=84)
    backup(page, doc)
    button(page, 'Conferma importazione').click()
    expect(page.locator('.header .name')).to_have_text(PROFILE)
    assert page.evaluate('S.version') == 3
    return doc


def inject_declaration(page, number, value):
    page.evaluate("""([number, declared]) => {
        const key = 'nightmares-m0112-ritual-preview';
        const records = JSON.parse(localStorage.getItem(key));
        const pg = ritualNotice.pg;
        const deliveries = records.rituals.inboxV1[pg]['RitualPreview-local-test-'+number];
        const row = Object.values(deliveries)[0];
        if (declared) row.declaredRevision = row.revision;
        else delete row.declaredRevision;
        localStorage.setItem(key,JSON.stringify(records));
        dispatchEvent(new Event(key));
    }""", [number, value])


def identify(page):
    return page.evaluate('({key:KEY, legacy:legacyKey})')


def snapshot(value):
    state = json.loads(value)
    return {k: v for k, v in state.items() if k != 'personal'}


def configure(master, cooperative):
    button(master, 'Rituali').click()
    panel = master.locator('#ritual-module')
    button(panel, 'Configura rituale').click()
    panel.get_by_label('Incantesimo', exact=True).fill(SPELL)
    panel.get_by_label('Livello effettivo', exact=True).fill('3' if cooperative else '1')
    panel.get_by_label('Livello dello slot', exact=True).fill('3' if cooperative else '2')
    panel.get_by_label('Celebrante', exact=True).select_option(label=PROFILE)
    if cooperative:
        panel.get_by_label('Numero di assistenti').select_option('1')
        panel.get_by_label('Assistente 1', exact=True).select_option(label='PG 2')
        panel.get_by_label('Quota assistente 1', exact=True).fill('1')
        panel.get_by_label('Ho verificato di nuovo ruoli e quote').check()
    button(panel, 'Invia proposta').click()
    return panel, panel.locator('article').filter(has_text=SPELL)


def resolve(panel, card):
    button(card, 'Attesta e risolvi').click()
    panel.get_by_label('Minuti di preparazione').fill('12')
    for label in ('Partecipanti qualificati e presenti per tutta la preparazione',
                  'Incantesimo normalmente accessibile al celebrante',
                  'Condizioni adeguate', 'Preparazione senza interruzioni'):
        panel.get_by_label(label).check()
    button(panel, 'Risolvi e comunica le quote').click()


def start_quota(page, cd, *, defer=False):
    open_inbox(page)
    card = notice(page, SPELL)
    card.locator('details summary').click()
    card.get_by_label('Nessun riposo tra risoluzione e applicazione').check()
    button(card, 'Verifica sulla scheda').click()
    button(card, 'Registra quota rituale').click()
    form = page.locator(FORM)
    expect(form.locator('[name="over"]')).to_have_value(str(cd))
    form.get_by_label('Confermo di applicare manualmente questa quota').check()
    if not defer:
        button(form, 'Applica quota rituale').click()
    return form


def ritual(browser, base, outcome, serving=None):
    with context(browser, base, viewport={'width': 1000, 'height': 850}, service_workers='block') as ctx:
        master = setup_master(ctx, base, MASTER)
        button(master, 'Sessione').click()
        button(master, 'Apri lobby').click()
        player = open_player(ctx, base, join=True)
        helpers = [open_player(ctx, base, n, join=True) for n in range(2, 6)]
        button(master, 'Avvia sessione').click()
        initial_load = 1 if outcome == 'nominal' else 3
        initial = initialize(player, load=initial_load, li=4 if outcome == 'nominal' else 1)
        keys = identify(player)
        assert keys['key'].startswith('twotn-player-personal-document:g3:preview:pg:')
        assert player.evaluate('localStorage.getItem(legacyKey)') is None
        before = snapshot(raw(player))
        panel, card = configure(master, outcome != 'nominal')
        expect(player.locator('#campaign-rituals')).to_be_visible()
        open_inbox(player)
        player_card = notice(player, SPELL)
        button(player_card, 'Aderisci al rituale').click()
        phase(player, 'open-observed', initial_load)
        assert snapshot(raw(player)) == before
        if outcome != 'nominal':
            helper = helpers[0]
            expect(helper.locator('#campaign-rituals')).to_be_visible()
            open_inbox(helper)
            button(notice(helper, SPELL), 'Aderisci al rituale').click()
        resolve(panel, card)
        expect(player_card.get_by_text('Quota risolta · In attesa di applicazione')).to_be_visible()
        expect(button(player_card, 'Dichiaro di aver applicato la quota')).to_have_count(0)
        if outcome == 'nominal':
            rival = open_player(ctx, base)
            expect(rival.locator('#campaign-rituals')).to_be_visible()
            form1 = start_quota(player, 0, defer=True)
            form2 = start_quota(rival, 0, defer=True)
            form1.evaluate('form => form.requestSubmit()')
            form2.evaluate('form => form.requestSubmit()')
            phase(player, 'applied', 3)
            assert player.evaluate("[limit('Mago'), S.clock]") == [6, 84]
            assert len(json.loads(raw(player))['history']) == len(before['history'])+1
            rival.close()
            after = raw(player)
            player.close()
            player = open_player(ctx, base)
            assert raw(player) == after
            expect(player.locator('#campaign-rituals')).to_be_visible()
            open_inbox(player)
            player_card = notice(player, SPELL)
            expect(player_card.get_by_text('Quota salvata sulla scheda.')).to_be_visible()
            button(player_card, 'Dichiaro di aver applicato la quota').click()
            expect(player_card.get_by_text('Applicazione dichiarata.')).to_be_visible()
            assert raw(player) == after
            button(player, 'Impostazioni').click()
            expect(button(player, 'Annulla ultima operazione')).to_be_disabled()
            player.keyboard.press('Escape')
            button(player.get_by_role('navigation', name='Scheda personale', exact=True), 'Home').click()
            advance(player)
            expect_clock(player,85)
            button(player,'Impostazioni').click()
            button(player,'Annulla ultima operazione').click()
            expect_clock(player,84)
            assert snapshot(raw(player)) == snapshot(after)
            assert json.loads(raw(player))['personal']['receipts'] == json.loads(after)['personal']['receipts']
            print('PASS | Quota nominale concorrente, riapertura, dichiarazione separata e confine Undo', flush=True)
            return
        if outcome == 'ambiguous':
            expect(notice(helper, SPELL).get_by_text('Applicazione da verificare con il Master.')).to_be_visible()
            inject_declaration(helper, 2, True)
            expect(notice(helper, SPELL).get_by_text('Dichiarazione ricevuta, applicazione locale da verificare.')).to_be_visible()
            assert raw(helper) is None
            expect(button(notice(helper, SPELL), 'Registra quota rituale')).to_have_count(0)
            expect(button(notice(helper, SPELL), 'Dichiaro di aver applicato la quota')).to_have_count(0)
        start_quota(player, 20)
        phase(player, 'cast-pending', 3)
        assert player.evaluate("[S.pendingCast.over, S.pendingCast.overBonus, S.clock]") == [20, 4, 84]
        pending = raw(player)
        player.close()
        player = open_player(ctx, base)
        assert raw(player) == pending
        nav = player.get_by_role('navigation', name='Scheda personale', exact=True)
        button(nav, 'Carico Magico').click()
        player.get_by_label('Risultato naturale del d20').fill('16' if outcome == 'success' else '7')
        if outcome == 'ambiguous':
            inject_declaration(player, 1, True)
            button(player, 'Risolvi prova').click()
            expect(player.locator('#toastRoot')).to_contain_text('La quota non è più disponibile')
            assert raw(player) == pending
            inject_declaration(player, 1, False)
            expect(player.locator('#toastRoot')).to_be_empty()
            page_card = notice(player, SPELL)
            page_card.get_by_text('Completa la procedura pendente sulla scheda.').wait_for(state='attached')
            player.get_by_label('Risultato naturale del d20').fill('7')
        button(player, 'Risolvi prova').click()
        player.wait_for_function(
            "() => S.pendingCast === null || Boolean(document.querySelector('#toastRoot .toast'))",
            timeout=4500)
        if player.evaluate('Boolean(S.pendingCast)'):
            raise AssertionError(player.locator('#toastRoot').inner_text())
        if outcome == 'success':
            phase(player, 'applied', 5)
            print('PASS | Riapertura prima del d20, successo con addebito singolo', flush=True)
            return
        phase(player, 'backlash-pending', 5)
        debited = raw(player)
        if serving is not None:
            v2 = json.dumps(initial['state'])
            player.evaluate('value => localStorage.setItem(legacyKey,value)', v2)
            recovery_seed = ctx.storage_state()
            for origin in recovery_seed['origins']:
                origin['localStorage'] = [entry for entry in origin['localStorage']
                    if not entry['name'].startswith('twotn-player-personal-document:g3:')]
            pending_backup = export_sheet(player)
        player.close()
        player = open_player(ctx, base)
        assert raw(player) == debited
        button(player.get_by_role('navigation', name='Scheda personale', exact=True), 'Carico Magico').click()
        expect(player.locator('#castRollForm')).to_have_count(0)
        player.get_by_label('Esito comunicato dal Master').select_option('5')
        if outcome == 'ambiguous':
            inject_declaration(player, 1, True)
            button(player, 'Registra Contraccolpo').click()
            expect(player.locator('#toastRoot')).to_contain_text('La quota non è più disponibile')
            assert raw(player) == debited
            print('PASS | Dichiarazione remota artificiale senza prova o con d20/d6 pendente preserva i byte locali', flush=True)
            return
        button(player, 'Registra Contraccolpo').click()
        phase(player, 'applied', 5)
        saved = json.loads(raw(player))
        assert saved['clock'] == 84 and any(c['kind']=='dazed' and c['until']==85 for c in saved['conditions'])
        if serving is not None:
            popup = player.locator('#ritual-notification-dialog')
            expect(popup).to_be_visible()
            button(popup, 'PIÙ TARDI').click()
            applied_backup = export_sheet(player)
            # Recovery fetches only the detached archive after these fixtures are captured.
            serving['recovery'] = True
            for exported, pc in ((pending_backup, 'backlash-pending'), (applied_backup, 'applied')):
                restore_from_archive(browser, base, recovery_seed, exported, v2, pc)
            return
        player.close()
        player = open_player(ctx, base)
        assert json.loads(raw(player)) == saved
        expect(player.locator('#campaign-rituals')).to_be_visible()
        open_inbox(player)
        button(notice(player, SPELL), 'Dichiaro di aver applicato la quota').click()
        expect(notice(player, SPELL).get_by_text('Applicazione dichiarata.')).to_be_visible()
        assert json.loads(raw(player)) == saved
        button(player.get_by_role('navigation', name='Scheda personale', exact=True), 'Home').click()
        advance(player)
        expect_clock(player,85)
        after = json.loads(raw(player))
        assert not any(c['kind']=='dazed' for c in after['conditions'])
        assert after['load'] == 5 and len(after['history']) == len(saved['history'])+1
        print('PASS | Riapertura dopo addebito, d6 una volta, dichiarazione separata e scadenza Frastornato a 85', flush=True)




def export_sheet(page):
    button(page, 'Impostazioni').click()
    with page.expect_download() as downloaded:
        button(page, 'Esporta personaggio (.json)').click()
    page.keyboard.press('Escape')
    return json.loads(Path(downloaded.value.path()).read_bytes())


@contextmanager
def serve_independent(package):
    serving = {'recovery': False}
    with ZipFile(package) as archive:
        assets = {name: archive.read(name) for name in archive.namelist() if not name.endswith('/')}
    assert assets and b'personal-g3-recovery' in assets[PLAYER.lstrip('/')+'sw.js']

    class Handler(RulesHandler):
        def do_GET(self):
            if not serving['recovery']:
                return super().do_GET()
            path = urlsplit(self.path).path.lstrip('/')
            if path.endswith('/'):
                path += 'index.html'
            body = assets.get(path)
            if body is None:
                self.send_error(404)
                return
            mime = 'text/javascript' if path.endswith(('.mjs', '.js')) else guess_type(path)[0]
            self.send_response(200)
            self.send_header('Content-Type', mime or 'application/octet-stream')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(('127.0.0.1', 0), lambda *a, **kw: Handler(*a, directory=ROOT, **kw)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', serving
        finally:
            server.shutdown()
            thread.join()


def restore_from_archive(browser, base, seed, exported, legacy, expected):
    with context(browser, base, service_workers='allow', storage_state=seed) as ctx:
        page = open_player(ctx, base)
        assert raw(page) is None
        assert page.evaluate('localStorage.getItem(legacyKey)') == legacy
        expect(page.get_by_role('heading', name='Scheda precedente')).to_be_visible()
        open_inbox(page)
        backup(page, exported)
        button(page, 'Conferma importazione').click()
        phase(page, expected, 5)
        verified = raw(page)
        saved = json.loads(verified)
        original = exported['state']
        assert snapshot(verified) == {k:v for k,v in original.items() if k != 'personal'}
        for field in ('lineage', 'source', 'origin', 'scope', 'receipts'):
            assert saved['personal'][field] == original['personal'][field]
        assert saved['personal']['restoredFromGeneration'] == original['personal']['generation']
        page.wait_for_function(
            """async () => Boolean(navigator.serviceWorker.controller) &&
                (await caches.keys()).some(key => key.endsWith('personal-g3-recovery'))""")
        ctx.set_offline(True)
        page.reload()
        expect(page.locator('.header .name')).to_have_text(PROFILE)
        assert raw(page) == verified
        expect(page.locator('#campaign-rituals')).to_be_hidden()
        ctx.set_offline(False)
        select(page, 1)
        expect(page.locator('#campaign-status')).to_contain_text('Anteprima locale')
        if expected == 'backlash-pending':
            button(page, 'Verifica recupero rituale').click()
            page.locator('[data-act=confirmRestored]').click()
            page.wait_for_function('() => !S.personal.restored')
            button(page.get_by_role('navigation', name='Scheda personale', exact=True), 'Carico Magico').click()
            page.get_by_label('Esito comunicato dal Master').select_option('5')
            button(page, 'Registra Contraccolpo').click()
            phase(page, 'applied', 5)
        else:
            open_inbox(page)
            expect(notice(page, SPELL).get_by_text('Quota salvata sulla scheda.')).to_be_visible()
        assert page.evaluate('localStorage.getItem(legacyKey)') == legacy
        print(f'PASS | Artefatto v3 indipendente, snapshot {expected}, offline e ripresa controllata', flush=True)


def open_local(ctx, base):
    page = ctx.new_page()
    page.goto(base + PLAYER + '?preview=1')
    page.wait_for_function("() => KEY?.endsWith(':local')")
    return page


def expect_clock(page, clock):
    page.wait_for_function("clock => JSON.parse(localStorage.getItem(KEY))?.clock === clock", arg=clock)


def advance(page):
    page.locator('#app [data-act="advance"]').click()


def personal(browser, base):
    with context(browser, base, service_workers='allow', accept_downloads=True) as ctx:
        page = open_local(ctx, base)
        doc = fixture(page, 'Scheda laboratorio')
        doc['state']['clock'] = 84
        doc['state']['history'] = [{'t': 81, 'msg': 'Prova antecedente'}]
        legacy = json.dumps(doc['state'], ensure_ascii=False)
        page.evaluate('raw => localStorage.setItem(legacyKey,raw)', legacy)
        page.reload()
        second = open_local(ctx, base)
        expect(page.get_by_role('heading', name='Scheda precedente')).to_be_visible()
        assert raw(page) is None
        button(page, 'Migra scheda precedente').click()
        button(second, 'Migra scheda precedente').click()
        changed = legacy + ' '
        page.evaluate('raw => localStorage.setItem(legacyKey,raw)', changed)
        button(page, 'Confermo la prima migrazione').click()
        expect(page.locator('#toastRoot')).to_contain_text('La scheda precedente è cambiata')
        assert raw(page) is None
        page.evaluate('raw => localStorage.setItem(legacyKey,raw)', legacy)
        page.locator('[data-act=confirmMigration]').click()
        expect(page.locator('.header .name')).to_have_text('Scheda laboratorio')
        migrated = raw(page)
        button(second, 'Confermo la prima migrazione').click()
        expect(second.locator('#toastRoot')).to_contain_text('in un’altra finestra')
        assert raw(second) == migrated
        state = json.loads(migrated)
        assert snapshot(migrated) == dict(doc['state'], version=3)
        assert state['personal']['generation'] == 1 and not state['personal']['receipts']
        assert page.evaluate('localStorage.getItem(legacyKey)') == legacy
        print('PASS | Migrazione raw v2, mutazione anteprima, esclusione prima scrittura concorrente', flush=True)

        second.reload()
        page.evaluate("""() => {
            const original = Storage.prototype.setItem;
            window.qaStorageFailure = true;
            Storage.prototype.setItem = function(key, value) {
                if (window.qaStorageFailure && key === KEY) throw new DOMException('fixture','QuotaExceededError');
                return original.call(this,key,value);
            };
        }""")
        advance(page)
        expect(page.locator('#toastRoot')).to_contain_text('fixture')
        assert raw(page) == migrated and page.evaluate('S.clock') == 84
        page.evaluate('window.qaStorageFailure = false')
        advance(page)
        expect_clock(page, 85)
        committed = raw(page)
        advance(second)
        expect(second.locator('#toastRoot')).to_contain_text('in un’altra finestra')
        assert raw(page) == committed and second.evaluate('S.clock') == 84
        print('PASS | Errore di quota prima del write, retry, stale writer fermato con byte invariati', flush=True)

        button(page, 'Impostazioni').click()
        with page.expect_download() as downloaded:
            button(page, 'Esporta personaggio (.json)').click()
        exported = json.loads(Path(downloaded.value.path()).read_bytes())
        assert exported['schema'] == 3 and exported['state'] == json.loads(committed)
        with page.expect_file_chooser() as picker:
            button(page, 'Importa personaggio (.json)').click()
        picker.value.set_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(exported).encode()})
        button(page, 'Conferma importazione').click()
        expect(page.locator('#toastRoot')).to_contain_text('Questa copia è già attiva')
        button(page, 'Impostazioni').click()
        with page.expect_file_chooser() as picker:
            button(page, 'Importa personaggio (.json)').click()
        picker.value.set_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(doc).encode()})
        button(page, 'Conferma importazione').click()
        expect(page.locator('#toastRoot')).to_contain_text('Il backup non sostituisce')
        assert raw(page) == committed
        page.keyboard.press('Escape')
        page.wait_for_function("() => Boolean(navigator.serviceWorker.controller)")
        ctx.set_offline(True)
        page.reload()
        expect(page.locator('.header .name')).to_have_text('Scheda laboratorio')
        assert raw(page) == committed
        advance(page)
        expect_clock(page, 86)
        assert json.loads(raw(page))['personal']['lineage'] == state['personal']['lineage']
        assert page.evaluate('localStorage.getItem(legacyKey)') == legacy
        ctx.set_offline(False)
        print('PASS | Export v3, identico no-op, v2 rifiutato, PWA offline con scrittura personale', flush=True)

        page.evaluate('raw => localStorage.setItem(legacyKey,raw)', changed)
        page.reload()
        expect(page.locator('#personal-source-status')).to_contain_text('La scheda precedente è cambiata')
        expect_clock(page, 86)
        advance(page)
        expect_clock(page, 87)
        print('PASS | Divergenza v2 visibile dopo riapertura, progressione ordinaria v3', flush=True)

    with context(browser, base, service_workers='block', accept_downloads=True) as ctx:
        restored = open_local(ctx, base)
        backup(restored, exported)
        button(restored, 'Conferma importazione').click()
        expect_clock(restored, 85)
        after = json.loads(raw(restored))
        assert snapshot(raw(restored)) == snapshot(committed)
        assert after['personal']['lineage'] == state['personal']['lineage']
        assert after['personal']['source'] == state['personal']['source']
        assert not after['personal']['restored']
        assert after['personal']['restoredFromGeneration'] == exported['state']['personal']['generation']
        print('PASS | Import ultimo v3 coerente in profilo sintetico distinto sulla stessa origine', flush=True)

    with context(browser, base, service_workers='block', accept_downloads=True) as ctx:
        broken = open_local(ctx, base)
        corrupt = '{"version":3,"personal":'
        broken.evaluate('raw => localStorage.setItem(KEY,raw)', corrupt)
        broken.reload()
        expect(broken.get_by_role('heading', name='Recupero dati')).to_be_visible()
        with broken.expect_download() as downloaded:
            button(broken, 'Scarica salvataggio originale').click()
        assert Path(downloaded.value.path()).read_text(encoding='utf-8') == corrupt
        assert raw(broken) == corrupt
        assert button(broken, 'Importa personaggio').count() == 0
        print('PASS | v3 corrotto preservato ed esportato byte per byte', flush=True)

    with context(browser, base, service_workers='block') as ctx:
        ctx.add_init_script("Object.defineProperty(Navigator.prototype,'locks',{get:()=>undefined})")
        page = open_local(ctx, base)
        backup(page,fixture(page,'Scheda senza lock'))
        button(page,'Conferma importazione').click()
        expect(page.locator('#toastRoot')).to_contain_text('Blocco della scheda non disponibile')
        assert raw(page) is None
        print('PASS | Scrittura v3 sospesa senza Web Locks', flush=True)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--case', choices=('nominal', 'success', 'backlash', 'personal', 'ambiguous', 'recovery'), required=True)
    parser.add_argument('--recovery-zip', type=Path)
    args = parser.parse_args()
    if args.case == 'recovery' and args.recovery_zip is None:
        parser.error('--recovery-zip required for recovery')
    host = serve_independent(args.recovery_zip) if args.case == 'recovery' else serve()
    with host as serving, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        try:
            if args.case == 'recovery':
                base, selection = serving
                ritual(browser, base, 'backlash', selection)
            elif args.case == 'personal':
                personal(browser, serving)
            else:
                ritual(browser, serving, args.case)
        finally:
            browser.close()