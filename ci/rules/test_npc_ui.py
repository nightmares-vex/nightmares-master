"""Exercise private NPC workflows with synthetic state in isolated loopback browser contexts."""
import argparse
from copy import deepcopy
import json
from pathlib import Path
import subprocess

from playwright.sync_api import expect, sync_playwright

from test_browser import MASTER, ROOT, open_master_menu, serve
from test_travel_pwa_release import cache_state, serve as serve_versions, update, wait_controller
from test_travel_ui import context, screenshot
from test_utility_ui import button, calculator_example, metric, names_list, open_tool, utility_nav

PATH = 'masterContent/v1/npcs'
SUBJECT = 'Cifrario sintetico S47'
OLD_COMMIT = 'dac1e4557177d2745139678d013f966cb9f924c2'
OLD_CACHE = 'p0-2-utility-m010-1'
TABLET_COMMIT = '4376d01296214ce493436d57f42c0347bab98413'
TABLET_CACHE = 'p0-2-190-candidate-master'
NEW_CACHE = 'p0-2-200-stable-master'
PROD_COMMIT = 'ea8169d3ef58b84523ed7ba6991ae071dc14fce8'
PROD_CACHE = 'p0-2-travel-060-rc'
ADAPTER = """
import { apply, initialState } from '../../alpha-020-b06d2-rc/js/session-domain.js';
export async function connect(onSession, onState, onConnection, onError, onPrivate) {
    let state = { ...initialState(), revision: 1 };
    let allowed = false;
    let pause = false;
    let release;
    const observers = new Set();
    const cloud = {
        ready: () => allowed && navigator.onLine,
        async read(path) {
            if (!cloud.ready()) throw Error('Fixture private access denied');
            const value = await npcTestIo('read', path, null);
            if (pause && path === 'masterContent/v1/npcs') {
                pause = false;
                await new Promise(resolve => { release = resolve; });
            }
            return value;
        },
        watch(path, callback) {
            if (path !== 'masterContent/v1/npcs/revision') return () => {};
            observers.add(callback);
            queueMicrotask(() => { if (observers.has(callback)) callback(); });
            return () => observers.delete(callback);
        },
        async update(changes) {
            if (!cloud.ready()) throw Error('Fixture private access denied');
            const value = await npcTestIo('write', 'masterContent/v1/npcs', changes);
            for (const callback of observers) callback();
            return value;
        },
    };
    globalThis.npcFixtureHeld = () => Boolean(release);
    const grant = () => { allowed = true; onConnection(true); onPrivate(cloud); };
    const revoke = () => { allowed = false; onPrivate(null); };
    window.addEventListener('npc-fixture-login', () => {
        onSession(true);
        onState(structuredClone(state));
        onConnection(true);
    });
    window.addEventListener('npc-fixture-grant', grant);
    window.addEventListener('npc-fixture-revoke', revoke);
    window.addEventListener('npc-fixture-pause', () => { pause = true; });
    window.addEventListener('npc-fixture-release', () => { release?.(); release = undefined; });
    window.addEventListener('offline', () => { revoke(); onConnection(false); });
    window.addEventListener('npc-fixture-start', () => {
        const ids = ['art-01', 'art-05', 'art-09', 'art-17', 'art-23'];
        for (const [index, id] of ids.entries()) {
            state = apply(state, { type: 'ADD_PLAYER', id, name: 'Figura di collaudo ' + (index + 7) });
        }
        const lobby = { id: 'm010-2-session-artificiale', at: Date.now() };
        state = apply(state, { type: 'OPEN_LOBBY', title: 'Sessione artificiale S47', ...lobby });
        state = apply(state, { type: 'ATTENDANCE', id: lobby.id, present: ids });
        state = { ...apply(state, { type: 'START', ...lobby }), revision: 2 };
        onState(structuredClone(state));
    });
    return { now: () => Date.now(), logout: async () => { revoke(); onSession(false); } };
}
"""


