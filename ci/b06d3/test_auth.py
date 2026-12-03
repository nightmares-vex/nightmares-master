"""Browser test against isolated Authentication and Realtime Database emulators."""
import json
import os
from copy import deepcopy
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from test_player import PLAYER, backup, button, fixture, serve


PROJECT = "demo-nightmares-b06d2"
AUTH = "http://127.0.0.1:9099"
DATABASE = "http://127.0.0.1:9000"
ARCHIVE = f"{DATABASE}/campaign/v1/master.json?ns={PROJECT}"
PASSWORD = "synthetic-fixture-only"


def request(url, data=None, method="GET", admin=False):
    parsed = urlsplit(url)
    assert parsed.scheme == "http" and parsed.netloc in {"127.0.0.1:9000", "127.0.0.1:9099"}
    headers = {"Content-Type": "application/json"}
    if admin:
        headers["Authorization"] = "Bearer " + "owner"
    body = None if data is None else json.dumps(data).encode()
    with urlopen(Request(url, data=body, headers=headers, method=method), timeout=10) as response:
        return json.load(response)


def set_state(state):
    request(ARCHIVE, state, "PUT", admin=True)


def get_state():
    return request(ARCHIVE, admin=True)


def make_accounts():
    users = {}
    for index in range(1, 8):
        email = f"test-player-{index}@example.invalid"
        account = request(AUTH + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator-only",
                          {"email": email, "password": PASSWORD}, "POST")
        users[email] = account["localId"]
    return users


def setup_fixture(uids):
    names = {f"pg-{i}": f"PG sintetico {i}" for i in range(1, 7)}
    owners = dict(zip(names, uids[:6], strict=True))
    return {
        "schemaVersion": 1, "revision": 3,
        "players": {pg: {"name": name, "level": 1, "baseXp": 0, "active": True} for pg, name in names.items()},
        "bindings": {uid: pg for pg, uid in owners.items()}, "owners": owners,
        "progress": {pg: {"level": 1, "xp": 0} for pg in names},
        "inboxes": {pg: {"bc": {"text": "Broadcast sintetico", "createdAt": 1, "read": False}} for pg in names},
        "current": {"id": "synth-session", "title": "Sessione sintetica", "state": "lobby", "openedAt": 1},
        "invites": {pg: {"synth-session": {"title": "Sessione sintetica", "state": "lobby", "openedAt": 1, "joined": False}} for pg in names},
    }


def login(ctx, base, email):
    page = ctx.new_page()
    page.goto(base + PLAYER + "?emulator=1")
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill(PASSWORD)
    button(page, "Accedi").click()
    return page


