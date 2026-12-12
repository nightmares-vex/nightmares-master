"""Qualify the M012.3 calendar timeline with an isolated synthetic campaign."""
import argparse
import json
from pathlib import Path
import re
import sys

from playwright.sync_api import expect, sync_playwright


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'rules'))
from test_browser import MASTER, PLAYER, button, serve
from test_player import backup, fixture, select, setup_master


def record(text):
    print(f'PASS | {text}', flush=True)


def publish_date(master, date):
    """Use the Master preview writer to supply exact artificial boundary dates."""
    master.evaluate("""async date => {
        const {PREVIEW_KEY, validateState} = await import('../player-050-rules-rc/calendar.mjs');
        const {previewCalendar} = await import('./js/calendar-store.js');
        const current = validateState(JSON.parse(localStorage.getItem(PREVIEW_KEY)));
        await previewCalendar().write(current, state => ({...state, clock: date === null ? null : {date}}));
    }""", date)


def measure(player, year_day):
    marker = player.locator('[data-calendar-progress-marker]')
    track = player.locator('[data-calendar-progress]')
    expect(track).to_be_visible()
    expect(track).to_have_attribute('role', 'img')
    expect(track).to_have_attribute('aria-label', re.compile(rf'^Giorno {year_day + 1} di 365 ·'))
    player.wait_for_function("""day => {
        const marker = document.querySelector('[data-calendar-progress-marker]');
        const actual = Number.parseFloat(marker?.style.getPropertyValue('--day-position'));
        return Math.abs(actual - (day + 0.5) * 100 / 365) < 1e-8;
    }""", arg=year_day)
    assert marker.count() == 1
    assert track.locator('button, a, input, select').count() == 0


def cleared(player, *, visible_section=False):
    section = player.locator('#campaign-calendar')
    date = section.locator('[data-calendar-date]')
    if visible_section:
        expect(date).to_have_text('Data della campagna non disponibile.')
    else:
        expect(section).to_be_hidden()
        expect(date).not_to_contain_text(re.compile(r'^Giorno '))
    track = section.locator('[data-calendar-progress]')
    expect(track).to_be_hidden()
    assert track.get_attribute('aria-label') is None
    assert track.locator('[data-calendar-progress-marker]').evaluate_all(
        'markers => markers.every(m => !m.style.getPropertyValue("--day-position"))')



def cloud_freshness(page):
    failures = page.evaluate("""async () => {
        const { START_DATE } = await import('./calendar.mjs');
        const { cloudPlayerCalendar, playerCalendar } = await import('./calendar-panel.mjs');
        const target = document.createElement('section');
        target.innerHTML = '<p data-calendar-date></p><p data-calendar-birth></p><p data-calendar-birthday></p>' +
            '<p data-calendar-year></p><p data-calendar-week></p>';
        const history = [];
        const sdk = {
            ref(_db, path) { return path; },
            onValue(path, value, denied) {
                const row = {path, value: data => value({val: () => data}), denied, released: false};
                history.push(row);
                return () => { row.released = true; };
            }
        };
        const panel = playerCalendar(target);
        const failures = [];
        const date = () => target.querySelector('[data-calendar-date]').textContent;
        const show = /^Giorno /;
        const assert = (exists, message) => { if (!exists) failures.push(message); };
        const adapter = cloudPlayerCalendar(sdk, {});
        panel.setIdentity('synthetic-a', {id: 'pg-a'}, adapter);
        assert(history.length === 1 && history[0].path === '.info/connected', 'authority before connection');
        history[0].value(true);
        assert(history[1].path === 'calendar/v1/clock' && history[2].path === 'calendar/v1/births/pg-a', 'known read paths');
        history[1].value({date: START_DATE});
        assert(show.test(date()), 'initial authoritative date');
        history[0].value(false);
        assert(history[1].released && history[2].released && !show.test(date()), 'cloud disconnect cleared');
        history[1].value({date: START_DATE + 1});
        assert(!show.test(date()), 'old callback rejected during disconnect');
        history[0].value(true);
        history[3].value({date: START_DATE + 2});
        assert(show.test(date()), 'fresh date after reconnection');
        history[3].denied();
        history[4].value(START_DATE);
        assert(!show.test(date()), 'permission denied and late birth ignored');
        history[0].value(false);
        history[0].value(true);
        history[5].value({date: START_DATE + 3});
        panel.setIdentity('synthetic-b', {id: 'pg-b'}, adapter);
        history[5].value({date: START_DATE + 4});
        assert(history[0].released && !show.test(date()), 'old callback rejected across identity');
        history[7].value(true);
        assert(history[9].path === 'calendar/v1/births/pg-b', 'new recipient only');
        history[8].value({date: START_DATE + 5});
        assert(show.test(date()), 'new context authoritative read');
        panel.setIdentity('synthetic-b', {id: 'pg-b'}, cloudPlayerCalendar(sdk, {}));
        assert(history[7].released && !show.test(date()), 'old snapshot cleared across source context');
        return failures;
    }""")
    assert not failures, failures


