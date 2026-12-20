"""Qualify Utility in the Master shell with loopback-only synthetic browser fixtures."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from test_browser import MASTER, open_master_menu, serve
from test_travel_pwa_release import cache_state, serve as serve_versions, update, wait_controller
from test_travel_ui import context, screenshot

TOOLS = {'names': 'Generatore di nomi', 'trauma': 'Calcolatore Trauma', 'dragons': 'Generatore draconico'}
ASSETS = ('utility-panel.mjs', 'name-data.mjs', 'name-generator.mjs', 'trauma-calculator.mjs',
          'dragon-data.mjs', 'dragon-generator.mjs')
ADAPTER = """
import { apply, initialState } from '../../alpha-020-b06d2-rc/js/session-domain.js';

export async function connect(onSession, onState, onConnection, onError, onPrivate) {
    const state = {
        campaign: { ...initialState(), revision: 1 },
        archive: { title: 'Archivio artificiale' },
        calendar: { day: 16 },
        characters: { example: { injuries: 2, stress: 4, load: 3 } },
        writes: [],
    };
    const rejectWrite = async () => {
        state.writes.push('mutation');
        throw new Error('Unexpected Firebase write through the Utility interface');
    };
    const expose = () => onState(structuredClone(state.campaign));
    globalThis.utilitySnapshot = () => structuredClone(state);
    window.addEventListener('utility-test-login', () => {
        onSession(true, { read: async () => null, watch: () => () => {}, update: rejectWrite }, rejectWrite);
        expose();
        onConnection(true);
        onPrivate({ ready: () => true, read: async () => null, watch: () => () => {}, update: rejectWrite });
    });
    window.addEventListener('utility-test-session', () => {
        const ids = ['fixture-a', 'fixture-c', 'fixture-f', 'fixture-h', 'fixture-k'];
        let campaign = initialState();
        for (const [index, id] of ids.entries()) {
            campaign = apply(campaign, { type: 'ADD_PLAYER', id, name: 'Figura artificiale ' + (index + 2) });
        }
        const lobby = { id: 'utility-fixture-session', at: Date.now() };
        campaign = apply(campaign, { type: 'OPEN_LOBBY', title: 'Sessione Utility sintetica', ...lobby });
        campaign = apply(campaign, { type: 'ATTENDANCE', id: lobby.id, present: ids });
        campaign = apply(campaign, { type: 'START', ...lobby });
        state.campaign = { ...campaign, revision: 2 };
        expose();
    });
    return { now: () => Date.now(), submit: rejectWrite, restore: rejectWrite, logout: async () => onSession(false) };
}
"""


def button(root, name):
    return root.get_by_role('button', name=name, exact=True)


def utility_nav(page):
    return page.locator('#quick-nav').get_by_role('button', name='Utility', exact=True, include_hidden=True)


def open_tool(page, key, *, touch=False):
    open_master_menu(page, touch=touch)
    navigation = utility_nav(page)
    (navigation.tap if touch else navigation.click)()
    expect(navigation).to_have_attribute('aria-current', 'page')
    menu = page.locator('#utility-page')
    expect(menu.get_by_role('heading', name='Utility')).to_be_visible()
    control = menu.get_by_role('button', name=TOOLS[key])
    (control.tap if touch else control.click)()
    expect(menu.get_by_role('heading', name=TOOLS[key])).to_be_visible()
    expect(navigation).to_have_attribute('aria-current', 'page')
    return menu


def preview(ctx, base):
    page = ctx.new_page()
    page.goto(base + MASTER + '?preview=1')
    expect(utility_nav(page)).to_have_count(1)
    return page


def synthetic_campaign(ctx, base):
    ctx.route(base + MASTER + 'js/environment.js', lambda route: route.fulfill(
        content_type='text/javascript', body="export const resolveEnvironment=()=> 'campaign';"))
    ctx.route(base + MASTER + 'js/candidate-cloud.js', lambda route: route.fulfill(
        content_type='text/javascript', body=ADAPTER))
    page = ctx.new_page()
    page.goto(base + MASTER)
    expect(button(page, 'Accedi')).to_be_enabled()
    return page


def set_vitals(panel, hp='40', damage='22'):
    panel.get_by_label('PF massimi del bersaglio', exact=True).fill(hp)
    panel.get_by_label('Danno effettivo subito', exact=True).fill(damage)


def calculator_example(panel):
    set_vitals(panel)
    panel.get_by_label('Modificatore di Forza', exact=True).fill('3')
    panel.get_by_role('checkbox', name='Critico confermato', exact=True).check()


def metric(panel, label):
    return panel.get_by_text(label, exact=True).locator('xpath=following-sibling::dd')


def names_list(panel):
    return panel.get_by_role('list', name='Nomi proposti')


def check_access(browser, base):
    with context(browser, base, service_workers='block') as ctx:
        page = synthetic_campaign(ctx, base)
        expect(page.locator('#login')).to_be_visible()
        expect(page.locator('#workspace')).to_be_hidden()
        expect(utility_nav(page)).to_have_count(0)
        page.evaluate("window.dispatchEvent(new Event('utility-test-login'))")
        expect(page.locator('#workspace')).to_be_visible()
        names = open_tool(page, 'names')
        expect(names.get_by_role('button', name='Genera nomi', exact=True)).to_be_visible()
        button(page, '← Utility').click()
        menu = page.locator('#utility-page')
        expect(menu.get_by_role('button')).to_have_count(3)
        for label in TOOLS.values():
            expect(menu.get_by_role('button', name=label)).to_be_visible()
        expect(menu.get_by_role('button', name='Registro PNG')).to_have_count(0)
        expect(button(page.locator('#bottom-nav'), 'PNG')).to_be_visible()
        search = page.get_by_role('searchbox', name='Cerca un modulo')
        search.fill('Calcolatore Trauma')
        search.press('Enter')
        expect(page.get_by_role('heading', name=TOOLS['trauma'])).to_be_visible()
        expect(button(page.locator('#quick-nav'), 'DM Screen')).to_be_visible()
        expect(button(page.locator('#bottom-nav'), 'Viaggi e percorsi')).to_be_visible()
        page.locator('#logout').click()
        expect(page.locator('#login')).to_be_visible()
        expect(page.locator('#utility-page')).to_have_count(0)


def check_names(browser, base, screens):
    with context(browser, base, viewport={'width': 1280, 'height': 1000}, service_workers='block',
                 permissions=['clipboard-read', 'clipboard-write']) as ctx:
        page = preview(ctx, base)
        page.evaluate("""() => {
            let seed = 193;
            Math.random = () => ((seed = (seed * 43 + 29) % 4093) / 4093);
        }""")
        panel = open_tool(page, 'names')
        race = panel.get_by_label('Razza', exact=True)
        expect(race.locator('option')).to_have_text(['Umano', 'Elfo', 'Mezzelfo', 'Nano', 'Gnomo', 'Halfling', 'Mezzorco'])
        race.select_option('dwarf')
        panel.get_by_label('Sesso', exact=True).select_option('female')
        panel.get_by_label('Fascia d’età', exact=True).select_option('elder')
        button(panel, 'Genera nomi').click()
        items = names_list(panel).locator('li span')
        expect(items).to_have_count(5)
        first = items.all_text_contents()
        assert len(set(first)) == 5 and all(' ' in name for name in first)
        screenshot(panel, screens, '01-generatore-desktop')
        button(panel, 'Copia ' + first[0]).click()
        expect(panel.get_by_role('status')).to_have_text('Copiato: ' + first[0])
        assert page.evaluate('navigator.clipboard.readText()') == first[0]
        panel.get_by_label('Cognome', exact=True).select_option('excluded')
        button(panel, 'Rigenera nomi').click()
        next_names = items.all_text_contents()
        assert len(set(next_names)) == 5 and all(' ' not in name for name in next_names)
        button(panel, 'Rigenera nomi').click()
        assert items.all_text_contents() != next_names
        button(panel, 'Azzera generatore').click()
        expect(names_list(panel)).to_be_hidden()
        expect(race).to_have_value('human')
        expect(race).to_be_focused()
        expect(panel.get_by_label('Sesso', exact=True)).to_have_value('random')
        expect(panel.get_by_label('Fascia d’età', exact=True)).to_have_value('random')
        expect(panel.get_by_label('Cognome', exact=True)).to_have_value('included')


def check_trauma(browser, base, screens):
    with context(browser, base, viewport={'width': 1280, 'height': 1000}, service_workers='block') as ctx:
        panel = open_tool(preview(ctx, base), 'trauma')
        hp = panel.get_by_label('PF massimi del bersaglio', exact=True)
        hp.fill('-1')
        expect(hp).to_have_attribute('aria-invalid', 'true')
        expect(panel.get_by_text('Inserisci un numero intero di PF massimi maggiore di zero.')).to_be_visible()
        calculator_example(panel)
        expect(metric(panel, 'Soglia di Trauma')).to_have_text('20')
        expect(metric(panel, 'Danno effettivo')).to_have_text('22')
        expect(metric(panel, 'CD base')).to_have_text('18')
        expect(metric(panel, 'Modificatore CD')).to_have_text('+2')
        expect(metric(panel, 'CD Tempra finale')).to_have_text('20')
        expect(panel.get_by_text('Tiro salvezza su Tempra richiesto', exact=True)).to_be_visible()
        expect(panel.get_by_text('Un solo TS.', exact=False)).to_contain_text('Nessun danno aggiuntivo ai PF.')
        screenshot(panel, screens, '02-trauma-desktop')

        panel.get_by_role('checkbox', name='Bersaglio immune ai critici').check()
        expect(metric(panel, 'CD Tempra finale')).to_have_text('18')
        panel.get_by_role('checkbox', name='Danno non letale').check()
        expect(panel.get_by_text('Nessun tiro salvezza su Tempra', exact=True)).to_be_visible()
        panel.get_by_role('checkbox', name='Effetto che impone esplicitamente il rischio di Ferita').check()
        expect(panel.get_by_text('Effetto con rischio esplicito di Ferita', exact=True)).to_be_visible()
        source = panel.get_by_label('Fonte del danno', exact=True)
        source.select_option('ranged')
        expect(panel.get_by_label('Modificatore di Forza', exact=True)).to_be_hidden()
        dexterity = panel.get_by_label('Modificatore di Destrezza', exact=True)
        expect(dexterity).to_have_attribute('aria-invalid', 'true')
        dexterity.fill('-4')
        expect(metric(panel, 'CD Tempra finale')).to_have_text('11')
        source.select_option('spellSave')
        panel.get_by_label('CD dell’incantesimo', exact=True).fill('13.25')
        expect(metric(panel, 'CD Tempra finale')).to_have_text('13,25')
        source.select_option('spellNoSave')
        panel.get_by_label('Livello dell’incantesimo', exact=True).fill('0')
        panel.get_by_label('Modificatore della caratteristica di lancio', exact=True).fill('-2')
        expect(metric(panel, 'CD Tempra finale')).to_have_text('8')
        source.select_option('effect')
        panel.get_by_label('CD dell’effetto o stabilita dal Master').fill('24')
        expect(metric(panel, 'CD Tempra finale')).to_have_text('24')

        button(panel, 'Azzera calcolatore').click()
        expect(hp).to_have_value('')
        expect(hp).to_be_focused()
        expect(panel.get_by_label('Danno effettivo subito')).to_have_value('')
        expect(source).to_have_value('melee')
        expect(panel.get_by_label('Modificatore di Forza')).to_have_value('')
        for flag in panel.get_by_role('checkbox').all():
            expect(flag).not_to_be_checked()
        expect(metric(panel, 'CD Tempra finale')).to_have_text('—')
        calculator_example(panel)
        expect(metric(panel, 'CD Tempra finale')).to_have_text('20')


def check_isolation(browser, base):
    with context(browser, base, service_workers='block') as ctx:
        page = synthetic_campaign(ctx, base)
        requests = []
        sockets = []
        page.on('request', lambda request: requests.append((urlsplit(request.url), request.method)))
        page.on('websocket', lambda socket: sockets.append(urlsplit(socket.url).hostname))
        page.evaluate("window.dispatchEvent(new Event('utility-test-login'))")
        trauma = open_tool(page, 'trauma')
        calculator_example(trauma)

        page.evaluate("window.dispatchEvent(new Event('utility-test-session'))")
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('20')
        button(page.locator('#bottom-nav'), 'Home').click()
        expect(page.get_by_text('Sessione Utility sintetica', exact=True)).to_be_visible()
        snapshot_js = """() => ({
            model: utilitySnapshot(), local: {...localStorage}, session: {...sessionStorage},
        })"""
        before = page.evaluate(snapshot_js)
        assert before['model']['campaign']['current']['state'] == 'active'
        count = len(requests)
        names = open_tool(page, 'names')
        button(names, 'Genera nomi').click()
        expect(names_list(names).get_by_role('listitem')).to_have_count(5)
        button(names, 'Rigenera nomi').click()
        button(names, 'Azzera generatore').click()
        trauma = open_tool(page, 'trauma')
        calculator_example(trauma)
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('20')
        button(trauma, 'Azzera calcolatore').click()
        after = page.evaluate(snapshot_js)
        assert after == before and not after['model']['writes'] and not sockets
        assert all(method == 'GET' and url.hostname == '127.0.0.1' and
                   url.path.startswith(MASTER + 'js/') and url.path.endswith('.mjs')
                   for url, method in requests[count:])


def check_mobile(browser, base, screens):
    with context(browser, base, viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True,
                 device_scale_factor=1, service_workers='block') as ctx:
        page = preview(ctx, base)
        names = open_tool(page, 'names', touch=True)
        button(names, 'Genera nomi').tap()
        expect(names_list(names).get_by_role('listitem')).to_have_count(5)
        screenshot(names, screens, '03-generatore-mobile')
        trauma = open_tool(page, 'trauma', touch=True)
        calculator_example(trauma)
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('20')
        screenshot(trauma, screens, '04-trauma-mobile')
        for key in ('trauma', 'names'):
            panel = open_tool(page, key, touch=True)
            assert panel.evaluate('el => el.scrollWidth <= el.clientWidth')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            for control in panel.locator('button:visible, select:visible, input[type=number]:visible, .utility-check').all():
                assert control.bounding_box()['height'] >= 44


def check_offline(browser, base):
    with context(browser, base, service_workers='allow', permissions=['clipboard-read', 'clipboard-write']) as ctx:
        page = ctx.new_page()
        served = {}
        page.on('response', lambda response: served.update({response.url: response.from_service_worker}))
        page.goto(base + MASTER + '?preview=1')
        page.evaluate('navigator.serviceWorker.ready')
        page.wait_for_function('Boolean(navigator.serviceWorker.controller)')
        urls = [base + MASTER + 'js/' + asset for asset in ASSETS]
        assert all(url not in served for url in urls)
        assert page.evaluate('async urls => (await Promise.all(urls.map(url => caches.match(url)))).every(Boolean)', urls)
        ctx.set_offline(True)
        names = open_tool(page, 'names')
        button(names, 'Genera nomi').click()
        expect(names_list(names).get_by_role('listitem')).to_have_count(5)
        first = names_list(names).locator('li span').first.inner_text()
        button(names, 'Copia ' + first).click()
        expect(names.get_by_role('status')).to_have_text('Copiato: ' + first)
        trauma = open_tool(page, 'trauma')
        calculator_example(trauma)
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('20')
        button(trauma, 'Azzera calcolatore').click()
        expect(metric(trauma, 'CD Tempra finale')).to_have_text('—')
        dragon = open_tool(page, 'dragons')
        button(dragon, 'Genera drago').click()
        expect(dragon.get_by_label('Nome', exact=True)).not_to_have_value('')
        expect(button(dragon, 'Registra PNG')).to_be_disabled()
        assert all(served.get(url) is True for url in urls)


def check_dragon_ui(browser, base, screens):
    with context(browser, base, service_workers='allow', viewport={'width': 800, 'height': 1280}) as ctx:
        page = preview(ctx, base)
        page.wait_for_function('Boolean(navigator.serviceWorker.controller)')
        ctx.set_offline(True)
        page.evaluate("() => { let seed=71; Math.random=()=>((seed=(seed*43+29)%4093)/4093); }")
        panel = open_tool(page, 'dragons')
        panel.get_by_label('Stirpe iniziale').select_option('red')
        panel.get_by_label('Età iniziale').select_option('adult')
        button(panel, 'Genera drago').click()
        labels = ('Nome', 'Stirpe', 'Età', 'Aspetto', 'Personalità', 'Indole (allineamento)',
                  'Motivazioni', 'Peculiarità')
        fields = {label: panel.get_by_label(label, exact=True) for label in labels}
        expect(fields['Stirpe']).to_have_value('red')
        expect(fields['Età']).to_have_value('adult')
        fields['Nome'].fill('Nome artificiale D01')
        fields['Aspetto'].fill('Aspetto artificiale D01')
        for label in labels:
            before = {name: control.input_value() for name, control in fields.items()}
            button(panel, 'Rigenera ' + label.lower()).click()
            after = {name: control.input_value() for name, control in fields.items()}
            assert after[label] != before[label]
            assert {name: value for name, value in after.items() if name != label} == {
                name: value for name, value in before.items() if name != label}
        button(panel, 'Rigenera drago').click()
        expect(fields['Stirpe']).to_have_value('red')
        expect(fields['Età']).to_have_value('adult')
        expect(panel.locator('#dragon-notes-count')).to_contain_text('/700')
        expect(button(panel, 'Registra PNG')).to_be_disabled()
        screenshot(panel, screens, '05-drago-tablet-portrait')
        page.set_viewport_size({'width': 1280, 'height': 800})
        assert panel.evaluate('el => el.scrollWidth <= el.clientWidth')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        screenshot(panel, screens, '06-drago-tablet-landscape')


def check_wip_visibility(browser, base):
    modules = [
        {'id': 'spells', 'name': 'Incantesimi (WIP)', 'icon': 'spark', 'version': '0.5.0',
         'description': 'Consultazione degli incantesimi in roadmap.'},
        {'id': 'treasure', 'name': 'Tesori (WIP)', 'icon': 'chest', 'version': '0.7.0',
         'description': 'Generazione dei tesori e gestione delle ricompense in roadmap.'},
    ]
    for profile in ('staging', 'staging-fixture', 'definitive', 'local-emulator', 'production'):
        with context(browser, base, service_workers='block') as ctx:
            # Exercise the actual navigation contract with artificial projected metadata.
            # Even an accidental WIP property is refused by the non-staging UI.
            body = ('export const DEPLOYMENT=Object.freeze(' + json.dumps({'name': profile, 'wipModules': modules})
                    + '); export function resolveDeployment(){return "preview";}')
            ctx.route(base + '/player-050-rules-rc/deployment.mjs',
                      lambda route: route.fulfill(content_type='application/javascript', body=body))
            page = preview(ctx, base)
            allowed = profile in {'staging', 'staging-fixture'}
            for module in modules:
                slug, name = module['id'], module['name']
                open_master_menu(page)
                nav = page.locator('#quick-nav').locator(f'button[data-open={slug}]')
                expect(nav).to_have_count(1 if allowed else 0)
                search = page.locator('#search')
                search.fill(name.split(' (')[0])
                found = page.locator('#search-results').locator(f'button[data-open={slug}]')
                expect(found).to_have_count(1 if allowed else 0)
                if allowed:
                    found.click()
                    expect(page.get_by_role('heading', name=name, exact=True)).to_be_visible()
                else:
                    previous = page.locator('#page').inner_text()
                    page.evaluate("""slug => {
                        const link = document.createElement('button');
                        link.dataset.open = slug;
                        document.getElementById('page').append(link);
                        link.click(); link.remove();
                    }""", slug)
                    assert page.locator('#page').inner_text() == previous
                    expect(page.get_by_role('heading', name=name, exact=True)).to_have_count(0)


def check_pwa_upgrade(browser):
    baseline = 'ea8169d3ef58b84523ed7ba6991ae071dc14fce8'
    candidate = 'dac1e4557177d2745139678d013f966cb9f924c2'
    old_cache, new_cache = 'p0-2-travel-060-rc', 'p0-2-utility-m010-1'
    with serve_versions() as (base, selected), context(browser, base, service_workers='allow') as ctx:
        selected['revision'] = baseline
        page = ctx.new_page()
        page.goto(base + MASTER + '?preview=1')
        wait_controller(page, MASTER)
        cache_state(page, 'master', MASTER, old_cache)
        page.reload()
        expect(button(page.locator('#quick-nav'), 'Nomi')).to_be_visible()
        page.evaluate("caches.open('fixture-unrelated-cache')")

        selected['revision'] = candidate
        update(page)
        expect(utility_nav(page)).to_have_count(1, timeout=15000)
        cache_state(page, 'master', MASTER, new_cache, old_cache)
        expect(button(page.locator('#bottom-nav'), 'Viaggi e percorsi')).to_be_visible()
        expect(open_tool(page, 'names').get_by_role('button', name='Genera nomi')).to_be_visible()

        selected['revision'] = baseline
        update(page)
        expect(button(page.locator('#quick-nav'), 'Nomi')).to_have_count(1, timeout=15000)
        expect(utility_nav(page)).to_have_count(0)
        cache_state(page, 'master', MASTER, old_cache, new_cache)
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
            'master-navigation-and-authorization': lambda: check_access(browser, base),
            'generator-filters-copy-and-reset': lambda: check_names(browser, base, args.screens),
            'trauma-validation-and-reset': lambda: check_trauma(browser, base, args.screens),
            'active-session-and-state-isolation': lambda: check_isolation(browser, base),
            'mobile-touch-and-layout': lambda: check_mobile(browser, base, args.screens),
            'offline-first-access-and-service-worker': lambda: check_offline(browser, base),
            'pwa-upgrade-and-rollback': lambda: check_pwa_upgrade(browser),
            'dragon-generation-edit-reroll-offline': lambda: check_dragon_ui(browser, base, args.screens),
            'staging-only-wip-navigation-search-direct': lambda: check_wip_visibility(browser, base),
        }
        for label, run in scenarios.items():
            run()
            print(f'PASS | {label}', flush=True)
        print(json.dumps({'PASS': len(scenarios), 'FAIL': 0, 'SKIPPED': 0, 'BLOCKED': 0}))
        browser.close()


if __name__ == '__main__':
    main()