def run():
    assert os.environ.get("FIREBASE_AUTH_EMULATOR_HOST") == "127.0.0.1:9099"
    assert os.environ.get("FIREBASE_DATABASE_EMULATOR_HOST") == "127.0.0.1:9000"
    offline_sdk = os.environ.get("NIGHTMARES_FIREBASE_WEB_SDK")
    users = make_accounts()
    uids = list(users.values())
    state = setup_fixture(uids)
    state["inboxes"]["pg-1"]["private"] = {"text": "Riservato sintetico", "createdAt": 2, "read": False}
    lobby = state.pop("current")
    invites = state.pop("invites")
    set_state(state)
    with serve() as base, sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), chromium_sandbox=True)
        try:
            with browser.new_context() as ctx:
                ctx.set_default_timeout(15000)
                external = []

                def guard(route):
                    url = route.request.url
                    sdk = "https://www.gstatic.com/firebasejs/13.4.0/"
                    if offline_sdk and url.startswith(sdk):
                        name = url.removeprefix(sdk)
                        if name in {"firebase-app.js", "firebase-auth.js", "firebase-database.js"}:
                            route.fulfill(path=Path(offline_sdk) / name, content_type="text/javascript",
                                          headers={"Access-Control-Allow-Origin": "*"})
                        else:
                            external.append(urlsplit(url).hostname)
                            route.abort()
                        return
                    if url.startswith((base + "/", AUTH + "/", DATABASE + "/", sdk)):
                        route.continue_()
                    else:
                        external.append(urlsplit(url).hostname)
                        route.abort()

                ctx.route("**/*", guard)
                retained_join = []

                def route_socket(socket):
                    if urlsplit(socket.url).netloc != "127.0.0.1:9000":
                        socket.close()
                        return
                    server = socket.connect_to_server()

                    def forward(message):
                        try:
                            payload = json.loads(message)
                        except (ValueError, TypeError):
                            payload = None
                        command = payload.get("d") if isinstance(payload, dict) else None
                        request = command.get("b") if isinstance(command, dict) else None
                        if isinstance(request, dict) and request.get("p", "").endswith("/synth-ack/joined") and request.get("d") is True:
                            retained_join.append((server, message))
                        else:
                            server.send(message)

                    socket.on_message(forward)

                ctx.route_web_socket("**/*", route_socket)
                pages = [login(ctx, base, email) for email in users]
                pages[6].get_by_text("Nessun personaggio associato", exact=False).wait_for()
                for number, page in enumerate(pages[:6], 1):
                    expect(page.locator("#campaign-status")).to_contain_text(f"PG sintetico {number} · Livello 1")
                print("PASS | Accesso Firebase e associazione effettiva, account non associato", flush=True)

                first = pages[0]
                backup(first, fixture(first, "PG sintetico 1", stress=4))
                button(first, "Conferma importazione").click()
                expect(first.locator(".header .name")).to_have_text("PG sintetico 1")
                first.locator("#campaign-mail-summary").click()
                first.locator("article").filter(has_text="Riservato sintetico").get_by_role("button", name="Ho preso visione").click()
                first.get_by_text("Presa visione confermata.", exact=True).wait_for()
                pages[1].locator("#campaign-mail-summary").click()
                pages[1].get_by_text("Broadcast sintetico", exact=True).wait_for()
                assert not pages[1].get_by_text("Riservato sintetico", exact=True).count()
                assert get_state()["inboxes"]["pg-1"]["private"]["read"] is True
                print("PASS | Autorizzazioni inbox, broadcast e ricevuta confermata da RTDB", flush=True)

                state = get_state()
                state["current"] = {**lobby, "id": "synth-ack"}
                state["invites"] = {pg: {"synth-ack": deepcopy(box["synth-session"])} for pg, box in invites.items()}
                set_state(state)
                dialog = first.get_by_role("dialog", name="Sessione lanciata")
                expect(dialog).to_be_visible()
                button(dialog, "PARTECIPA").click()
                expect(dialog.get_by_text("Conferma in corso…", exact=True)).to_be_visible()
                expect(button(dialog, "PARTECIPA")).to_be_disabled()
                assert get_state()["invites"]["pg-1"]["synth-ack"]["joined"] is False
                # Flush pending browser-protocol events before releasing the retained transaction.
                first.wait_for_function("document.querySelector('#session-invite-dialog').open")
                assert len(retained_join) == 1
                server, message = retained_join.pop()
                server.send(message)
                expect(dialog).to_be_hidden()
                assert get_state()["invites"]["pg-1"]["synth-ack"]["joined"] is True
                print("PASS | Il modale attende la conferma del server RTDB prima di chiudersi", flush=True)

                state = get_state()
                state["current"], state["invites"] = lobby, invites
                set_state(state)

                # Schedule one click per tab for the same instant, then verify all server confirmations.
                when = first.evaluate("Date.now() + 1500")
                for page in pages[:5]:
                    button(page, "PARTECIPA").wait_for()
                    button(page, "PARTECIPA").evaluate("(button, at) => { setTimeout(() => button.click(), at - Date.now()); }", when)
                for page in pages[:5]:
                    page.get_by_text("Partecipazione confermata. In attesa del Master.", exact=True).wait_for()
                state = get_state()
                assert sum(box["synth-session"]["joined"] for box in state["invites"].values()) == 5
                assert state["invites"]["pg-6"]["synth-session"]["joined"] is False
                print("PASS | Cinque adesioni concorrenti confermate dall’emulatore RTDB", flush=True)

                ctx.set_offline(True)
                expect(first.locator("#campaign-status")).to_contain_text("offline")
                expect(first.locator("#campaign-mail")).to_be_hidden()
                expect(first.locator(".header .name")).to_have_text("PG sintetico 1")
                assert not button(pages[5], "PARTECIPA").is_visible()
                ctx.set_offline(False)
                expect(first.locator("#campaign-status")).to_contain_text("sincronizzata", timeout=20000)
                expect(first.locator("#campaign-mail-summary")).to_contain_text("Messaggi")
                expect(first.get_by_role("dialog", name="Sessione lanciata")).to_be_hidden()
                assert get_state()["invites"]["pg-6"]["synth-session"]["joined"] is False
                print("PASS | Riconnessione con aggiornamento, senza adesioni offline", flush=True)

                state = get_state()
                old_uid = uids[0]
                state.pop("current")
                state.pop("invites")
                state["players"]["pg-1"].update(active=False, archiveReason="deceased")
                state["bindings"].pop(old_uid)
                state["owners"].pop("pg-1")
                state["revision"] += 1
                set_state(state)
                expect(first.locator("#campaign-status")).to_contain_text("Nessun personaggio associato")
                assert not first.locator(".header .name").count()
                assert not first.locator("#campaign-messages article").count()
                state["players"]["pg-new"] = {"name": "PG sostituto", "level": 1, "baseXp": 0, "active": True}
                state["progress"]["pg-new"] = {"level": 1, "xp": 0}
                state["bindings"][old_uid] = "pg-new"
                state["owners"]["pg-new"] = old_uid
                state["revision"] += 1
                set_state(state)
                expect(first.locator("#campaign-status")).to_contain_text("PG sostituto · Livello 1")
                assert first.evaluate("[S.profile,S.stress,S.load]") == [None, 0, 0]
                assert first.evaluate("Object.keys(localStorage).some(k=>k.endsWith(':pg-1'))")
                button(first, "Esci dalla campagna").click()
                expect(first.get_by_label("Email")).to_be_visible()
                assert not external, external
                print("PASS | Revoca, morte, sostituzione, conservazione locale e logout", flush=True)
        finally:
            browser.close()
    print(json.dumps({"PASS": 6, "FAIL": 0, "SKIPPED": 0, "BLOCKED": 0}), flush=True)


if __name__ == "__main__":
    run()