class Backend:
    def __init__(self):
        self.document = None
        self.reads = 0
        self.writes = 0

    @property
    def entries(self):
        return (self.document or {}).get('data', {}).get('entries', {})

    def request(self, _, operation, path, changes):
        if operation == 'read':
            if path != PATH:
                return None
            self.reads += 1
            return deepcopy(self.document)
        assert operation == 'write' and list(changes) == [PATH]
        incoming = changes[PATH]
        assert incoming['revision'] == (self.document or {}).get('revision', 0) + 1
        self.document = deepcopy(incoming)
        self.writes += 1
        return deepcopy(changes)


def emit(page, name):
    page.evaluate("name => window.dispatchEvent(new Event('npc-fixture-' + name))", name)


def campaign(ctx, base, backend, grant=True):
    ctx.expose_binding('npcTestIo', backend.request)
    ctx.route(base + MASTER + 'js/environment.js', lambda route: route.fulfill(
        content_type='text/javascript', body="export const resolveEnvironment = () => 'campaign';"))
    ctx.route(base + MASTER + 'js/candidate-cloud.js', lambda route: route.fulfill(
        content_type='text/javascript', body=ADAPTER))
    page = ctx.new_page()
    page.goto(base + MASTER)
    expect(button(page, 'Accedi')).to_be_enabled()
    emit(page, 'login')
    expect(utility_nav(page)).to_have_count(1)
    if grant:
        emit(page, 'grant')
    return page


def open_register(page, touch=False):
    open_master_menu(page, touch=touch)
    control = button(page.locator('#bottom-nav'), 'PNG')
    (control.tap if touch else control.click)()
    panel = page.locator('#utility-page')
    expect(panel.get_by_role('heading', name='Registro PNG')).to_be_visible()
    expect(page.locator('#bottom-nav button[data-open=npc]')).to_have_attribute('aria-current', 'page')
    return panel


def new_npc(panel, name, touch=False):
    create = button(panel, 'Nuovo PNG')
    (create.tap if touch else create.click)()
    name_input = panel.get_by_label('Nome e cognome', exact=True)
    name_input.fill(name)
    return name_input


def save(panel):
    button(panel, 'Salva').click()
    expect(panel.get_by_text('PNG salvato.', exact=True)).to_be_visible()


def register_list(panel):
    return panel.locator('.npc-results')


def open_record(panel, name):
    button(register_list(panel), name).click()
    expect(panel.get_by_role('heading', name='Scheda PNG')).to_be_visible()


def check_loading_feedback(browser, base):
    empty = {'revision': 3, 'mutation': {'kind': 'delete', 'id': 'e' * 32}}
    populated = {
        'revision': 4, 'mutation': {'kind': 'save', 'id': 'f' * 32},
        'data': {'entries': {'n011': {'id': 'n011-' + 'f' * 32, 'name': SUBJECT}}},
    }
    for document in (None, empty, populated):
        backend = Backend()
        backend.document = document
        with context(browser, base, service_workers='block') as ctx:
            page = campaign(ctx, base, backend)
            emit(page, 'pause')
            panel = open_register(page)
            page.wait_for_function('() => npcFixtureHeld()')
            loading = panel.get_by_text('Caricamento del Registro PNG…', exact=True)
            expect(loading).to_be_visible()
            assert backend.reads == 1 and backend.writes == 0
            emit(page, 'release')
            expect(button(panel, 'Nuovo PNG')).to_be_enabled()
            if document == populated:
                expect(button(register_list(panel), SUBJECT)).to_be_visible()
            else:
                expect(panel.get_by_text('Il Registro PNG è vuoto.', exact=True)).to_be_visible()
            expect(loading).to_have_count(0)
            assert backend.reads == 1 and backend.writes == 0
    backend = Backend()
    backend.document = {'revision': -1}
    with context(browser, base, service_workers='block') as ctx:
        page = campaign(ctx, base, backend)
        panel = open_register(page)
        expect(panel.get_by_text('Lettura del Registro PNG non riuscita.', exact=True)).to_be_visible()
        expect(button(panel, 'Riprova la lettura')).to_be_enabled()
        expect(panel.get_by_text('Caricamento del Registro PNG…', exact=True)).to_have_count(0)
        assert backend.reads == 1 and backend.writes == 0


