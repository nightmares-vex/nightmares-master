"""Exercise the Master travel module with loopback-only browser fixtures."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from test_browser import MASTER, open_master_menu, serve


EXPECTED_LOCATIONS = [
    'Alabastra', 'Conca di Darsen', 'Crestwood', 'Isola della Deriva', 'Meridien',
    'Passo del Colle Reciso', 'Ponte di Kelm', 'Posta di Orsen', 'Sacra delle Origini',
    'Stazione Centrale', 'Stazione Est', 'Stazione Ovest', 'Torre della Veglia', 'Vhalmere',
]
TRAVEL_ASSETS = ('travel-panel.mjs', 'travel-data.mjs', 'travel-domain.mjs')
ADAPTER = """
import { apply, initialState } from '../../alpha-020-b06d2-rc/js/session-domain.js';

export const connect = async (session, receive, connection, error, access) => {
    const fixtures = {
        campaign: { ...initialState(), revision: 1 },
        archive: { sample: 'Archivio sintetico' },
        calendar: { day: 7 },
        characters: { example: { injuries: 3, stress: 2, load: 5 } },
        pressure: { value: 11 },
        writes: [],
    };
    const rejectWrite = async () => {
        fixtures.writes.push('write');
        throw new Error('Unexpected write during travel simulation');
    };
    const cloud = {
        ready: () => true,
        read: async () => null,
        watch: () => () => {},
        update: rejectWrite,
    };
    globalThis.travelQaSnapshot = () => structuredClone(fixtures);
    window.addEventListener('travel-qa-session', () => {
        const ids = Array.from({ length: 6 }, (_, index) => 'fixture-' + index);
        const id = 'fixture-session';
        const at = Date.now();
        let state = initialState();
        for (const [index, playerId] of ids.entries()) {
            state = apply(state, { type: 'ADD_PLAYER', id: playerId, name: 'Figura di prova ' + index });
        }
        state = apply(state, { type: 'OPEN_LOBBY', id, title: 'Sessione di prova', at });
        state = apply(state, { type: 'ATTENDANCE', id, present: ids });
        fixtures.campaign = { ...apply(state, { type: 'START', id, at }), revision: 2 };
        receive(structuredClone(fixtures.campaign));
    });
    session(true);
    receive(structuredClone(fixtures.campaign));
    connection(true);
    access(cloud);
    return { now: () => Date.now(), submit: rejectWrite, restore: rejectWrite, logout: async () => session(false) };
};
"""


def context(browser, base, **kwargs):
    browser_context = browser.new_context(**kwargs)
    browser_context.route('**/*', lambda route:
                          route.continue_() if route.request.url.startswith(base + '/') else route.abort())
    return browser_context


def control(panel, label):
    return panel.get_by_role('button', name=label, exact=True)


def open_travel(page, touch=False):
    open_master_menu(page, touch=touch)
    navigation = page.locator('#bottom-nav').get_by_role('button', name='Viaggi e percorsi', exact=True, include_hidden=True)
    (navigation.tap if touch else navigation.click)()
    panel = page.locator('#travel-panel')
    expect(panel.get_by_role('heading', name='Viaggi e percorsi')).to_be_visible()
    expect(navigation).to_have_attribute('aria-current', 'page')
    return panel


def travel_route(panel, origin, destination):
    panel.get_by_label('Partenza', exact=True).select_option(origin)
    panel.get_by_label('Destinazione', exact=True).select_option(destination)
    return panel.get_by_role('region', name='Risultato itinerario')


def add_waypoint(panel, index, location):
    control(panel, 'Aggiungi tappa').click()
    panel.get_by_label(f'Tappa {index}', exact=True).select_option(location)


def reset(panel):
    control(panel, 'Azzera simulazione').click()


def screenshot(panel, directory, name):
    panel.screenshot(path=directory / (name + '.png'), animations='disabled',
                     style='#bottom-nav{visibility:hidden}')


def desktop(browser, base, screens):
    ctx = context(browser, base, viewport={'width': 1280, 'height': 1050}, service_workers='block')
    page = ctx.new_page()
    page.goto(base + MASTER)
    expect(page.locator('#login')).to_be_visible()
    expect(page.locator('#bottom-nav')).to_be_hidden()
    ctx.route(base + MASTER + 'js/environment.js', lambda route: route.fulfill(
        content_type='text/javascript', body="export const resolveEnvironment=()=> 'campaign';"))
    ctx.route(base + MASTER + 'js/candidate-cloud.js', lambda route: route.fulfill(
        content_type='text/javascript', body=ADAPTER))
    external = []
    changes = []
    page.on('request', lambda request: external.append(request.url) if not request.url.startswith(base + '/') else None)
    page.on('request', lambda request: changes.append(request.method) if request.method not in ('GET', 'HEAD') else None)
    page.goto(base + MASTER)
    panel = open_travel(page)

    for label in ('Partenza', 'Destinazione'):
        options = panel.get_by_label(label, exact=True).locator('option')
        expect(options).to_have_text(['Scegli località', *EXPECTED_LOCATIONS])
    expect(panel.get_by_role('radio', name='A piedi · 30 km/giorno')).to_be_checked()
    expect(panel.get_by_text('Scegli partenza e destinazione.')).to_be_visible()
    expect(panel.get_by_role('region', name='Risultato itinerario', include_hidden=True)).to_be_hidden()
    screenshot(panel, screens, '01-iniziale')

    result = travel_route(panel, 'crestwood', 'conca-di-darsen')
    expect(result.locator('.travel-figures')).to_contain_text('60 km')
    expect(result.locator('.travel-figures')).to_contain_text('2 giorni di viaggio')
    screenshot(panel, screens, '02-ordinario')
    for mode, duration in (('A cavallo', '1,2'), ('Carro', '2,4'), ('Carovana', '3')):
        panel.get_by_role('radio', name=mode).check()
        expect(result.locator('.travel-figures')).to_contain_text(duration + ' giorni di viaggio')
    panel.get_by_role('radio', name='Personalizzata').check()
    custom = panel.get_by_role('spinbutton', name='Percorrenza personalizzata (km/giorno)')
    for value in ('40', '0', '-8', ''):
        custom.fill(value)
        if value == '40':
            expect(result.locator('.travel-figures')).to_contain_text('1,5 giorni di viaggio')
        else:
            expect(result).to_be_hidden()
            expect(custom).to_have_attribute('aria-invalid', 'true')
    custom.press_sequentially('abc')
    expect(custom).to_have_value('')
    expect(panel.get_by_text('Inserisci una percorrenza in km/giorno maggiore di zero.')).to_be_visible()

    page.evaluate("window.dispatchEvent(new Event('travel-qa-session'))")
    expect(custom).to_be_focused()
    page.locator('#bottom-nav').get_by_role('button', name='Home', exact=True).click()
    expect(page.get_by_text('Sessione di prova')).to_be_visible()
    panel = open_travel(page)
    snapshot = page.evaluate("() => [travelQaSnapshot(), {...localStorage}, {...sessionStorage}]")

    result = travel_route(panel, 'crestwood', 'alabastra')
    expect(result.locator('.travel-figures')).to_contain_text('700 km')
    expect(result.locator('.travel-figures')).to_contain_text('20,67 giorni di viaggio')
    expect(result.locator('.travel-figures')).to_contain_text('6 ore di monorotaia')
    expect(result.locator('.travel-distance-labels')).to_contain_text('Terrestre · 620 km')
    expect(result.locator('.travel-distance-labels')).to_contain_text('Monorotaia · 80 km')
    summary = result.locator('summary')
    summary.click()
    expect(result.locator('.travel-itinerary')).to_be_hidden()
    screenshot(panel, screens, '03-misto')
    summary.press('Enter')
    expect(result.locator('.travel-itinerary strong')).to_have_text([
        'Crestwood', 'Stazione Ovest', 'Stazione Centrale', 'Stazione Est', 'Alabastra'])
    expect(result.locator('.travel-monorail')).to_contain_text(
        '80 km · 5 ore di movimento · 1 ora di sosta tecnica · 6 ore complessive')
    expect(result.locator('.travel-stop')).to_have_text('Sosta tecnica · 1 ora')
    screenshot(panel, screens, '04-monorotaia')
    add_waypoint(panel, 1, 'stazione-centrale')
    expect(result.locator('.travel-stop')).to_have_count(1)
    control(panel, 'Inverti partenza, destinazione e tappe').click()
    expect(result.locator('.travel-itinerary strong')).to_have_text([
        'Alabastra', 'Stazione Est', 'Stazione Centrale', 'Stazione Ovest', 'Crestwood'])
    reset(panel)
    result = travel_route(panel, 'stazione-ovest', 'stazione-centrale')
    expect(result.locator('.travel-figures')).to_contain_text('40 km')
    expect(result.locator('.travel-figures')).to_contain_text('2 ore e 30 minuti di monorotaia')
    expect(result.locator('.travel-stop')).to_have_count(0)
    panel.get_by_role('radio', name='Carovana').check()
    expect(result.locator('.travel-figures')).to_contain_text('2 ore e 30 minuti di monorotaia')

    reset(panel)
    result = travel_route(panel, 'crestwood', 'alabastra')
    add_waypoint(panel, 1, 'vhalmere')
    add_waypoint(panel, 2, 'posta-di-orsen')
    waypoint = panel.get_by_label('Tappa 2', exact=True)
    waypoint.select_option('ponte-di-kelm')
    expect(result.locator('.travel-manual')).to_have_count(2)
    control(panel, 'Sposta tappa 2 in alto').click()
    expect(panel.get_by_label('Tappa 1', exact=True)).to_have_value('ponte-di-kelm')
    expect(panel.get_by_label('Tappa 2', exact=True)).to_have_value('vhalmere')
    expect(result.locator('.travel-step').filter(has_text='Tappa manuale').locator('strong')).to_have_text(
        ['Ponte di Kelm', 'Vhalmere'])
    screenshot(panel, screens, '05-tappe')
    control(panel, 'Inverti partenza, destinazione e tappe').click()
    expect(panel.get_by_label('Partenza', exact=True)).to_have_value('alabastra')
    expect(panel.get_by_label('Destinazione', exact=True)).to_have_value('crestwood')
    expect(panel.get_by_label('Tappa 1', exact=True)).to_have_value('vhalmere')
    expect(panel.get_by_label('Tappa 2', exact=True)).to_have_value('ponte-di-kelm')
    control(panel, 'Rimuovi tappa 1').click()
    expect(panel.get_by_label('Tappa 1', exact=True)).to_have_value('ponte-di-kelm')
    control(panel, 'Elimina tutte le tappe').click()
    expect(panel.locator('.travel-waypoints select')).to_have_count(0)

    reset(panel)
    result = travel_route(panel, 'crestwood', 'meridien')
    expect(result.locator('.travel-restriction')).to_contain_text('Sacra delle Origini')
    expect(result.locator('.travel-restriction')).to_contain_text('Il ritorno deve passare dallo stesso accesso.')
    add_waypoint(panel, 1, 'torre-della-veglia')
    expect(result.locator('.travel-restriction')).to_contain_text('Torre della Veglia')
    control(panel, 'Inverti partenza, destinazione e tappe').click()
    previous = panel.get_by_label('Da quale accesso avete raggiunto Meridien?', exact=True)
    expect(previous).to_have_value('')
    expect(previous.locator('option')).to_have_text([
        'Scegli l’accesso precedente', 'Sacra delle Origini', 'Torre della Veglia'])
    expect(result).to_be_hidden()
    screenshot(panel, screens, '06-accesso-meridien')
    previous.select_option('torre-della-veglia')
    expect(result.locator('.travel-itinerary strong').nth(1)).to_have_text('Torre della Veglia')
    previous.select_option('sacra-delle-origini')
    expect(result.locator('.travel-itinerary strong').nth(1)).to_have_text('Sacra delle Origini')
    panel.get_by_label('Partenza', exact=True).select_option('crestwood')
    expect(previous).to_be_hidden()
    panel.get_by_label('Partenza', exact=True).select_option('meridien')
    expect(previous).to_have_value('')

    reset(panel)
    result = travel_route(panel, 'crestwood', 'torre-della-veglia')
    add_waypoint(panel, 1, 'sacra-delle-origini')
    add_waypoint(panel, 2, 'meridien')
    expect(result).to_be_hidden()
    expect(panel.get_by_text('Meridien non può essere utilizzata come luogo di transito.', exact=False)).to_be_visible()
    screenshot(panel, screens, '07-itinerario-vietato')
    panel.get_by_label('Destinazione', exact=True).select_option('sacra-delle-origini')
    expect(result.locator('.travel-figures')).to_contain_text('950 km')

    reset(panel)
    result = travel_route(panel, 'crestwood', 'crestwood')
    expect(result.locator('.travel-figures')).to_contain_text('0 km')
    add_waypoint(panel, 1, 'conca-di-darsen')
    expect(result.locator('.travel-figures')).to_contain_text('120 km')
    panel.get_by_label('Destinazione', exact=True).select_option('')
    expect(result).to_be_hidden()
    reset(panel)
    result = travel_route(panel, 'crestwood', 'conca-di-darsen')
    expect(result.locator('.travel-figures')).to_contain_text('2 giorni di viaggio')
    assert snapshot == page.evaluate("() => [travelQaSnapshot(), {...localStorage}, {...sessionStorage}]")
    assert not external and not changes
    control(panel, 'Azzera simulazione').click()
    expect(panel.get_by_label('Partenza', exact=True)).to_have_value('')
    expect(panel.get_by_label('Destinazione', exact=True)).to_have_value('')
    expect(panel.locator('.travel-waypoints select')).to_have_count(0)
    expect(result).to_be_hidden()
    ctx.close()
    return {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16}


def mobile(browser, base, screens):
    ctx = context(browser, base, viewport={'width': 360, 'height': 790}, has_touch=True, is_mobile=True,
                  service_workers='block')
    page = ctx.new_page()
    page.goto(base + MASTER + '?preview=1')
    panel = open_travel(page, touch=True)
    result = travel_route(panel, 'crestwood', 'alabastra')
    control(panel, 'Aggiungi tappa').tap()
    panel.get_by_label('Tappa 1', exact=True).select_option('stazione-centrale')
    panel.get_by_role('radio', name='Personalizzata').tap()
    panel.get_by_role('spinbutton').fill('40')
    expect(result.locator('.travel-figures')).to_contain_text('15,5 giorni di viaggio')
    assert panel.evaluate('el => el.scrollWidth <= el.clientWidth')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    for selector in ('.travel-endpoints select', '.travel-waypoints button', 'input[type=number]'):
        for target in panel.locator(selector).all():
            assert target.bounding_box()['height'] >= 44
    screenshot(panel, screens, '08-mobile')
    control(panel, 'Rimuovi tappa 1').tap()
    expect(panel.get_by_label('Tappa 1', exact=True)).to_have_count(0)
    ctx.close()
    return {13}


def offline(browser, base):
    ctx = context(browser, base, service_workers='allow')
    page = ctx.new_page()
    served = {}
    page.on('response', lambda response: served.update({response.url: response.from_service_worker}))
    page.goto(base + MASTER + '?preview=1')
    page.evaluate('navigator.serviceWorker.ready')
    page.wait_for_function('Boolean(navigator.serviceWorker.controller)')
    urls = [base + MASTER + 'js/' + asset for asset in TRAVEL_ASSETS]
    assert all(url not in served for url in urls), 'Travel modules loaded before their first use'
    assert page.evaluate('async urls => (await Promise.all(urls.map(url => caches.match(url)))).every(Boolean)', urls)
    ctx.set_offline(True)
    panel = open_travel(page)
    result = travel_route(panel, 'crestwood', 'alabastra')
    expect(result.locator('.travel-figures')).to_contain_text('700 km')
    assert all(served.get(url) is True for url in urls), 'Travel modules were not served by the Master service worker'
    ctx.close()
    return {14}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', required=True, type=Path)
    args = parser.parse_args()
    args.screens.mkdir(parents=True, exist_ok=True)
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        passed = set()
        scenarios = {
            'desktop': lambda: desktop(browser, base, args.screens),
            'mobile': lambda: mobile(browser, base, args.screens),
            'offline': lambda: offline(browser, base),
        }
        for name, run in scenarios.items():
            passed.update(run())
            print(f'PASS | {name}')
        browser.close()
    assert passed == set(range(1, 17))
    print(json.dumps({f'FAC-{number:02}': 'PASS' for number in sorted(passed)}))


if __name__ == '__main__':
    main()