def run(args):
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        master = setup_master(ctx, base, MASTER)
        player = ctx.new_page()
        errors = []
        player.on('pageerror', lambda error: errors.append(str(error)))
        player.goto(base + PLAYER + '?preview=1')
        select(player, 1)
        expect(player.locator('#campaign-status')).to_contain_text('PG 1 · Livello 1 · Anteprima locale')
        document = fixture(player, 'PG 1')
        document['state']['profile']['classes'] = [{'name': 'Guerriero', 'level': 1}]
        backup(player, document)
        button(player, 'Conferma importazione').click()
        cleared(player, visible_section=True)
        button(master, 'Calendario').click()
        button(master, 'Imposta data iniziale').click()
        expect(player.locator('[data-calendar-date]')).to_contain_text('Giorno 94 · Veglia · 400 d.C.')
        track = player.locator('[data-calendar-progress]')
        expect(track).to_be_visible()
        assert track.evaluate("track => track.previousElementSibling.matches('[data-calendar-date]')")
        assert track.evaluate("track => track.closest('#campaign') && track.closest('main')")
        assert player.locator('[data-calendar-date]').evaluate("date => date.textContent.includes('400 d.C.')")
        record('Data iniziale del Master sotto la scheda, barra immediatamente dopo la data estesa')

        segments = track.locator('[data-calendar-period]')
        canonical = master.locator('.calendar-structure circle[data-period]')
        expected = canonical.evaluate_all("""arcs => arcs.map(arc => [arc.getAttribute('data-period'),
            Number(arc.getAttribute('stroke-dasharray').split(' ')[0]), arc.getAttribute('stroke')])""")
        observed = segments.evaluate_all("""segments => segments.map(segment => [segment.dataset.calendarPeriod,
            Number(segment.style.getPropertyValue('--period-days')), segment.style.getPropertyValue('--period-tone')])""")
        assert observed == expected and [period[1] for period in observed] == [60, 75, 115, 110, 5]
        for width, height in ((1440, 900), (1280, 800), (800, 1280), (390, 844)):
            player.set_viewport_size({'width': width, 'height': height})
            track.scroll_into_view_if_needed()
            sizes = segments.evaluate_all('nodes => nodes.map(node => node.getBoundingClientRect().width)')
            assert all(abs(size / sum(sizes) - period[1] / 365) < 0.001 for size, period in zip(sizes, observed))
            assert player.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            if args.screens:
                args.screens.mkdir(parents=True, exist_ok=True)
                player.locator('#campaign-calendar').screenshot(path=args.screens / f'calendario-{width}x{height}.png')
        record('Proporzioni, colori canonici e assenza di overflow nei quattro viewport')

        for offset in (0, 59, 60, 134, 135, 249, 250, 359, 360, 364, 365):
            publish_date(master, 401 * 365 + offset)
            year_day = offset % 365
            measure(player, year_day)
        expect(player.locator('[data-calendar-date]')).to_contain_text('Giorno 1 · Soglia · 402 d.C.')
        record('Marker zero-based ai due lati dei confini, ultimo giorno e cambio anno')

        button(master, '+1 giorno').click()
        measure(player, 1)
        publish_date(master, 401 * 365 + 135)
        measure(player, 135)
        expect(player.locator('[data-calendar-date]')).to_contain_text('Giorno 1 · Cenere · 401 d.C.')
        publish_date(master, None)
        cleared(player, visible_section=True)
        publish_date(master, 401 * 365 + 3)
        measure(player, 3)
        record('Avanzamento, correzione retroattiva, dato assente e ripristino')

        player.wait_for_function("() => navigator.serviceWorker.controller?.scriptURL.endsWith('/player-050-rules-rc/sw.js')")
        ctx.set_offline(True)
        cleared(player)
        assert not player.evaluate('navigator.onLine')
        ctx.set_offline(False)
        measure(player, 3)
        record('Disconnessione senza informazioni superate e riconnessione su Player PWA')

        button(master, 'Account').click()
        row = master.locator('.player-line').filter(has_text='UID: local-test-1')
        master.once('dialog', lambda dialog: dialog.accept())
        button(row, 'Revoca associazione').click()
        cleared(player)
        select(player, 2)
        measure(player, 3)
        # A distinct local profile has no association or synchronized date by default.
        local = ctx.new_page()
        local.goto(base + PLAYER)
        cleared(local)
        cloud_freshness(player)
        assert not errors, errors
        record('Revoca, cambio destinatario e contesto, isolamento e callback cloud superati')
        browser.close()
        print(json.dumps({'PASS': 6, 'FAIL': 0, 'SKIPPED': 0, 'BLOCKED': 0}), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', type=Path)
    run(parser.parse_args())