def check_crud(browser, base, screens):
    check_loading_feedback(browser, base)
    backend = Backend()
    with context(browser, base, viewport={'width': 1280, 'height': 1000}, service_workers='block') as ctx:
        page = campaign(ctx, base, backend, grant=False)
        panel = open_register(page)
        expect(panel.get_by_text('Accesso P0 al Registro PNG non disponibile.')).to_be_visible()
        assert backend.reads == backend.writes == 0
        emit(page, 'grant')
        expect(panel.get_by_text('Il Registro PNG è vuoto.')).to_be_visible()
        assert backend.writes == 0

        name = new_npc(panel, SUBJECT)
        button(page.locator('#bottom-nav'), 'Home').click()
        expect(panel.get_by_text('Scartare le modifiche e tornare alla navigazione?')).to_be_visible()
        button(panel, 'Torna alla scheda').click()
        expect(name).to_have_value(SUBJECT)
        assert backend.writes == 0
        save(panel)
        first = next(iter(backend.entries.values()))
        assert set(first) == {'id', 'name'}

        emit(page, 'start')
        button(page.locator('#bottom-nav'), 'Home').click()
        expect(page.get_by_text('Sessione artificiale S47', exact=True)).to_be_visible()
        panel = open_register(page)
        new_npc(panel, SUBJECT)
        panel.get_by_label('Razza', exact=True).fill('Stirpe artificiale V12')
        panel.get_by_label('Sesso', exact=True).select_option('Femminile')
        panel.get_by_label('Età', exact=True).fill('In età indefinita')
        panel.get_by_label('Località', exact=True).fill('Città artificiale A24')
        panel.get_by_label('Ruolo / Professione', exact=True).fill('Vice archivista')
        panel.get_by_label('Annotazioni del Master', exact=True).fill('Riga artificiale 19\nRiga artificiale 31')
        save(panel)
        assert len(backend.entries) == 2 and backend.writes == 2
        expect(register_list(panel).get_by_role('button', name=SUBJECT, exact=True)).to_have_count(2)
        screenshot(panel, screens, '01-registro-desktop')

        search = panel.get_by_role('searchbox', name='Cerca nel Registro PNG')
        for query in ('STIRPE ARTIFICIALE', 'citta artificiale', 'VICE ARCHIVISTA'):
            search.fill(query)
            expect(panel.get_by_text('1 risultato', exact=True)).to_be_visible()
        search.fill('Fittizio inesistente')
        expect(panel.get_by_text('Nessun PNG corrisponde alla ricerca.')).to_be_visible()
        search.fill('VICE ARCHIVISTA')
        second = next(value for value in backend.entries.values() if 'race' in value)
        open_record(panel, SUBJECT)
        expect(panel.get_by_label('Annotazioni del Master')).to_have_value('Riga artificiale 19\nRiga artificiale 31')
        panel.get_by_label('Nome e cognome').fill('Indice artificiale S49')
        screenshot(panel, screens, '02-scheda-desktop')
        save(panel)
        assert backend.entries[second['id'][:4]]['id'] == second['id']
        open_record(panel, 'Indice artificiale S49')
        button(panel, 'Elimina').click()
        expect(panel.get_by_text('Eliminare «Indice artificiale S49» dal Registro PNG?')).to_be_visible()
        assert backend.writes == 3
        button(panel, 'Conferma eliminazione').click()
        expect(panel.get_by_text('PNG eliminato.')).to_be_visible()
        search.fill('')
        open_record(panel, SUBJECT)
        button(panel, 'Elimina').click()
        button(panel, 'Conferma eliminazione').click()
        expect(panel.get_by_text('Il Registro PNG è vuoto.')).to_be_visible()
        assert backend.document['revision'] == 5 and 'data' not in backend.document


