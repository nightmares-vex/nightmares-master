"""Synthetic browser regression for the Player 06D3 and Master 06D2."""
import argparse
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
PLAYER = "/player-200-b06d3-rc/"
MASTER = "/alpha-020-b06d2-rc/"
MASTER_UX = "/alpha-020-b06d3-rc/"
PREVIEW_KEY = "nightmares-master-b06d2-preview-v1"
SW = ROOT / PLAYER.lstrip("/") / "sw.js"
CACHE_VERSION = re.search(r"const CACHE=PREFIX\+'([^']+)';", SW.read_text(encoding="utf-8")).group(1)
UPDATE = CACHE_VERSION + "-fixture"


class Handler(SimpleHTTPRequestHandler):
    update_offer = False

    def log_message(self, *_args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == PLAYER + "sw.js" and self.update_offer:
            body = SW.read_bytes().replace(f"'{CACHE_VERSION}'".encode(), f"'{UPDATE}'".encode())
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == MASTER + "js/firebase-config.js":
            body = b"export const firebaseConfig={}; export const masterUid='NightmaresCISyntheticMaster1';"
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if not path.startswith((PLAYER, MASTER, MASTER_UX)) or ".." in path or "%" in path:
            self.send_error(404)
            return
        super().do_GET()


@contextmanager
def serve():
    with ThreadingHTTPServer(("127.0.0.1", 0), lambda *a, **kw: Handler(*a, directory=ROOT, **kw)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def defer_notifications(page, count):
    popup = page.get_by_role("dialog", name="Nuova comunicazione", exact=True)
    for _ in range(count):
        button(popup, "LEGGI DOPO").click()
    expect(popup).to_be_hidden()


def backup(page, document):
    with page.expect_file_chooser() as chooser:
        button(page, "Importa personaggio").click()
    chooser.value.set_files({"name": "synthetic.json", "mimeType": "application/json",
                             "buffer": json.dumps(document).encode()})


def fixture(page, character="PG dimostrativo 1", stress=3):
    return page.evaluate("""([name, stress]) => {
        const state = blank();
        state.profile = {...profileDefault(), player:'Player sintetico', name, hp:18};
        state.stress=stress;
        state.load=2;
        state.zones[0].w={dc:10,at:0,treated:true,days:1,mode:'rest',failedAt:null};
        state.preExisting={done:true,roll:null};
        return {format:'twotn-player-companion',schema:2,appVersion:'1.0.0',state};
    }""", [character, stress])


def setup_master(ctx, base, path=MASTER, *, roster_button="Carica 7 PG dimostrativi"):
    master = ctx.new_page()
    master.goto(base + path + "?preview=1")
    master.locator("#preview-banner").wait_for()
    button(master, "Personaggi").click()
    button(master, roster_button).click()
    master.get_by_text("Gruppo · 7/7").wait_for()
    button(master, "Account").click()
    for index in range(1, 8):
        master.get_by_label("UID account", exact=True).first.fill(f"local-test-{index}")
        master.once("dialog", lambda dialog: dialog.accept())
        button(master, "Associa").first.click()
        master.get_by_text(f"Associazioni · {index}/7").wait_for()
    return master


def select(page, number):
    page.get_by_label("Identità fittizia").fill(f"local-test-{number}")
    button(page, "Apri anteprima").click()


def personal(ctx, base):
    page = ctx.new_page()
    page.goto(base + PLAYER)
    document = fixture(page, "Scheda sintetica")
    backup(page, {"format":"twotn-player-companion", "schema":999})
    page.get_by_text("Versione del backup non supportata", exact=True).wait_for()
    assert page.evaluate("localStorage.getItem(KEY)") is None
    backup(page, document)
    button(page, "Conferma importazione").click()
    expect(page.locator(".header .name")).to_have_text("Scheda sintetica")
    assert page.evaluate("[S.stress,S.load,S.zones[0].w.days,S.profile.hp]") == [3, 2, 1, 18]
    print("PASS | Rigetto backup non valido e migrazione esplicita 1.0.0", flush=True)

    with page.expect_download() as download:
        button(page, "Impostazioni").click()
        button(page, "Esporta personaggio (.json)").click()
    restored = json.loads(Path(download.value.path()).read_bytes())
    assert restored["state"] == document["state"]
    page.keyboard.press("Escape")
    page.locator(".modalback").wait_for(state="hidden")
    print("PASS | Schema, backup e dati personali preservati", flush=True)

    for width, height in [(390, 844), (844, 390), (768, 1024), (1024, 768)]:
        page.set_viewport_size({"width": width, "height": height})
        for screen in ("Home", "Ferite", "Stress"):
            button(page, screen).click()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert page.get_by_role("button", name="Impostazioni").is_visible()
    print("PASS | Smartphone e tablet nei due orientamenti", flush=True)

    page.evaluate("navigator.serviceWorker.ready")
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    assert page.evaluate("navigator.serviceWorker.controller.scriptURL.endsWith('/player-200-b06d3-rc/sw.js')")
    assert page.evaluate("(async()=> (await caches.keys()).some(k=>k.startsWith('twotn-player-06d3:')))()")
    ctx.set_offline(True)
    page.reload()
    expect(page.locator(".header .name")).to_have_text("Scheda sintetica")
    assert page.evaluate("S.stress") == 3
    assert button(page, "Ferite").is_visible()
    button(page, "Stress").click()
    button(page, "+1").click()
    assert page.evaluate("S.stress") == 4
    ctx.set_offline(False)

    page.evaluate("caches.open('stable-cache-sentinel')")
    Handler.update_offer = True
    try:
        page.evaluate("navigator.serviceWorker.ready.then(reg => reg.update().then(() => null))")
        page.wait_for_function("async () => !!(await navigator.serviceWorker.getRegistration()).waiting")
        expect(page.get_by_text("Aggiornamento disponibile", exact=True)).to_be_visible()
        button(page, "Aggiorna").click()
        button(page, "Applica aggiornamento").click()
        page.wait_for_function("async ([next,previous]) => (await caches.keys()).some(k=>k.endsWith(next)) && !(await caches.keys()).some(k=>k.endsWith(previous))",
                               arg=[":" + UPDATE, ":" + CACHE_VERSION])
        expect(page.locator(".header .name")).to_have_text("Scheda sintetica")
        assert page.evaluate("S.stress") == 4
        assert page.evaluate("caches.has('stable-cache-sentinel')")
    finally:
        Handler.update_offer = False
    print("PASS | PWA isolata, Stress offline e aggiornamento con consenso", flush=True)


def shared(ctx, base):
    master = setup_master(ctx, base)
    players = [ctx.new_page() for _ in range(6)]
    for index, page in enumerate(players, 1):
        page.goto(base + PLAYER + "?preview=1")
        select(page, index)
        page.locator("#campaign-status").get_by_text("Anteprima locale", exact=False).wait_for()
    player = players[0]
    name = player.locator("#campaign-status").inner_text().split(" · ")[0]
    backup(player, fixture(player, name))
    button(player, "Conferma importazione").click()
    expect(player.locator(".header .name")).to_have_text(name)
    assert player.evaluate("S.stress") == 3

    master.evaluate("""async () => {
        const {openPreviewArchive}=await import('./js/preview-store.js');
        const {sendMessage}=await import('./js/messages.js');
        await openPreviewArchive().update(s=>{
            sendMessage(s,{id:'private-a',text:'Privato sintetico A',at:1,recipients:['demo-1']});
            return sendMessage(s,{id:'broadcast-b',text:'Broadcast sintetico',at:2,recipients:Object.keys(s.players)});
        });
    }""")
    defer_notifications(player, 2)
    defer_notifications(players[1], 1)
    player.locator("#campaign-mail-summary").click()
    item = player.locator("article").filter(has_text="Privato sintetico A")
    item.get_by_role("button", name="Ho preso visione").click()
    expect(item.get_by_text("Presa visione confermata.", exact=True)).to_be_visible()
    players[1].locator("#campaign-mail-summary").click()
    expect(players[1].get_by_text("Broadcast sintetico", exact=True)).to_be_visible()
    assert not players[1].get_by_text("Privato sintetico A", exact=True).count()
    master.wait_for_function(f"JSON.parse(localStorage.getItem({PREVIEW_KEY!r})).inboxes['demo-1']['private-a'].read === true")
    print("PASS | Inbox riservata, broadcast e ricevuta condivisa", flush=True)

    button(master, "Sessione").click()
    button(master, "Apri lobby").click()
    for page in players[:4]:
        button(page, "PARTECIPA").click()
    master.get_by_text("Presenze · 4/7").wait_for()
    assert button(master, "Avvia sessione").is_disabled()
    button(players[4], "PARTECIPA").click()
    master.get_by_text("Presenze · 5/7").wait_for()
    button(master, "Avvia sessione").click()
    players[5].get_by_text("Sessione in corso. Non partecipante.", exact=True).wait_for()
    assert not button(players[5], "PARTECIPA").count()
    button(master, "Concludi sessione").click()
    master.get_by_label("EXP complessivi").fill("5003")
    master.once("dialog", lambda dialog: dialog.accept())
    button(master, "Conferma e archivia").click()
    player.get_by_text("Puoi avanzare di livello!", exact=False).wait_for()
    players[5].get_by_text("0 EXP totali", exact=True).wait_for()
    assert not button(player, "Applica avanzamento confermato").is_visible()
    print("PASS | Quorum, congelamento, chiusura, EXP e soglia di livello", flush=True)

    master.evaluate("""async () => {
        const {openPreviewArchive}=await import('./js/preview-store.js');
        await openPreviewArchive().update(s=>{
            s.players['demo-1'].level=2;
            s.progress['demo-1'].level=2;
            s.revision++;
            return s;
        });
    }""")
    button(player, "Applica avanzamento confermato").click()
    player.locator('#levelForm [name="gain"]').fill("4")
    button(player, "Conferma Level Up").click()
    expect(button(player, "Applica avanzamento confermato")).to_be_hidden()
    assert player.evaluate("[totalLevel(), S.profile.hp,S.stress]") == [2, 22, 3]
    select(player, 2)
    expect(player.locator("#campaign-status")).not_to_contain_text(name)
    assert player.evaluate("[S.profile,S.stress,S.load]") == [None, 0, 0]
    select(player, 1)
    expect(player.locator(".header .name")).to_have_text(name)
    assert player.evaluate("[totalLevel(),S.profile.hp,S.stress]") == [2, 22, 3]
    expect(button(player, "Applica avanzamento confermato")).to_be_hidden()
    button(player, "Esci dalla campagna").click()
    assert player.evaluate("S.profile") is None
    assert not player.locator("#campaign-messages article").count()
    print("PASS | Livello Master, benefici una volta, isolamento e disconnessione", flush=True)


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--chrome", type=Path)
    args = cli.parse_args()
    with serve() as base, sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        errors = []
        for test in (personal, shared):
            with browser.new_context() as ctx:
                ctx.set_default_timeout(9000)
                ctx.on("page", lambda page: page.on("pageerror", lambda error: errors.append(str(error))))
                ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
                test(ctx, base)
        assert not errors, errors
        browser.close()
    print(json.dumps({"PASS": 7, "FAIL": 0, "SKIPPED": 0, "BLOCKED": 0}), flush=True)


if __name__ == "__main__":
    main()
