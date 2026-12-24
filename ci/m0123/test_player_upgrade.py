"""M012.3 offline update, rollback and compatibility with the qualified PWA."""
import argparse
from base64 import b64decode
from contextlib import contextmanager
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from mimetypes import guess_type
from pathlib import Path
import ssl
import subprocess
import sys
from threading import Thread
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ci/rules'))
from test_travel_pwa_release import (
    MASTER, PLAYER, backup, blob, button, cache_state, fixture, player_update, serve, update, wait_controller,
)

BASELINE = 'fa8032eb5bbcff8957234b0e969b594c13f7d034'
OLD = 'p0-1-080-ritual'
TABLET_COMMIT = '4376d01296214ce493436d57f42c0347bab98413'
TABLET_CACHE = 'p0-1-190-candidate-player'
NEW = 'p0-1-200-stable-player-login'
MASTER_CACHE = 'p0-2-080-ritual-2-m012-2-r1-master'
TABLET_VERSION = '2.0.0 RC · Nightmares 1.9.0 Candidate'
STABLE_VERSION = '2.0.0 Stable'
STABLE_201_VERSION = '2.0.1 Stable'
R07_ARTIFICIAL_DEFINITIVE_ZIP = '33f5d70fdc4161f5fff4defb9bb092129f1d29fe6ff726f4575d876fb99b9de4'
R07_ARTIFICIAL_DEFINITIVE_MANIFEST = 'c2fae9696f6a19def8b771bfcf8fb577d1e9da88469e6d6ef7930f00e17def24'
UI_VERSION = '2.0.1 UI Cycle 01 Candidate'
Q04_VERSION = '2.0.1 UI Cycle 01 Q04 Candidate'
UI_QUALIFIED_COMMIT = '66dcef248dbb63c390dae1b80ff8ed20c30a0c78'
UI_QUALIFIED_TREE = '783868b5af4288e84e56af9b4325180f0a45343c'
Q04_CHECKPOINT = '949a9ef6e024c53e7a4c3299fc64e696bec26eb9'
UI_FIXTURE_ZIP = 'ad5704355205009965f48a9799414ba2cb1f805420178d345357acdc3254fd28'
UI_FIXTURE_MANIFEST = '94f8136a80e5be77f8e16159759079f3502f2f07b703a037484231e2e297bb24'
UI_CHECKPOINT = 'f6080a03627b5a6f165e9715ad70cd2c2f012154'
STABLE_COMMIT = '3d3d0ea411b303fab3e5ac6e72af2c4e397bcfe1'
STABLE_TREE = '5d9a940ac592d99e9637f9d54c80caaf97cbd0e5'
STAGING_FIXTURE_ORIGIN = 'https://phase-a-staging.invalid'
FIXTURE_ORIGIN = 'https://nightmares-definitive-hosting.invalid'
FIXTURE_PROFILE = 'firebase-hosting-definitive-fixture'
FIXTURE_INPUT = '51e78b61798a0fcb8d752245667e6c8796d8956ce52154ef41b485480c5465a7'
TABLET_TREE = '0e64f8fb8114daa37c77aeeda6df3106605f0a03'
TABLET_FIXTURE_ZIP = '32d9390824ba95fad8608eda72196b0a4d07515e7c75d86fa160b29cd866dc7e'
TABLET_FIXTURE_MANIFEST = '439782e7bc75ad679d2f5cc91749928b867037d14d2e0da0a62188430a3307b3'
TABLET_MASTER_PROJECTED = 'p0-2-190-candidate-master-local-195-definitive-fixture'
TABLET_PLAYER_PROJECTED = 'p0-1-190-candidate-player-local-195-definitive-fixture'
STABLE_MASTER_PROJECTED = 'p0-2-200-stable-master-local-200-definitive-fixture'
STABLE_PLAYER_PROJECTED = 'p0-1-200-stable-player-login-local-200-definitive-fixture'
ARTIFICIAL_DEFINITIVE_PROFILE = 'firebase-hosting-definitive'
ARTIFICIAL_DEFINITIVE_ORIGIN = 'https://r03-artificial-definitive.web.app'
ARTIFICIAL_DEFINITIVE_INPUT = '6bc714f74028d3ef91bf82b99092744ad98d986cc1c56413d2b34351a191d7f2'
TABLET_ARTIFICIAL_DEFINITIVE_ZIP = '488849036fab3520451ff63cb67833c2f798adb1bf8c2dd25d61fdb28bd44f42'
TABLET_ARTIFICIAL_DEFINITIVE_MANIFEST = '4e09f49382cc64639b1654f392598ec44b58274dd26cb765213534afa6f08431'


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
                selected['revision'] = TABLET_COMMIT
                player_update(player, version)
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, TABLET_CACHE, OLD)
            expect(player.get_by_role('heading', name='Scheda precedente')).to_be_visible()
            assert player.evaluate('VERSION') == TABLET_VERSION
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
                player_update(player, TABLET_VERSION)
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, OLD, TABLET_CACHE)
            assert player.evaluate('VERSION') == version
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            assert player.evaluate('localStorage.getItem(KEY)') == local
            assert player.evaluate('key => localStorage.getItem(key)', current_key) == current
            cache_state(master, 'master', MASTER, MASTER_CACHE)
            assert player.evaluate("caches.has('fixture-unrelated-cache')")
            print('PASS | Rollback PWA simulato con dati e scope preservati', flush=True)

            with player.expect_navigation():
                selected['revision'] = TABLET_COMMIT
                player_update(player, version)
            wait_controller(player, PLAYER)
            cache_state(player, 'player', PLAYER, TABLET_CACHE, OLD)
            expect(player.locator('.header .name')).to_have_text('Viandante di prova')
            assert player.evaluate('localStorage.getItem(KEY)') == current
            assert player.evaluate('localStorage.getItem(legacyKey)') == local
            for revision, cache, previous_cache, expected_version in (
                (head, NEW, TABLET_CACHE, STABLE_VERSION),
                (TABLET_COMMIT, TABLET_CACHE, NEW, TABLET_VERSION),
                (head, NEW, TABLET_CACHE, STABLE_VERSION),
            ):
                candidate_version = player.evaluate('VERSION')
                with player.expect_navigation():
                    selected['revision'] = revision
                    player_update(player, candidate_version)
                wait_controller(player, PLAYER)
                cache_state(player, 'player', PLAYER, cache, previous_cache)
                assert player.evaluate('VERSION') == expected_version
                ctx.set_offline(True)
                player.reload()
                expect(player.locator('.header .name')).to_have_text('Viandante di prova')
                assert player.evaluate('localStorage.getItem(KEY)') == current
                assert player.evaluate('localStorage.getItem(legacyKey)') == local
                cache_state(master, 'master', MASTER, MASTER_CACHE)
                assert player.evaluate("caches.has('fixture-unrelated-cache')")
                ctx.set_offline(False)
            print('PASS | Roll-forward e ciclo Tablet/Stable senza seconda migrazione o perdita di dati', flush=True)
        browser.close()
    print(json.dumps({'PASS': 5, 'FAIL': 0}))