def check_generator(browser, base):
    backend = Backend()
    with context(browser, base, service_workers='block') as ctx:
        page = campaign(ctx, base, backend)
        names = open_tool(page, 'names')
        names.get_by_label('Razza', exact=True).select_option('dwarf')
        names.get_by_label('Sesso', exact=True).select_option('female')
        names.get_by_label('Fascia d’età', exact=True).select_option('random')
        button(names, 'Genera nomi').click()
        first = names_list(names).locator('li').first
        name = first.locator('span').inner_text()
        button(first, 'Registra PNG ' + name).click()
        panel = page.locator('#utility-page')
        expect(panel.get_by_role('heading', name='Registro PNG')).to_be_visible()
        expect(panel.get_by_label('Nome e cognome')).to_have_value(name)
        expect(panel.get_by_label('Razza', exact=True)).to_have_value('Nano')
        expect(panel.get_by_label('Sesso', exact=True)).to_have_value('Femminile')
        assert panel.get_by_label('Età', exact=True).input_value() in {'Bambino', 'Giovane', 'Adulto', 'Anziano'}
        assert backend.document is None and backend.writes == 0
        panel.get_by_label('Razza', exact=True).fill('Stirpe artificiale X37')
        save(panel)
        assert next(iter(backend.entries.values()))['race'] == 'Stirpe artificiale X37'
        names = open_tool(page, 'names')
        button(names, 'Genera nomi').click()
        registration = names.locator('[data-npc-register]').first
        expect(registration).to_be_enabled()
        emit(page, 'revoke')
        expect(registration).to_be_disabled()
        expect(names.get_by_text('Registra PNG richiede una connessione attiva e l’accesso P0.')).to_be_visible()
        assert backend.writes == 1


def check_backup(browser, base):
    backend = Backend()
    with context(browser, base, service_workers='block', accept_downloads=True) as ctx:
        page = campaign(ctx, base, backend)
        panel = open_register(page)
        new_npc(panel, SUBJECT)
        panel.get_by_label('Annotazioni del Master').fill('Riga artificiale 4\nRiga artificiale 8')
        save(panel)
        original = deepcopy(backend.entries)
        panel.get_by_text('Backup e ripristino PNG', exact=True).click()
        expect(panel.get_by_text('Il backup contiene materiale privato in chiaro.', exact=False)).to_be_visible()
        with page.expect_download() as downloaded:
            button(panel, 'Esporta backup PNG').click()
        export = downloaded.value.path().read_bytes()
        parsed = json.loads(export)
        assert parsed['entries'] == original and 'sha256' in parsed and 'revision' not in parsed

        open_record(panel, SUBJECT)
        panel.get_by_label('Nome e cognome').fill('Nome artificiale sostitutivo')
        save(panel)
        upload = panel.get_by_label('Seleziona un backup PNG', exact=True)
        invalid = {**parsed, 'sha256': 'x' * 64}
        upload.set_input_files({'name': 'corrotto.json', 'mimeType': 'application/json', 'buffer': json.dumps(invalid).encode()})
        expect(panel.get_by_text('Data o impronta SHA-256 del backup non valida.')).to_be_visible()
        assert backend.writes == 2
        file = {'name': 'fixture-backup.json', 'mimeType': 'application/json', 'buffer': export}
        upload.set_input_files(file)
        expect(panel.get_by_text('Il ripristino sostituirà l’intero Registro PNG corrente.')).to_be_visible()
        assert backend.writes == 2
        button(panel, 'Annulla ripristino').click()
        assert backend.writes == 2

        upload.set_input_files(file)
        expect(button(panel, 'Conferma ripristino')).to_be_visible()
        emit(page, 'revoke')
        expect(button(panel, 'Conferma ripristino')).to_have_count(0)
        assert backend.writes == 2
        emit(page, 'grant')
        expect(button(panel, 'Nuovo PNG')).to_be_visible()
        panel.get_by_text('Backup e ripristino PNG', exact=True).click()
        upload.set_input_files(file)
        button(panel, 'Conferma ripristino').click()
        expect(panel.get_by_text('Registro PNG ripristinato.')).to_be_visible()
        assert backend.entries == original and backend.document['revision'] == 3


