"""M012.3 offline update, rollback and compatibility with the qualified PWA."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ci/rules'))
from test_travel_pwa_release import (
    MASTER, PLAYER, backup, blob, button, cache_state, fixture, player_update, serve, wait_controller,
)

BASELINE = 'fa8032eb5bbcff8957234b0e969b594c13f7d034'
OLD = 'p0-1-080-ritual'
NEW = 'p0-1-190-candidate-player'
MASTER_CACHE = 'p0-2-080-ritual-2-m012-2-r1-master'


def run(chrome):
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    previous, current = [json.loads(blob(ref, PLAYER + 'manifest.webmanifest')) for ref in (BASELINE, head)]
    assert current.pop('name') == 'The World of the Nightmares \u2014 Player Companion'
    previous.pop('name')
    assert current == previous
    for icon in current['icons']:
        path = PLAYER + icon['src']
        assert blob(BASELINE, path) == blob(head, path)
    with serve() as (base, selected), sync_playwright() as pw:
        selected['revision'] = BASELINE
        browser = pw.chromium.launch(executable_path=chrome, chromium_sandbox=True)
        with browser.new_context(service_workers='allow', viewport={'width': 1280, 'height': 800}) as ctx:
            ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
            master = ctx.new_page()
            master.goto(base + MASTER)
            wait_controller(master, MASTER)
            cache_state(master, 'master', MASTER, MASTER_CACHE)
            expect(master.locator('#login')).to_be_visible()

            player = ctx.new_page()
            player.goto(base + PLAYER + '?preview=1')
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, OLD)
            backup(player, fixture(player, 'Viandante di prova', stress=4))
            button(player, 'Conferma importazione').click()
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            local = player.evaluate('localStorage.getItem(KEY)')
            legacy_key = player.evaluate('KEY')
            legacy = json.loads(local)
            version = player.evaluate('VERSION')
            assert player.evaluate('[S.stress,S.load,S.zones[0].w.days,S.profile.hp]') == [4, 2, 1, 18]
            player.evaluate("caches.open('fixture-unrelated-cache')")
            print('PASS | Backup storico importato, manifest invariato e installazione R3', flush=True)

            with player.expect_navigation():
                selected['revision'] = head
                player_update(player, version)
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, NEW, OLD)
            expect(player.get_by_role('heading', name='Scheda precedente')).to_be_visible()
            assert player.evaluate('VERSION') == '2.0.0 RC \u00b7 Nightmares 1.9.0 Candidate'
            assert player.evaluate('legacyKey') == legacy_key
            assert player.evaluate('localStorage.getItem(legacyKey)') == local
            assert player.evaluate('localStorage.getItem(KEY)') is None
            button(player, 'Migra scheda precedente').click()
            button(player, 'Confermo la prima migrazione').click()
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            current_key = player.evaluate('KEY')
            current = player.evaluate('localStorage.getItem(KEY)')
            migrated = json.loads(current)
            assert current_key != legacy_key
            assert {key: value for key, value in migrated.items() if key != 'personal'} == dict(legacy, version=3)
            assert migrated['personal']['generation'] == 1 and migrated['personal']['receipts'] == []
            assert player.evaluate('localStorage.getItem(legacyKey)') == local
            print('PASS | Aggiornamento con consenso, nuova cache e migrazione v3 esplicita', flush=True)

            ctx.set_offline(True)
            player.reload()
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            button(player, 'Ferite').click()
            expect(button(player, 'Stress')).to_be_visible()
            assert player.evaluate('localStorage.getItem(KEY)') == current
            assert player.evaluate('localStorage.getItem(legacyKey)') == local
            cache_state(master, 'master', MASTER, MASTER_CACHE)
            assert player.evaluate("caches.has('fixture-unrelated-cache')")
            ctx.set_offline(False)
            print('PASS | Uso offline, dati personali e cache Master e ausiliaria preservate', flush=True)

            with player.expect_navigation():
                selected['revision'] = BASELINE
                player_update(player, '2.0.0 RC \u00b7 Nightmares 1.9.0 Candidate')
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, OLD, NEW)
            assert player.evaluate('VERSION') == version
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            assert player.evaluate('localStorage.getItem(KEY)') == local
            assert player.evaluate('key => localStorage.getItem(key)', current_key) == current
            cache_state(master, 'master', MASTER, MASTER_CACHE)
            assert player.evaluate("caches.has('fixture-unrelated-cache')")
            print('PASS | Rollback PWA simulato con dati e scope preservati', flush=True)

            with player.expect_navigation():
                selected['revision'] = head
                player_update(player, version)
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, NEW, OLD)
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            assert player.evaluate('localStorage.getItem(KEY)') == current
            assert player.evaluate('localStorage.getItem(legacyKey)') == local
            print('PASS | Roll-forward senza una seconda migrazione', flush=True)
        browser.close()
    print(json.dumps({'PASS': 5, 'FAIL': 0}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', required=True)
    run(parser.parse_args().chrome)
