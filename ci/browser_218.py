"""Loopback-only release and browser regressions for the R03 Git candidate."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from mimetypes import guess_type
from pathlib import Path
import runpy
import sys
from threading import Thread
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from common import CI, require
import package_218 as packager
from qualify_218 import BASELINE, read_blob, verify_runtime

PLAYER = "/player-050-rules-rc/"
MASTER = "/alpha-050-rules-rc/"
FORM = "https://docs.google.com/forms/d/e/SYNTHETIC_LAB_218/viewform"
CONFIG = b"export const firebaseConfig={}; export const masterUid='NightmaresCISyntheticMaster1';"


def preview_files(commit, release, paths):
    files = {}
    for path in paths:
        raw = CONFIG if path == packager.phase.CONFIG else read_blob(commit, path)
        if path == PLAYER[1:] + "index.html":
            text = raw.decode("utf-8-sig")
            anchor = "const BACKUP_FORM_URLS=Object.freeze({"
            require(text.count(anchor) == 1, "Backup form anchor differs")
            old_hash = packager.csp(text)
            text = text.replace(anchor, anchor + "\n   standalone:" + repr(FORM) + ",")
            raw = text.replace(old_hash, packager.phase.script_hash(text)).encode("utf-8")
        files[path] = packager.versioned(path, raw, "preview", release)
    return files


@contextmanager
def serve(profiles, initial, prefix=""):
    active = {"profile": initial, "recovery": False}

    class FixtureServer(ThreadingHTTPServer):
        request_queue_size = 64

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            name = urlsplit(self.path).path
            start = "/" + prefix
            if not name.startswith(start) or "%" in name or "\\" in name or ".." in name.split("/"):
                self.send_error(404)
                return
            name = name.removeprefix(start)
            if name.endswith("/"):
                name += "index.html"
            profile = "archive" if active["recovery"] else active["profile"]
            body = profiles[profile].get(name)
            if body is None:
                self.send_error(404)
                return
            mime = "text/javascript" if name.endswith((".js", ".mjs")) else guess_type(name)[0]
            self.send_response(200)
            self.send_header("Content-Type", mime or "application/octet-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    with FixtureServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", active
        finally:
            server.shutdown()
            thread.join()


def loopback_context(browser, base, **options):
    context = browser.new_context(**options)
    context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    context.route_web_socket("**/*", lambda socket: socket.close())
    return context


def pwa_update(browser, profiles):
    from test_player import backup, button, fixture

    path_prefix = packager.PREFIX
    with serve(profiles, "217", path_prefix) as (base, active), loopback_context(
            browser, base, service_workers="allow", accept_downloads=True) as context:
        page = context.new_page()
        page.goto(base + "/" + path_prefix + PLAYER[1:])
        backup(page, fixture(page, "PG sintetico aggiornamento"))
        button(page, "Conferma importazione").click()
        expect(page.locator(".footer")).to_contain_text("2.1.7 Stable")
        page.wait_for_function("() => Boolean(navigator.serviceWorker.controller)")
        raw, key = page.evaluate("[localStorage.getItem(KEY), KEY]")
        require(raw and key.startswith("twotn-player-personal-document:g3:standalone:"), "Missing v3 preimage")
        for generation, label in (("218", packager.RELEASE), ("217", "2.1.7 Stable")):
            active["profile"] = generation
            page.evaluate("async () => (await navigator.serviceWorker.getRegistration()).update()")
            page.wait_for_function("() => Boolean(swReg?.waiting)")
            button(page.locator("#updateNotice"), "Aggiorna").click()
            button(page, "Applica aggiornamento").click()
            expect(page.locator(".footer")).to_contain_text(label)
            page.wait_for_function("(tag) => caches.keys().then(keys => keys.some(key => key.endsWith(tag)))",
                                   arg=f"{generation}-stable-preview-player")
            require(page.evaluate("[localStorage.getItem(KEY), KEY]") == [raw, key], "Update changed v3 bytes or namespace")
            context.set_offline(True)
            page.reload()
            expect(page.locator(".footer")).to_contain_text(label)
            require(page.evaluate("localStorage.getItem(KEY)") == raw, "Offline reload changed v3 bytes")
            context.set_offline(False)
        button(page, "Impostazioni").click()
        form = page.get_by_role("link", name="Apri modulo backup (nuova scheda)")
        expect(form).to_have_attribute("rel", "noopener noreferrer")
        expect(form).to_have_attribute("href", FORM)
        with page.expect_download() as downloaded:
            button(page, "Esporta personaggio (.json)").click()
        exported = json.loads(Path(downloaded.value.path()).read_bytes())
        require(exported["schema"] == 3 and exported["state"] == json.loads(raw), "Export differs after rollback")

    with serve(profiles, "217", path_prefix) as (base, active), loopback_context(browser, base) as context:
        master = context.new_page()
        master.goto(base + "/" + path_prefix + MASTER[1:] + "?preview=1")
        expect(master.locator("#preview-banner")).to_be_visible(timeout=7000)
        master.wait_for_function("() => Boolean(navigator.serviceWorker.controller)")
        # A controlled initial navigation installs the app's controllerchange listener.
        master.reload()
        expect(master.locator("#preview-banner")).to_be_visible(timeout=7000)
        for generation, label in (("218", packager.RELEASE), ("217", "2.1.7 Stable")):
            active["profile"] = generation
            master.evaluate("() => { void navigator.serviceWorker.getRegistration().then(registration => registration.update()); }")
            expect(master.get_by_role("banner")).to_contain_text(label, timeout=10000)
            expect(master.locator("#preview-banner")).to_be_visible(timeout=7000)
            master.wait_for_function("""(tag) => caches.keys().then(keys => {
                const own=keys.filter(key => key.startsWith('twotn-master-rules:'));
                return own.length===1 && own[0].endsWith(tag) && keys.every(key => !key.startsWith('twotn-player-rules:'));
            })""", arg=f"{generation}-stable-preview-master")


def personal_time(browser, base):
    from test_player import backup, button, fixture, select, setup_master

    with loopback_context(browser, base, service_workers="block") as context:
        master = setup_master(context, base, MASTER)
        player = context.new_page()
        player.goto(base + PLAYER + "?preview=1")
        select(player, 1)
        document = fixture(player, "PG 1")
        document["state"]["profile"]["classes"] = [{"name": "Mago", "level": 1}]
        document["state"]["profile"]["magic"] = player.evaluate("({Mago:magicDefaults('Mago',1)})")
        document["state"]["conditions"] = [{"kind": "dazed", "label": "Frastornato", "until": 1}]
        backup(player, document)
        button(player, "Conferma importazione").click()
        expect(player.locator(".sheet-cover h1")).to_have_text("PG 1")
        player.wait_for_function("() => Boolean(localStorage.getItem(KEY))")
        snapshot = "[S.clock,S.conditions.length,S.load]"
        before = player.evaluate(snapshot)
        require(before == [0, 1, 2], "Unexpected synthetic time preimage")
        button(master, "Calendario").click()
        button(master, "Imposta data iniziale").click()
        expect(player.locator("[data-calendar-progress]")).to_be_visible()
        date = player.locator("[data-calendar-date]")
        old_date = date.inner_text()
        button(master, "+1 giorno").click()
        expect(date).not_to_have_text(old_date)
        master_date = date.inner_text()
        require(player.evaluate(snapshot) == before, "Master date changed personal state")
        player.locator('.nav [data-view="time"]').click()
        expect(player.get_by_role("heading", name="Condizioni e Tempo")).to_be_visible()
        require(player.evaluate(snapshot) == before, "Consultation changed personal state")
        player.locator('[data-act="advance"][data-rounds="1"]').click()
        player.wait_for_function("() => S.clock === 1")
        require(player.evaluate(snapshot) == [1, 0, 2], "Round did not expire only the condition")
        player.locator('[data-act="time"]').click()
        player.locator("#timeForm [name=type]").select_option("sleep")
        expect(player.locator("[data-time-preview]")).to_contain_text("Carico")
        require(player.evaluate("S.clock") == 1, "Preview changed personal time")
        button(player, "Conferma intervallo").click()
        player.wait_for_function("() => S.clock === 4801")
        require(player.evaluate("S.load") == 0 and date.inner_text() == master_date, "Rest or shared date differs")


def check_toasts(v3, browser, base, outcome):
    original = v3["phase"]
    label = "Quota salvata" if outcome == "success" else "Contraccolpo risolto e quota salvata"

    def check_phase(page, state, load):
        original(page, state, load)
        if state == "applied":
            toast = page.locator("#toastRoot")
            expect(toast).to_contain_text(label)
            expect(toast).to_contain_text("apri Rituali nella barra superiore per dichiararla")

    globals_ = v3["ritual"].__globals__
    globals_["phase"] = check_phase
    try:
        v3["ritual"](browser, base, outcome)
    finally:
        globals_["phase"] = original


def qualify(source, out, *, chromium_sandbox=True, executable_path=None):
    entries = verify_runtime(source)
    profiles = {
        "217": preview_files(BASELINE["commit"], "2.1.7 Stable", entries),
        "218": preview_files(source["commit"], packager.RELEASE, entries),
    }
    sys.path.insert(0, str(CI / "b06d3"))
    scripts = {case: runpy.run_path(str(CI / path)) for case, path in {
        "operational": "m0123/test_operational.py", "assisted": "rules/test_assisted_ritual_ui.py",
        "v3": "m0123/test_personal_v3.py",
    }.items()}
    v3 = scripts["v3"]
    @contextmanager
    def fresh_browser(pw):
        browser = pw.chromium.launch(
            executable_path=executable_path, chromium_sandbox=chromium_sandbox,
            args=["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
                  "--no-proxy-server", "--disable-background-networking"],
        )
        try:
            yield browser
        finally:
            browser.close()

    with sync_playwright() as pw:
        with fresh_browser(pw) as browser:
            pwa_update(browser, profiles)
        with fresh_browser(pw) as browser, serve(profiles, "218") as (base, _):
            personal_time(browser, base)
        for case in ("operational", "assisted"):
            screens = out / case
            screens.mkdir()
            with fresh_browser(pw) as browser, serve(profiles, "218") as (base, _):
                scripts[case]["scenario"](browser, base, screens)
        with fresh_browser(pw) as browser, serve(profiles, "218") as (base, _):
            v3["personal"](browser, base)
        for outcome in ("nominal", "ambiguous"):
            with fresh_browser(pw) as browser, serve(profiles, "218") as (base, _):
                v3["ritual"](browser, base, outcome)
        for outcome in ("success", "backlash"):
            with fresh_browser(pw) as browser, serve(profiles, "218") as (base, _):
                check_toasts(v3, browser, base, outcome)
        recovery = dict(profiles["218"])
        worker = PLAYER[1:] + "sw.js"
        previous = b"218-stable-preview-player"
        require(recovery[worker].count(previous) == 1, "Recovery worker anchor differs")
        recovery[worker] = recovery[worker].replace(previous, b"218-stable-personal-g3-recovery")
        archive_path = out / "independent-v3-fixture.zip"
        with ZipFile(archive_path, "x") as archive:
            for name, data in recovery.items():
                archive.writestr(name, data)
        with ZipFile(archive_path) as archive:
            restored = {name: archive.read(name) for name in archive.namelist()}
        require(restored == recovery, "Independent recovery archive differs")
        with fresh_browser(pw) as browser, serve({**profiles, "archive": restored}, "218") as (base, selection):
            v3["ritual"](browser, base, "backlash", selection)
    return ["pwa-player-update-offline-rollback-export", "master-online-forward-rollback", "personal-time",
            "operational", "assisted", "personal", "nominal", "ambiguous", "toast-success", "toast-backlash",
            "independent-v3-recovery"]