def check_concurrency(browser, base):
    backend = Backend()
    with context(browser, base, service_workers='block') as first_ctx, context(browser, base, service_workers='block') as second_ctx:
        first = open_register(campaign(first_ctx, base, backend))
        new_npc(first, SUBJECT)
        save(first)
        record_id = next(iter(backend.entries.values()))['id']
        second = open_register(campaign(second_ctx, base, backend))
        open_record(first, SUBJECT)
        open_record(second, SUBJECT)
        first.get_by_label('Nome e cognome').fill('Revisione artificiale 2')
        second.get_by_label('Nome e cognome').fill('Revisione artificiale 3')
        save(first)
        button(second, 'Salva').click()
        expect(second.get_by_text('Il registro è cambiato in un’altra finestra.', exact=False)).to_be_visible()
        assert backend.writes == 2
        expect(button(second, 'Salva')).to_be_disabled()
        button(second, 'Rileggi il registro').click()
        expect(second.locator('.npc-compare-label')).to_have_text('Versione corrente nel registro')
        current_revision = second.locator('.npc-compare-label + .npc-compare')
        expect(current_revision).to_be_visible()
        expect(current_revision).to_contain_text('Nome e cognome — Revisione artificiale 2')
        expect(second.get_by_label('Nome e cognome')).to_have_value('Revisione artificiale 3')
        save(second)
        assert backend.writes == 3 and backend.entries[record_id[:4]]['id'] == record_id

        first.get_by_text('Backup e ripristino PNG', exact=True).click()
        with first.page.expect_download() as downloaded:
            button(first, 'Esporta backup PNG').click()
        file = {'name': 'fixture.json', 'mimeType': 'application/json', 'buffer': downloaded.value.path().read_bytes()}
        first.get_by_label('Seleziona un backup PNG').set_input_files(file)
        expect(button(first, 'Conferma ripristino')).to_be_visible()
        open_record(second, 'Revisione artificiale 3')
        second.get_by_label('Ruolo / Professione').fill('Revisione artificiale 4')
        save(second)
        button(first, 'Conferma ripristino').click()
        expect(first.get_by_text('Il registro è cambiato in un’altra finestra.', exact=False)).to_be_visible()
        assert backend.writes == 4 and backend.entries[record_id[:4]]['occupation'] == 'Revisione artificiale 4'


def check_private_lifecycle(browser, base):
    backend = Backend()
    backend.document = {
        'revision': 1, 'mutation': {'kind': 'save', 'id': 'e' * 32},
        'data': {'entries': {'n011': {'id': 'n011-' + 'e' * 32, 'name': SUBJECT}}},
    }
    with context(browser, base, service_workers='allow', permissions=['clipboard-read', 'clipboard-write']) as ctx:
        page = campaign(ctx, base, backend, grant=False)
        page.wait_for_function('() => Boolean(navigator.serviceWorker.controller)')
        storage = page.evaluate('() => [{...localStorage}, {...sessionStorage}]')
        panel = open_register(page)
        assert backend.reads == 0
        emit(page, 'pause')
        emit(page, 'grant')
        page.wait_for_function('() => npcFixtureHeld()')
        expect(panel.get_by_text('Caricamento del Registro PNG…')).to_be_visible()
        emit(page, 'revoke')
        emit(page, 'release')
        expect(panel.get_by_text('Accesso P0 al Registro PNG non disponibile.')).to_be_visible()
        expect(panel.get_by_text(SUBJECT, exact=True)).to_have_count(0)
        emit(page, 'grant')
        open_record(panel, SUBJECT)
        panel.get_by_label('Annotazioni del Master').fill('Riservato artificiale S99')
        observed = page.evaluate("""async markers => {
            const urls = [];
            for (const key of await caches.keys()) {
                for (const request of await (await caches.open(key)).keys()) {
                    urls.push(request.url);
                    const text = await (await caches.match(request)).text();
                    if (markers.some(marker => text.includes(marker))) return { safe: false, urls };
                }
            }
            const databases = await indexedDB.databases();
            return { safe: true, urls, databases };
        }""", [SUBJECT, 'Riservato artificiale S99'])
        assert observed['safe'] and observed['urls'] and observed['databases'] == []
        assert all('masterContent' not in url and url.startswith(base + MASTER) for url in observed['urls'])
        assert storage == page.evaluate('() => [{...localStorage}, {...sessionStorage}]')

        ctx.set_offline(True)
        expect(panel.get_by_text('Connessione assente.', exact=False)).to_be_visible()
        expect(panel.get_by_label('Annotazioni del Master')).to_have_count(0)
        assert SUBJECT not in page.locator('#workspace').inner_text()
        names = open_tool(page, 'names')
        button(names, 'Genera nomi').click()
        first = names_list(names).locator('li').first
        name = first.locator('span').inner_text()
        button(first, 'Copia ' + name).click()
        expect(names.get_by_text('Copiato: ' + name)).to_be_visible()
        expect(first.locator('[data-npc-register]')).to_be_disabled()
        trauma = open_tool(page, 'trauma')
        calculator_example(trauma)
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('20')

        ctx.set_offline(False)
        emit(page, 'grant')
        panel = open_register(page)
        open_record(panel, SUBJECT)
        page.locator('#logout').click()
        expect(page.locator('#login')).to_be_visible()
        expect(page.locator('#utility-page')).to_have_count(0)
        assert backend.writes == 0