def is_q04_source(commit):
    return subprocess.check_output(
        ['git', 'merge-base', Q04_CHECKPOINT, commit], cwd=ROOT, text=True).strip() == Q04_CHECKPOINT


def load_artificial_package(directory, commit, tree, tablet, profile, stable_201=False):
    assert profile in {FIXTURE_PROFILE, ARTIFICIAL_DEFINITIVE_PROFILE}
    fixture_only = profile == FIXTURE_PROFILE
    manifest_bytes = (directory / 'PAYLOAD-MANIFEST.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    release_name = '1.9.5' if tablet else '2.0.0-STABLE'
    variant = 'DEFINITIVE-FIXTURE' if fixture_only else 'DEFINITIVE'
    q04 = not tablet and is_q04_source(commit)
    if stable_201:
        assert not tablet and not fixture_only
        release_name = '2.0.1-STABLE'
    elif not tablet and manifest['release'] in {UI_VERSION, Q04_VERSION}:
        release_name = '2.0.1-UI-CYCLE-01-Q04' if q04 else '2.0.1-UI-CYCLE-01'
        variant = 'DEFINITIVE-FIXTURE' if fixture_only else 'ARTIFICIAL-DEFINITIVE'
    archive_name = f'NIGHTMARES-{release_name}-{variant}.zip'
    assert (manifest['commit'], manifest['tree'], manifest['profile']) == (commit, tree, profile)
    ui_cycle = not tablet and subprocess.check_output(
        ['git', 'merge-base', UI_CHECKPOINT, commit], cwd=ROOT, text=True).strip() == UI_CHECKPOINT
    expected = '1.9.0 Candidate' if tablet else Q04_VERSION if q04 else UI_VERSION if ui_cycle else STABLE_VERSION
    assert manifest['release'] == (STABLE_201_VERSION if stable_201 else expected)
    origin_field = 'fixture_origin' if fixture_only else 'definitive_origin'
    assert manifest[origin_field] == (FIXTURE_ORIGIN if fixture_only else ARTIFICIAL_DEFINITIVE_ORIGIN)
    assert manifest['fixture_only'] is fixture_only
    assert manifest['firebase_auth_enabled'] is (not fixture_only) and manifest['release_eligible'] is False
    assert manifest['definitive_namespace'] == 'definitive'
    assert manifest['profile_input_sha256'] == (FIXTURE_INPUT if fixture_only else ARTIFICIAL_DEFINITIVE_INPUT)
    assert set(manifest['archives']) == {archive_name, 'artifact.tar'}
    archive_path = directory / archive_name
    archive_bytes = archive_path.read_bytes()
    assert manifest['archives'][archive_name] == {
        'bytes': len(archive_bytes), 'sha256': sha256(archive_bytes).hexdigest(),
    }
    if tablet:
        assert sha256(manifest_bytes).hexdigest() == (
            TABLET_FIXTURE_MANIFEST if fixture_only else TABLET_ARTIFICIAL_DEFINITIVE_MANIFEST)
        assert sha256(archive_bytes).hexdigest() == (
            TABLET_FIXTURE_ZIP if fixture_only else TABLET_ARTIFICIAL_DEFINITIVE_ZIP)
    if commit == STABLE_COMMIT and not fixture_only:
        assert sha256(manifest_bytes).hexdigest() == R07_ARTIFICIAL_DEFINITIVE_MANIFEST
        assert sha256(archive_bytes).hexdigest() == R07_ARTIFICIAL_DEFINITIVE_ZIP
    rows = manifest['files']
    path_count = 72 if tablet else 74
    assert len(rows) == path_count and len({row['path'] for row in rows}) == path_count
    assert sum(row['projection'] == profile for row in rows) == 11
    assert sum(row['projection'] == 'git-blob' for row in rows) == (61 if tablet else 63)
    with ZipFile(archive_path) as archive:
        assert archive.namelist() == [row['path'] for row in rows] and archive.testzip() is None
        files = {}
        for row in rows:
            path = row['path']
            data = archive.read(path)
            assert path.startswith('nightmares-master/') and '..' not in path.split('/')
            assert len(data) == row['bytes'] and sha256(data).hexdigest() == row['sha256']
            files['/' + path] = data
    deployment = files['/nightmares-master' + PLAYER + 'deployment.mjs']
    assert (b"FIREBASE_DEFINITIVE_FIXTURE_TRANSPORT_DISABLED" in deployment) is fixture_only
    assert (b"export const loadCompanionSdk = unavailable;" in deployment) is fixture_only
    return files


@contextmanager
def serve_packages(tablet, origin, certificate, key):
    # Serve unmodified ZIP bytes at the identical artificial Hosting origin.
    # Chromium maps only that host to this ephemeral loopback TLS listener.
    selected = {'files': tablet}
    host = urlsplit(origin).hostname

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.headers.get('Host') not in {host, f'{host}:443'}:
                self.send_error(403)
                return
            path = urlsplit(self.path).path
            if path.endswith('/'):
                path += 'index.html'
            data = selected['files'].get(path)
            if data is None:
                self.send_error(404)
                return
            mime = {'.mjs': 'text/javascript', '.js': 'text/javascript',
                    '.webmanifest': 'application/manifest+json'}.get(Path(path).suffix)
            mime = mime or guess_type(path)[0] or 'application/octet-stream'
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(certificate, key)
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield server.server_port, selected
        finally:
            server.shutdown()
            worker.join()


def run_packaged_profile(chrome, profiles, certificate, key, spki, profile, stable_201=False):
    assert len(b64decode(spki, validate=True)) == 32, 'An artificial TLS SPKI SHA-256 pin is required'
    head, tree = subprocess.check_output(
        ['git', 'rev-parse', 'HEAD', 'HEAD^{tree}'], cwd=ROOT, text=True).splitlines()
    if stable_201:
        sys.path.insert(0, str(ROOT / 'ci'))
        from package_rc import verify_stable_201_source
        verify_stable_201_source(head)
        previous = load_artificial_package(profiles / f'r07-{profile}', STABLE_COMMIT, STABLE_TREE, False, profile)
    else:
        previous = load_artificial_package(profiles / f'tablet-{profile}', TABLET_COMMIT, TABLET_TREE, True, profile)
    stable = load_artificial_package(profiles / f'{profile}-first', head, tree, False, profile, stable_201)
    fixture_only = profile == FIXTURE_PROFILE
    origin = FIXTURE_ORIGIN if fixture_only else ARTIFICIAL_DEFINITIVE_ORIGIN
    # In the live-shaped artificial profile the local server deliberately has
    # no Hosting init endpoint. Auth must fail closed before any SDK transport.
    old_master = TABLET_MASTER_PROJECTED if fixture_only else TABLET_MASTER_PROJECTED.removesuffix('-fixture')
    old_player = TABLET_PLAYER_PROJECTED if fixture_only else TABLET_PLAYER_PROJECTED.removesuffix('-fixture')
    new_master = STABLE_MASTER_PROJECTED if fixture_only else STABLE_MASTER_PROJECTED.removesuffix('-fixture')
    new_player = STABLE_PLAYER_PROJECTED if fixture_only else STABLE_PLAYER_PROJECTED.removesuffix('-fixture')
    ui_cycle = subprocess.check_output(
        ['git', 'merge-base', UI_CHECKPOINT, head], cwd=ROOT, text=True).strip() == UI_CHECKPOINT
    q04 = is_q04_source(head)
    release = Q04_VERSION if q04 else UI_VERSION if ui_cycle else STABLE_VERSION
    if ui_cycle:
        label = '201-ui-cycle-01-definitive-fixture' if fixture_only else '201-ui-cycle-01-artificial-definitive'
        if q04:
            label = '201-ui-cycle-01-q04-definitive-fixture' if fixture_only else '201-ui-cycle-01-q04-artificial-definitive'
        new_master = 'p0-2-200-stable-master-local-' + label
        new_player = 'p0-1-200-stable-player-login-local-' + label
    previous_version = TABLET_VERSION
    previous_master_version = '1.9.0 Candidate · Rituali cooperativi'
    if stable_201:
        previous_version = previous_master_version = STABLE_VERSION
        old_master = STABLE_MASTER_PROJECTED.removesuffix('-fixture')
        old_player = STABLE_PLAYER_PROJECTED.removesuffix('-fixture')
        new_master = 'p0-2-200-stable-master-local-201-definitive'
        new_player = 'p0-1-200-stable-player-login-local-201-definitive'
        release = STABLE_201_VERSION
    master_scope, player_scope = '/nightmares-master' + MASTER, '/nightmares-master' + PLAYER
    added = {master_scope + 'js/dragon-data.mjs', master_scope + 'js/dragon-generator.mjs'}
    modified = {master_scope + path for path in ('index.html', 'sw.js', 'js/app.js',
                                                 'js/utility-panel.mjs', 'js/npc-domain.mjs')}
    modified |= {player_scope + 'index.html', player_scope + 'campaign.mjs', player_scope + 'sw.js'}
    if ui_cycle:
        modified |= {master_scope + path for path in ('js/calendar-wheel.js', 'js/ritual-panel.mjs', 'rules.css')}
        modified |= {player_scope + path for path in ('calendar-panel.mjs', 'ritual-notices.mjs')}
    if q04:
        modified.add(player_scope + 'combat-indicator.mjs')
    if stable_201:
        added.clear()
        modified -= {master_scope + 'js/' + name for name in ('app.js', 'utility-panel.mjs', 'npc-domain.mjs')}
    assert set(stable) == set(previous) | added
    assert {path for path in previous if previous[path] != stable[path]} == modified
    for scope in (master_scope, player_scope):
        for file in ('manifest.webmanifest', 'icon-192.png', 'icon-512.png'):
            assert previous[scope + file] == stable[scope + file]
        metadata = json.loads(previous[scope + 'manifest.webmanifest'])
        assert (metadata['id'], metadata['scope'], metadata['start_url']) == ('./', './', './index.html')

    with serve_packages(previous, origin, certificate, key) as (port, selected), sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=chrome, chromium_sandbox=True,
            args=[f'--host-resolver-rules=MAP {urlsplit(origin).hostname} 127.0.0.1:{port}, MAP * ~NOTFOUND',
                  '--no-proxy-server', '--disable-background-networking', '--disable-quic',
                  f'--ignore-certificate-errors-spki-list={spki}'],
        )
        with browser.new_context(service_workers='allow', viewport={'width': 1280, 'height': 800}) as ctx:
            blocked = []

            def route_request(route):
                if route.request.url.startswith(origin + '/'):
                    route.continue_()
                else:
                    blocked.append('HTTP')
                    route.abort()

            def block_socket(socket):
                blocked.append('WebSocket')
                socket.close()

            ctx.route('**/*', route_request)
            ctx.route_web_socket('**/*', block_socket)
            master, player = ctx.new_page(), ctx.new_page()
            master.goto(origin + master_scope)
            player.goto(origin + player_scope)
            wait_controller(master, master_scope)
            wait_controller(player, player_scope)
            cache_state(master, 'master', master_scope, old_master)
            cache_state(player, 'player', player_scope, old_player)
            master.reload()
            wait_controller(master, master_scope)
            cache_state(master, 'master', master_scope, old_master)
            expect(master.locator('#login')).to_be_visible()
            assert player.evaluate('VERSION') == previous_version
            expect(master.locator('.brand .version')).to_have_text(previous_master_version)
            local_key = 'twotn-player-personal-document:g3:definitive:local'
            if stable_201:
                expect(player.locator('#player-access')).to_be_visible()
                expect(player.locator('#app')).to_be_hidden()
                local_saved = None
            else:
                assert player.evaluate('KEY') == local_key
                backup(player, fixture(player, 'Viandante sintetico Tablet', stress=4))
                button(player, 'Conferma importazione').click()
                expect(player.locator('.header .name')).to_have_text('Viandante sintetico Tablet')
                local_saved = player.evaluate('localStorage.getItem(KEY)')
                assert local_saved
            # The historical Tablet permits a local document before sign-in.
            # Seed a separate artificial association and its session-scoped
            # offline receipt to exercise the existing offline recovery contract.
            character = {"id": "pg-synthetic-upgrade", "name": "PG sintetico upgrade", "level": 1}
            association = {"uid": "P" * 28, "character": character}
            player.evaluate("""detail => {
                document.dispatchEvent(new CustomEvent('campaign-personal', {detail}));
                const path=location.pathname.replace(/index[.]html$/, '');
                sessionStorage.setItem('nightmares-combat-session:'+path+':'+location.search,JSON.stringify(detail));
            }""", association)
            backup(player, fixture(player, character["name"], stress=4))
            button(player, 'Conferma importazione').click()
            expect(player.locator('.header .name')).to_have_text(character["name"])
            saved_key = player.evaluate('KEY')
            saved = player.evaluate('localStorage.getItem(KEY)')
            assert saved and saved_key != local_key and json.loads(saved)['version'] == 3
            if stable_201:
                assert saved_key.startswith('twotn-player-personal-document:g3:definitive:pg:')
                print('PASS | 2.0.0 Stable installed at the artificial definitive origin', flush=True)
            player.evaluate("caches.open('fixture-unrelated-cache')")

            for files, master_cache, player_cache, previous_master, previous_player, version in (
                (stable, new_master, new_player, old_master, old_player, release),
                (previous, old_master, old_player, new_master, new_player, previous_version),
                (stable, new_master, new_player, old_master, old_player, release),
            ):
                old_version = player.evaluate('VERSION')
                selected['files'] = files
                with master.expect_event('load', timeout=15000):
                    update(master)
                wait_controller(master, master_scope)
                cache_state(master, 'master', master_scope, master_cache, previous_master)
                expect(master.locator('.brand .version')).to_have_text(
                    release if version == release else previous_master_version)
                cache_state(player, 'player', player_scope, previous_player)
                assert player.evaluate('VERSION') == old_version
                with player.expect_navigation():
                    player_update(player, old_version)
                wait_controller(player, player_scope)
                cache_state(player, 'player', player_scope, player_cache, previous_player)
                assert player.evaluate('VERSION') == version
                if stable_201 or version == release:
                    expect(player.locator('#player-access')).to_be_visible()
                    expect(player.locator('#app')).to_be_hidden()
                    expect(player.locator('#profileForm')).to_have_count(0)
                assert player.evaluate('key => localStorage.getItem(key)', local_key) == local_saved
                assert player.evaluate('key => localStorage.getItem(key)', saved_key) == saved
                for page, scope in ((master, master_scope), (player, player_scope)):
                    assert page.evaluate('location.origin') == origin
                    assert page.evaluate('async () => (await navigator.serviceWorker.ready).scope') == origin + scope
                ctx.set_offline(True)
                master.reload()
                player.reload()
                expect(master.locator('#login')).to_be_visible()
                expect(player.locator('.header .name')).to_have_text(character["name"])
                if stable_201 or version == release:
                    expect(player.locator('#player-access')).to_be_hidden()
                assert player.evaluate('KEY') == saved_key
                assert player.evaluate('key => localStorage.getItem(key)', local_key) == local_saved
                assert player.evaluate('localStorage.getItem(KEY)') == saved
                assert player.evaluate('VERSION') == version
                cache_state(master, 'master', master_scope, master_cache, previous_master)
                cache_state(player, 'player', player_scope, player_cache, previous_player)
                assert player.evaluate("caches.has('fixture-unrelated-cache')")
                for page, application, scope, expected in (
                    (master, 'master', master_scope, master_cache),
                    (player, 'player', player_scope, player_cache),
                ):
                    prefix = f'twotn-{application}-rules:{origin}{scope}:'
                    keys = page.evaluate('async prefix => (await caches.keys()).filter(key => key.startsWith(prefix))',
                                         prefix)
                    assert keys == [prefix + expected]
                ctx.set_offline(False)
                if stable_201:
                    print(f'PASS | {old_version} to {version}, separate caches and unchanged offline v3 bytes', flush=True)
            assert not blocked, blocked
        browser.close()
    transition = '2.0.0 / 2.0.1 Stable' if stable_201 else 'Tablet/Stable'
    print(f'PASS | Projected artificial {profile}: {transition}, rollback, roll-forward, scoped caches and local v3 document', flush=True)