def open_dragon(page):
    panel = open_tool(page, 'dragons')
    panel.get_by_label('Stirpe iniziale').select_option('red')
    panel.get_by_label('Età iniziale').select_option('adult')
    button(panel, 'Genera drago').click()
    panel.get_by_label('Nome', exact=True).fill('Drago artificiale D01')
    return panel


def check_dragon_registration(browser, base):
    backend = Backend()
    with context(browser, base, service_workers='block') as ctx:
        page = campaign(ctx, base, backend)
        panel = open_dragon(page)
        registration = button(panel, 'Registra PNG')
        expect(registration).to_be_enabled()
        panel.get_by_label('Aspetto', exact=True).fill('x' * 700)
        expect(registration).to_be_disabled()
        expect(panel.locator('#dragon-notes-count')).to_contain_text('riduci il testo')
        assert backend.writes == 0
        panel.get_by_label('Aspetto', exact=True).fill('Aspetto artificiale D01')
        expect(registration).to_be_enabled()
        registration.click()
        expect(panel.get_by_role('heading', name='Registro PNG')).to_be_visible()
        expect(panel.get_by_label('Nome e cognome')).to_have_value('Drago artificiale D01')
        expect(panel.get_by_label('Razza', exact=True)).to_have_value('Drago rosso')
        expect(panel.get_by_label('Età', exact=True)).to_have_value('Adulto')
        notes = panel.get_by_label('Annotazioni del Master')
        for section in ('Aspetto:', 'Personalità:', 'Indole (allineamento):', 'Motivazioni:', 'Peculiarità:'):
            assert section in notes.input_value()
        assert len(notes.input_value()) <= 700 and backend.writes == 0
        notes.fill(notes.input_value() + '\nConferma artificiale')
        save(panel)
        assert backend.writes == 1
        record = next(iter(backend.entries.values()))
        assert record['name'] == 'Drago artificiale D01' and record['notes'].endswith('Conferma artificiale')


def check_dragon_access_and_conflict(browser, base):
    backend = Backend()
    with context(browser, base, service_workers='block') as ctx:
        page = campaign(ctx, base, backend)
        panel = open_dragon(page)
        registration = button(panel, 'Registra PNG')
        expect(registration).to_be_enabled()
        emit(page, 'revoke')
        expect(registration).to_be_disabled()
        emit(page, 'grant')
        expect(registration).to_be_enabled()
        registration.click()
        expect(panel.get_by_label('Nome e cognome')).to_have_value('Drago artificiale D01')
        backend.document = {'revision': 1, 'mutation': {'kind': 'save', 'id': 'e' * 32},
                            'data': {'entries': {'n011': {'id': 'n011-' + 'e' * 32, 'name': 'Figura artificiale concorrente'}}}}
        button(panel, 'Salva').click()
        expect(panel.get_by_text('Il registro è cambiato in un’altra finestra.', exact=False)).to_be_visible()
        assert backend.writes == 0
        button(panel, 'Rileggi il registro').click()
        expect(panel.get_by_label('Nome e cognome')).to_have_value('Drago artificiale D01')
        expect(button(panel, 'Salva')).to_be_enabled()
        save(panel)
        assert backend.writes == 1 and len(backend.entries) == 2


def check_mobile(browser, base, screens):
    backend = Backend()
    with context(browser, base, viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True,
                 device_scale_factor=1, service_workers='block') as ctx:
        panel = open_register(campaign(ctx, base, backend), touch=True)
        new_npc(panel, 'Figura artificiale mobile', touch=True)
        panel.get_by_label('Ruolo / Professione', exact=True).fill('Ruolo sintetico mobile')
        panel.get_by_label('Annotazioni del Master').fill('Appunto artificiale 16')
        assert panel.evaluate('el => el.scrollWidth <= el.clientWidth')
        assert panel.page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        for control in panel.locator('input:visible, select:visible, textarea:visible, button:visible').all():
            assert control.bounding_box()['height'] >= 44
        screenshot(panel, screens, '03-scheda-mobile')
        button(panel, 'Salva').tap()
        expect(register_list(panel).get_by_role('button', name='Figura artificiale mobile')).to_be_visible()
        screenshot(panel, screens, '04-registro-mobile')
        assert backend.writes == 1