def load_staging_fixture(directory, commit, tree, version, name):
    manifest = json.loads((directory / 'PAYLOAD-MANIFEST.json').read_bytes())
    assert (manifest['commit'], manifest['tree'], manifest['release']) == (commit, tree, version)
    assert manifest['profile'] == 'staging-fixture'
    assert manifest['fixture_origin'] == STAGING_FIXTURE_ORIGIN
    assert manifest['release_eligible'] is False and manifest['firebase_auth_enabled'] is False
    raw = (directory / name).read_bytes()
    assert manifest['archives'][name] == {'bytes': len(raw), 'sha256': sha256(raw).hexdigest()}
    with ZipFile(directory / name) as archive:
        rows = manifest['files']
        assert archive.namelist() == [row['path'] for row in rows] and len(rows) == 74
        files = {}
        for row in rows:
            data = archive.read(row['path'])
            assert len(data) == row['bytes'] and sha256(data).hexdigest() == row['sha256']
            files['/' + row['path']] = data
    return files


def run_ui_staging(chrome, profiles, certificate, key, spki):
    assert len(b64decode(spki, validate=True)) == 32
    head, tree = subprocess.check_output(
        ['git', 'rev-parse', 'HEAD', 'HEAD^{tree}'], cwd=ROOT, text=True).splitlines()
    q04 = is_q04_source(head)
    if q04:
        previous_dir = profiles / 'ui-staging-fixture'
        previous_name = 'NIGHTMARES-2.0.1-UI-CYCLE-01-STAGING-FIXTURE.zip'
        assert sha256((previous_dir / previous_name).read_bytes()).hexdigest() == UI_FIXTURE_ZIP
        assert sha256((previous_dir / 'PAYLOAD-MANIFEST.json').read_bytes()).hexdigest() == UI_FIXTURE_MANIFEST
        previous = load_staging_fixture(previous_dir, UI_QUALIFIED_COMMIT, UI_QUALIFIED_TREE, UI_VERSION, previous_name)
        candidate = load_staging_fixture(profiles / 'first', head, tree, Q04_VERSION,
                                         'NIGHTMARES-2.0.1-UI-CYCLE-01-Q04-STAGING-FIXTURE.zip')
        previous_version, candidate_version = UI_VERSION, Q04_VERSION
        old_label, new_label = '201-ui-cycle-01-staging-fixture', '201-ui-cycle-01-q04-staging-fixture'
    else:
        previous = load_staging_fixture(profiles / 'r07-staging-fixture', STABLE_COMMIT, STABLE_TREE,
                                        STABLE_VERSION, 'NIGHTMARES-2.0.0-STABLE-STAGING-FIXTURE.zip')
        candidate = load_staging_fixture(profiles / 'first', head, tree, UI_VERSION,
                                         'NIGHTMARES-2.0.1-UI-CYCLE-01-STAGING-FIXTURE.zip')
        previous_version, candidate_version = STABLE_VERSION, UI_VERSION
        old_label, new_label = '200-staging-fixture', '201-ui-cycle-01-staging-fixture'
    origin = STAGING_FIXTURE_ORIGIN
    master_scope, player_scope = '/nightmares-master' + MASTER, '/nightmares-master' + PLAYER
    old_master = 'p0-2-200-stable-master-local-' + old_label
    old_player = 'p0-1-200-stable-player-login-local-' + old_label
    new_master = 'p0-2-200-stable-master-local-' + new_label
    new_player = 'p0-1-200-stable-player-login-local-' + new_label
    assert previous.keys() == candidate.keys()
    if q04:
        modified = {master_scope + 'index.html', master_scope + 'sw.js'} | {
            player_scope + path for path in ('index.html', 'campaign.mjs', 'combat-indicator.mjs', 'sw.js')}
        assert {path for path in previous if previous[path] != candidate[path]} == modified
    for scope in (master_scope, player_scope):
        for name in ('manifest.webmanifest', 'icon-192.png', 'icon-512.png'):
            assert candidate[scope + name] == previous[scope + name]
        metadata = json.loads(candidate[scope + 'manifest.webmanifest'])
        assert (metadata['id'], metadata['scope'], metadata['start_url']) == ('./', './', './index.html')

    with serve_packages(previous, origin, certificate, key) as (port, selected), sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=chrome, chromium_sandbox=True,
            args=[f'--host-resolver-rules=MAP {urlsplit(origin).hostname} 127.0.0.1:{port}, MAP * ~NOTFOUND',
                  '--no-proxy-server', '--disable-background-networking', '--disable-quic',
                  f'--ignore-certificate-errors-spki-list={spki}'],
        )
        with browser.new_context(service_workers='allow', viewport={'width': 1280, 'height': 800}) as ctx:
            blocked = []

            def route_request(route):
                if route.request.url.startswith(origin + '/'):
                    route.continue_()
                else:
                    blocked.append('HTTP')
                    route.abort()

            def block_socket(socket):
                blocked.append('WebSocket')
                socket.close()

            ctx.route('**/*', route_request)
            ctx.route_web_socket('**/*', block_socket)
            master, player = ctx.new_page(), ctx.new_page()
            master.goto(origin + master_scope)
            player.goto(origin + player_scope)
            wait_controller(master, master_scope)
            wait_controller(player, player_scope)
            cache_state(master, 'master', master_scope, old_master)
            cache_state(player, 'player', player_scope, old_player)
            master.reload()
            wait_controller(master, master_scope)
            cache_state(master, 'master', master_scope, old_master)
            expect(master.locator('#login')).to_be_visible()
            expect(player.locator('#player-access')).to_be_visible()
            assert player.evaluate('VERSION') == previous_version
            assert player.evaluate('personalEnvironment') == 'staging'
            # Deliberately artificial offline association, no sign-in or writes
            # to shared state. Import through the existing personal backup UI.
            character = {'id': 'pg-ui-cycle01', 'name': 'PG sintetico UI Cycle 01', 'level': 1}
            association = {'uid': 'Q' * 28, 'character': character}
            player.evaluate("""detail => {
                document.dispatchEvent(new CustomEvent('campaign-personal', {detail}));
                const path=location.pathname.replace(/index[.]html$/, '');
                sessionStorage.setItem('nightmares-combat-session:'+path+':'+location.search,JSON.stringify(detail));
            }""", association)
            backup(player, fixture(player, character['name'], stress=4))
            button(player, 'Conferma importazione').click()
            expect(player.locator('.header .name')).to_have_text(character['name'])
            saved_key = player.evaluate('KEY')
            saved = player.evaluate('localStorage.getItem(KEY)')
            assert saved_key == 'twotn-player-personal-document:g3:staging:pg:' + association['uid'] + ':' + character['id']
            assert json.loads(saved)['version'] == 3
            player.evaluate("caches.open('fixture-unrelated-cache')")
            print(f'PASS | {previous_version} staging fixture, login gates, synthetic personal v3 backup and original scopes', flush=True)
            marker_key = ('nightmares-combat-session:' + player_scope + '::level-notice:' +
                          association['uid'] + ':' + character['id'])
            marker_saved = False

            for files, master_cache, player_cache, previous_master, previous_player, version in (
                (candidate, new_master, new_player, old_master, old_player, candidate_version),
                (previous, old_master, old_player, new_master, new_player, previous_version),
                (candidate, new_master, new_player, old_master, old_player, candidate_version),
            ):
                old_version = player.evaluate('VERSION')
                selected['files'] = files
                with master.expect_event('load', timeout=15000):
                    update(master)
                wait_controller(master, master_scope)
                cache_state(master, 'master', master_scope, master_cache, previous_master)
                expect(master.locator('.brand .version')).to_have_text(version)
                cache_state(player, 'player', player_scope, previous_player)
                assert player.evaluate('VERSION') == old_version
                with player.expect_navigation():
                    player_update(player, old_version)
                wait_controller(player, player_scope)
                cache_state(player, 'player', player_scope, player_cache, previous_player)
                assert player.evaluate('VERSION') == version
                expect(player.locator('#player-access')).to_be_visible()
                expect(player.locator('#app')).to_be_hidden()
                assert player.evaluate('key => localStorage.getItem(key)', saved_key) == saved
                ctx.set_offline(True)
                master.reload()
                player.reload()
                expect(master.locator('#login')).to_be_visible()
                expect(player.locator('.header .name')).to_have_text(character['name'])
                assert player.evaluate('KEY') == saved_key
                assert player.evaluate('localStorage.getItem(KEY)') == saved
                assert player.evaluate('VERSION') == version
                for page, application, scope, expected in (
                    (master, 'master', master_scope, master_cache),
                    (player, 'player', player_scope, player_cache),
                ):
                    assert page.evaluate('location.origin') == origin
                    assert page.evaluate('async () => (await navigator.serviceWorker.ready).scope') == origin + scope
                    prefix = f'twotn-{application}-rules:{origin}{scope}:'
                    assert page.evaluate('async prefix => (await caches.keys()).filter(key => key.startsWith(prefix))',
                                         prefix) == [prefix + expected]
                assert player.evaluate("caches.has('fixture-unrelated-cache')")
                if q04:
                    # Synthetic presentation-only marker in the actual namespace.
                    # Its behavior was qualified in the Q04 application dossier;
                    # this check only exercises persistence through PWA versions.
                    if not marker_saved:
                        assert version == candidate_version
                        assert player.evaluate('key=>sessionStorage.getItem(key)', marker_key) is None
                        player.evaluate('key=>sessionStorage.setItem(key,"2")', marker_key)
                        marker_saved = True
                    assert player.evaluate('key=>sessionStorage.getItem(key)', marker_key) == '2'
                    assert player.evaluate('localStorage.getItem(KEY)') == saved
                    if version == candidate_version:
                        expect(player.locator('#level-notification-dialog')).not_to_be_visible()
                ctx.set_offline(False)
                print(f'PASS | {version}: separate update and offline reload, v3 bytes and cache scope preserved', flush=True)
            assert not blocked, blocked
        browser.close()
    print(json.dumps({'PASS': 4, 'FAIL': 0, 'live_access': False}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', required=True)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--stable-201-fixtures', type=Path,
                        help='Artificial 2.0.0 and 2.0.1 definitive packages for only the Stable transition')
    source.add_argument('--packaged-fixtures', type=Path,
                        help='Output directory of both artificial operational packaging qualifications')
    source.add_argument('--ui-cycle-staging-fixtures', type=Path,
                        help='Offline Phase A staging fixture and exact predecessor fixture (R07 or qualified UI Cycle 01)')
    parser.add_argument('--tls-certificate', type=Path)
    parser.add_argument('--tls-key', type=Path)
    parser.add_argument('--tls-spki-sha256', help='Base64 SHA-256 SPKI pin of the artificial loopback certificate')
    args = parser.parse_args()
    if args.stable_201_fixtures:
        if not all((args.tls_certificate, args.tls_key, args.tls_spki_sha256)):
            parser.error('Stable 2.0.1 qualification requires artificial TLS inputs')
        run_packaged_profile(args.chrome, args.stable_201_fixtures, args.tls_certificate,
                             args.tls_key, args.tls_spki_sha256, ARTIFICIAL_DEFINITIVE_PROFILE, stable_201=True)
        sys.exit(0)
    if args.ui_cycle_staging_fixtures:
        if args.packaged_fixtures or not all((args.tls_certificate, args.tls_key, args.tls_spki_sha256)):
            parser.error('UI staging qualification requires its fixture directory and artificial TLS inputs')
        run_ui_staging(args.chrome, args.ui_cycle_staging_fixtures, args.tls_certificate,
                       args.tls_key, args.tls_spki_sha256)
        sys.exit(0)
    packaged = (args.packaged_fixtures, args.tls_certificate, args.tls_key, args.tls_spki_sha256)
    if any(packaged) and not all(packaged):
        parser.error('Packaged qualification requires fixtures, artificial TLS certificate/key and exact SPKI pin')
    run(args.chrome)
    if all(packaged):
        for profile in (FIXTURE_PROFILE, ARTIFICIAL_DEFINITIVE_PROFILE):
            run_packaged_profile(args.chrome, *packaged, profile)
    else:
        print('N/T | Projected artificial profile upgrades require synthetic packages and artificial loopback TLS inputs')