def check_pwa_upgrade(browser):
    candidate = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    with serve_versions() as (base, selected), context(browser, base, service_workers='allow') as ctx:
        selected['revision'] = OLD_COMMIT
        page = ctx.new_page()
        page.goto(base + MASTER + '?preview=1')
        wait_controller(page, MASTER)
        cache_state(page, 'master', MASTER, OLD_CACHE)
        page.reload()
        utility_nav(page).click()
        expect(page.locator('#utility-page').get_by_role('button')).to_have_count(2)
        page.evaluate("caches.open('fixture-unrelated-cache')")
        selected['revision'] = TABLET_COMMIT
        with page.expect_event('load', timeout=15000):
            update(page)
        cache_state(page, 'master', MASTER, TABLET_CACHE, OLD_CACHE)
        expect(button(page.locator('#bottom-nav'), 'Pressione')).to_have_count(1)
        selected['revision'] = candidate
        with page.expect_event('load', timeout=15000):
            update(page)
        cache_state(page, 'master', MASTER, NEW_CACHE, TABLET_CACHE)
        expect(button(page.locator('#bottom-nav'), 'Luoghi')).to_have_count(1)
        expect(button(page.locator('#bottom-nav'), 'Pressione')).to_have_count(0)
        expect(utility_nav(page)).to_have_count(1, timeout=15000)
        panel = open_register(page)
        expect(panel.get_by_text('Accesso P0 al Registro PNG non disponibile.')).to_be_visible()
        assert page.evaluate("caches.has('fixture-unrelated-cache')")
        ctx.set_offline(True)
        names = open_tool(page, 'names')
        button(names, 'Genera nomi').click()
        expect(names_list(names).get_by_role('listitem')).to_have_count(5)
        trauma = open_tool(page, 'trauma')
        calculator_example(trauma)
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('20')
        ctx.set_offline(False)
        selected['revision'] = PROD_COMMIT
        with page.expect_event('load', timeout=15000):
            update(page)
        cache_state(page, 'master', MASTER, PROD_CACHE, NEW_CACHE)
        expect(button(page.locator('#quick-nav'), 'Nomi')).to_have_count(1, timeout=15000)
        expect(utility_nav(page)).to_have_count(0)
        expect(button(page.locator('#bottom-nav'), 'Viaggi e percorsi')).to_be_visible()
        assert page.evaluate("caches.has('fixture-unrelated-cache')")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', required=True, type=Path)
    args = parser.parse_args()
    args.screens.mkdir(parents=True, exist_ok=True)
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        scenarios = {
            'desktop-crud-session-search-and-drafts': lambda: check_crud(browser, base, args.screens),
            'generator-prefill-and-p0-availability': lambda: check_generator(browser, base),
            'backup-validation-cancel-revocation-and-restore': lambda: check_backup(browser, base),
            'two-context-conflicts-and-stable-identifiers': lambda: check_concurrency(browser, base),
            'private-lifecycle-cache-and-offline-continuity': lambda: check_private_lifecycle(browser, base),
            'android-emulated-touch-and-layout': lambda: check_mobile(browser, base, args.screens),
            'pwa-upgrade-offline-and-rollback': lambda: check_pwa_upgrade(browser),
            'dragon-prefill-length-and-explicit-save': lambda: check_dragon_registration(browser, base),
            'dragon-p0-revocation-and-conflict': lambda: check_dragon_access_and_conflict(browser, base),
        }
        for label, run in scenarios.items():
            run()
            print(f'PASS | {label}', flush=True)
        print(json.dumps({'PASS': len(scenarios), 'FAIL': 0, 'SKIPPED': 0, 'BLOCKED': 0}))
        browser.close()


if __name__ == '__main__':
    main()
