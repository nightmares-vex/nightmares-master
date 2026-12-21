"""M012.3 Player presentation checks on the actual loopback entry point."""
import argparse
import base64
import json
from hashlib import sha256
from mimetypes import guess_type
from pathlib import Path
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


CI = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CI / "rules"))
from test_browser import MASTER, PLAYER, serve
from test_player import backup, button, fixture, select


VIEWPORTS = {
    "desktop": (1440, 900),
    "tablet-landscape": (1280, 800),
    "tablet-portrait": (800, 1280),
    "smartphone": (390, 844),
}
ACCENTS = {
    "Barbaro": "#c27b6d", "Bardo": "#bf9a62", "Chierico": "#d8d3c3", "Druido": "#91ac85",
    "Guerriero": "#91a0ae", "Ladro": "#ad9bbb", "Mago": "#92acd6", "Monaco": "#b29476",
    "Paladino": "#cbb274", "Ranger": "#87ada3", "Stregone": "#c28eb0",
}
PORTRAIT = CI.parent / "docs/M012.1-R1/evidence/prototype/ritratto.png"


def context(browser, base, *, workers="block"):
    session = browser.new_context(accept_downloads=True, service_workers=workers)
    session.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    return session


def viewport(page, name):
    width, height = VIEWPORTS[name]
    page.set_viewport_size({"width": width, "height": height})


def import_sheet(page, name, level=3):
    source = fixture(page, name)
    profile = source["state"]["profile"]
    profile.update(
        attrs=[10, 10, 12, 16, 10, 10],
        classes=[{"name": "Mago", "level": level}],
        conc=5,
        portrait="data:image/png;base64," + base64.b64encode(PORTRAIT.read_bytes()).decode("ascii"),
    )
    profile["magic"] = page.evaluate("level => ({Mago:magicDefaults('Mago',level,[10,10,12,16,10,10])})", level)
    backup(page, source)
    button(page, "Conferma importazione").click()
    expect(page.locator(".sheet-cover h1")).to_have_text(name)
    return source


def nav(page, name):
    return button(page.get_by_role("navigation", name="Scheda personale", exact=True), name)


def no_overflow(page):
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


def capture(page, screens, name):
    no_overflow(page)
    page.screenshot(path=screens / f"{name}.png", animations="disabled")


def fonts(session, page):
    cdp = session.new_cdp_session(page)
    try:
        cdp.send("DOM.enable")
        cdp.send("CSS.enable")
        root = cdp.send("DOM.getDocument")["root"]["nodeId"]
        result = {}
        for role, selector in {"heading": ".sheet-cover h1", "control": ".sheet-controls button"}.items():
            node = cdp.send("DOM.querySelector", {"nodeId": root, "selector": selector})["nodeId"]
            declared = page.locator(selector).evaluate("node => getComputedStyle(node).fontFamily")
            actual = cdp.send("CSS.getPlatformFontsForNode", {"nodeId": node})["fonts"]
            result[role] = {"declared": declared, "resolved": actual}
        allowed = {"palatino linotype", "palatino", "book antiqua", "georgia"}
        assert "Palatino Linotype" in result["heading"]["declared"]
        assert any(row["familyName"].lower() in allowed for row in result["heading"]["resolved"]), result
        assert result["control"]["resolved"], result
        assert page.locator(".sheet-cover h1").evaluate("node => getComputedStyle(node).fontSize") == "23px"
        return result
    finally:
        cdp.detach()


def check_targets(page):
    controls = page.locator(".header button,.sheet-controls a,.nav button").evaluate_all(
        """items => items.filter(node => node.getClientRects().length).map(node => {
            const rect=node.getBoundingClientRect();
            return [node.textContent.trim() || node.getAttribute('aria-label'),rect.width,rect.height];
        })"""
    )
    assert all(width >= 44 and height >= 44 for _, width, height in controls), controls


def class_mapping(page):
    rows = []
    for name, accent in ACCENTS.items():
        page.evaluate(
            """name => {
                const state=blank();
                const current=profileDefault();
                current.name='Scheda campione';
                current.player='Player sintetico';
                current.classes=[{name,level:3}];
                current.magic=Object.fromEntries(eligible(current).map(key=>[key,magicDefaults(key,3)]));
                state.profile=current;
                S=state;
                navigate('home');
            }""",
            name,
        )
        color = page.locator(".sheet-cover").evaluate(
            """node => ({
                accent:getComputedStyle(node).getPropertyValue('--accent').trim(),
                border:getComputedStyle(node).borderTopColor
            })"""
        )
        red, green, blue = (int(accent[index:index+2],16) for index in (1,3,5))
        assert color == {"accent": accent, "border": f"rgb({red}, {green}, {blue})"}, (name, color)
        no_overflow(page)
        rows.append({"class": name, **color})
    return rows


def personal(browser, base, screens):
    results = {}
    with context(browser, base) as session:
        page = session.new_page()
        page.goto(base + PLAYER)
        capture(page, screens, "player-empty-desktop")
        source = import_sheet(page, "Scheda sintetica M012.3")
        expect(page.locator("#toastRoot")).to_be_empty(timeout=7000)
        expect(page.locator(".sheet-stats")).to_contain_text("18 PF massimi")
        expect(page.locator(".sheet-stats")).to_contain_text("10 Soglia di Trauma")
        expect(page.locator(".sheet-cover img")).to_have_count(1)
        for name in VIEWPORTS:
            viewport(page, name)
            page.evaluate("window.scrollTo(0,0)")
            capture(page, screens, f"player-home-{name}")
            check_targets(page)
            result = fonts(session, page)
            entry = button(page, "Scheda")
            entry.focus()
            page.keyboard.press("Enter")
            editor = page.get_by_role("dialog", name="Modifica personaggio", exact=True)
            expect(editor.get_by_label("Nome personaggio")).to_have_value("Scheda sintetica M012.3")
            expect(button(editor, "Chiudi")).to_be_focused()
            page.keyboard.press("Shift+Tab")
            expect(button(editor, "Salva modifiche")).to_be_focused()
            page.keyboard.press("Tab")
            expect(button(editor, "Chiudi")).to_be_focused()
            capture(page, screens, f"player-sheet-{name}")
            page.keyboard.press("Escape")
            expect(editor).to_have_count(0)
            expect(entry).to_be_focused()

            nav(page, "Ferite").click()
            expect(page.locator("svg.engraved")).to_have_attribute("aria-label", "Tavola anatomica maschile")
            expect(page.locator(".anatomy button.zone")).to_have_count(6)
            if name != "smartphone":
                left = page.locator(".layout-main > .left").bounding_box()
                right = page.locator(".layout-main > .right").bounding_box()
                assert left["x"] < right["x"] and abs(left["y"]-right["y"]) <= 1
            capture(page, screens, f"player-wounds-{name}")

            nav(page, "Stress").click()
            expect(page.locator(".layout-main .stressbar span")).to_have_text([str(i) for i in range(1,11)])
            expect(page.locator(".layout-main .stressbar span.on")).to_have_count(3)
            capture(page, screens, f"player-stress-{name}")

            nav(page, "Carico Magico").click()
            expect(page.locator(".magic-layout")).to_contain_text("Concentrazione ordinaria")
            expect(page.locator(".magic-layout .slots button")).to_have_count(3)
            capture(page, screens, f"player-magic-{name}")

            nav(page, "Home").click()
            expect(page.locator(".nav [aria-current=page]")).to_have_text("Home")
            result["themes"] = class_mapping(page)
            page.evaluate("snapshot => { S=snapshot; navigate('home') }", source["state"])
            results[name] = result

        page.evaluate("S.profile.sex='Femmina'")
        nav(page, "Ferite").click()
        expect(page.locator("svg.engraved")).to_have_attribute("aria-label", "Tavola anatomica femminile")
        page.evaluate("snapshot => {S=snapshot; navigate('home')}", source["state"])
        page.evaluate("""() => {
            S.profile.classes.unshift({name:'Guerriero',level:1});
            render();
        }""")
        expect(nav(page, "Carico Magico")).to_be_visible()
        assert page.locator("html").evaluate("node=>node.style.getPropertyValue('--accent')") == ACCENTS["Guerriero"]
        page.evaluate("S.profile.magic.Mago.enabled=false; render()")
        expect(nav(page, "Carico Magico")).to_have_count(0)
        expect(page.locator(".homegrid [data-view=magic]")).to_have_count(0)
        page.evaluate("snapshot => {S=snapshot; navigate('home')}", source["state"])

        button(page, "Impostazioni").click()
        with page.expect_download() as downloaded:
            button(page, "Esporta personaggio (.json)").click()
        restored = json.loads(downloaded.value.path().read_bytes())
        assert restored["schema"] == 3
        state = restored["state"]
        assert state.pop("personal")["scope"].endswith(":standalone:local")
        assert state == dict(source["state"], version=3)
    return results


def campaign(browser, base, screens):
    with context(browser, base) as session:
        master = session.new_page()
        master.goto(base + MASTER + "?preview=1")
        master.locator("#preview-banner").wait_for()
        button(master, "Personaggi").click()
        button(master, "Carica 7 PG dimostrativi").click()
        master.get_by_text("Gruppo · 7/7").wait_for()
        button(master, "Account").click()
        owner = master.locator(".player-line").filter(has=master.get_by_text("PG 1", exact=True))
        owner.get_by_label("UID account", exact=True).fill("local-test-1")
        master.once("dialog", lambda dialog: dialog.accept())
        button(owner, "Associa").click()
        expect(owner.get_by_text("UID: local-test-1", exact=True)).to_be_visible()
        button(master, "Calendario").click()
        button(master, "Imposta data iniziale").click()

        page = session.new_page()
        viewport(page, "smartphone")
        page.goto(base + PLAYER + "?preview=1")
        select(page, 1)
        expect(page.locator("#campaign-status")).to_contain_text("Anteprima locale")
        import_sheet(page, "PG 1", level=1)
        expect(page.locator("#toastRoot")).to_be_empty(timeout=7000)
        assert page.locator("main.wrap").evaluate(
            """node => !!(node.querySelector('.sheet-cover').compareDocumentPosition(node.querySelector('#campaign')) &
            Node.DOCUMENT_POSITION_FOLLOWING)"""
        )
        link = page.get_by_role("link", name="Campagna", exact=True)
        link.focus()
        page.keyboard.press("Enter")
        expect(page.locator("#campaign-title")).to_be_focused()
        expect(page.locator("[data-calendar-date]")).to_contain_text("Giorno 94")
        expect(page.locator("[data-calendar-progress]")).to_be_visible()
        capture(page, screens, "player-campaign-smartphone")
        viewport(page, "desktop")
        page.locator("#campaign-title").scroll_into_view_if_needed()
        capture(page, screens, "player-campaign-desktop")
        master.evaluate("""async () => {
            const {openPreviewArchive}=await import('../alpha-020-b06d2-rc/js/preview-store.js');
            const {sendMessage}=await import('../alpha-020-b06d2-rc/js/messages.js');
            await openPreviewArchive().update(state=>sendMessage(state,{
                id:'m0123-ui-fixture',text:'Comunicazione sintetica M012.3',at:10,recipients:['demo-1']
            }));
        }""")
        popup = page.get_by_role("dialog", name="Nuova comunicazione", exact=True)
        button(popup, "LEGGI").click()
        popup = page.get_by_role("dialog", name="Comunicazione riservata", exact=True)
        expect(popup.get_by_text("Comunicazione sintetica M012.3", exact=True)).to_be_visible()
        capture(page, screens, "player-messages-desktop")
        button(popup, "Chiudi comunicazione").click()
        button(master, "Account").click()
        owner = master.locator(".player-line").filter(has=master.get_by_text("PG 1", exact=True))
        master.once("dialog", lambda dialog: dialog.accept())
        button(owner, "Revoca associazione").click()
        expect(page.locator("#campaign-calendar")).to_be_hidden()
        expect(page.locator(".sheet-cover")).to_have_count(0)
        expect(page.locator("#campaign-messages")).to_be_empty()
        capture(page, screens, "player-revoked-desktop")


def login_ui(browser, base, screens):
    master_uid, player_uid, unbound_uid = ("M" * 28, "P" * 28, "U" * 28)
    modules = {
        "/__nightmares-local/profile.mjs":
            "export const firebaseConfig={projectId:'demo-nightmares-b06d2',apiKey:'emulator-only',"
            "databaseURL:'https://demo-nightmares-b06d2-default-rtdb.firebaseio.com'};"
            f"export const masterUid={json.dumps(master_uid)};",
        "/alpha-020-b06d2-rc/js/firebase-config.js":
            f"export const masterUid={json.dumps(master_uid)};export const firebaseConfig={{}};",
        "/__nightmares-local/sdk/firebase-app.js": "export const initializeApp=()=>({});",
        "/__nightmares-local/sdk/firebase-auth.js": """
const fixture = globalThis.loginFixture = { signouts: 0, reads: [], holdBinding:false };
let observer;
export const browserSessionPersistence = {};
export const initializeAuth = () => ({currentUser: null});
export const connectAuthEmulator = () => {};
export function onAuthStateChanged(auth, fn) { observer = fn; queueMicrotask(() => fn(null)); }
export async function signInWithEmailAndPassword(auth, email, password) {
    if (password !== 'synthetic-fixture-only') throw Error('SYNTHETIC_REJECTED');
    const ids = { 'player@example.invalid': 'P'.repeat(28), 'master@example.invalid': 'M'.repeat(28),
                  'unbound@example.invalid': 'U'.repeat(28), 'second@example.invalid': 'Q'.repeat(28) };
    if (!ids[email]) throw Error('SYNTHETIC_REJECTED');
    auth.currentUser = {uid: ids[email]};
    observer(auth.currentUser);
}
export async function signOut(auth) { fixture.signouts++; auth.currentUser = null; observer(null); }
""",
        "/__nightmares-local/sdk/firebase-database.js": """
export const forceWebSockets = () => {};
export const getDatabase = () => ({});
export const connectDatabaseEmulator = () => {};
export const ref = (_, path) => path;
export function onValue(path, callback) {
    globalThis.loginFixture.reads.push(path);
    const values = { '.info/connected': true,
        ['campaign/v1/master/bindings/' + 'P'.repeat(28)]: 'pg-artificial',
        'campaign/v1/master/players/pg-artificial': {active:true,name:'PG sintetico',level:1},
        ['campaign/v1/master/bindings/' + 'Q'.repeat(28)]: 'pg-second',
        'campaign/v1/master/players/pg-second': {active:true,name:'PG sintetico secondo',level:1} };
    let active = true;
    const deliver = () => { if (active) callback({val: () => values[path] ?? null}); };
    if (path.endsWith('/'+'P'.repeat(28)) && loginFixture.holdBinding) loginFixture.releaseBinding=deliver;
    else queueMicrotask(deliver);
    return () => { active = false; };
}
""",
    }

    def serve_module(route):
        route.fulfill(content_type="application/javascript", body=modules[urlsplit(route.request.url).path])

    with context(browser, base) as session:
        for path in modules:
            session.route(base + path, serve_module)
        master = session.new_page()
        master.goto(base + MASTER)
        expect(master.locator("#login")).to_be_visible()
        for name in ("tablet-landscape", "tablet-portrait"):
            viewport(master, name)
            expect(master.locator("#login-button")).to_have_class("primary")
            assert master.locator("#login").evaluate("el => el.clientWidth <= 440")
            capture(master, screens, f"master-login-reference-{name}")
        master.close()

        page = session.new_page()
        page.goto(base + PLAYER + "?emulator=1")
        form = page.locator("#campaign-login")
        email = form.get_by_label("Email", exact=True)
        password = form.get_by_label("Password", exact=True)
        submit = button(form, "Accedi")
        status = page.locator("#campaign-status")
        expect(form).to_be_visible()
        expect(form).to_have_accessible_name("Player Companion")
        expect(form).to_have_attribute("aria-describedby", "campaign-status")
        expect(email).to_have_attribute("autocomplete", "username")
        expect(password).to_have_attribute("autocomplete", "current-password")
        expect(submit).to_have_class("primary")
        for name in VIEWPORTS:
            viewport(page, name)
            form.scroll_into_view_if_needed()
            email_box, password_box, submit_box = (field.bounding_box() for field in (email, password, submit))
            assert email_box["y"] + email_box["height"] <= password_box["y"]
            assert password_box["y"] + password_box["height"] <= submit_box["y"]
            assert all(box["height"] >= 44 for box in (email_box, password_box, submit_box))
            assert form.evaluate("el => el.scrollWidth <= el.clientWidth && el.clientWidth <= 440")
            no_overflow(page)
            capture(page, screens, f"player-login-{name}")

        email.fill("player@example.invalid")
        password.fill("artificial-invalid")
        password.focus()
        page.keyboard.press("Tab")
        expect(submit).to_be_focused()
        page.keyboard.press("Enter")
        expect(status).to_contain_text("Accesso non riuscito")
        expect(password).to_have_value("")
        expect(submit).to_be_enabled()

        email.fill("master@example.invalid")
        password.fill("synthetic-fixture-only")
        submit.click()
        page.wait_for_function("loginFixture.signouts === 1")
        expect(form).to_be_visible()
        assert page.evaluate("loginFixture.reads") == []

        email.fill("unbound@example.invalid")
        password.fill("synthetic-fixture-only")
        submit.click()
        expect(status).to_contain_text("Nessun personaggio associato")
        button(page, "Esci dalla campagna").click()
        expect(form).to_be_visible()

        email.fill("player@example.invalid")
        password.fill("synthetic-fixture-only")
        submit.click()
        expect(form).to_be_hidden()
        expect(status).to_contain_text("PG sintetico · Livello 1")
        reads = page.evaluate("loginFixture.reads")
        assert f"campaign/v1/master/bindings/{player_uid}" in reads
        assert f"campaign/v1/master/bindings/{unbound_uid}" in reads
        assert f"campaign/v1/master/bindings/{master_uid}" not in reads
        assert "campaign/v1/master" not in reads
        button(page, "Esci dalla campagna").click()
        expect(form).to_be_visible()
        expect(email).to_have_value("")
        expect(password).to_have_value("")
        import_sheet(page, "Scheda sintetica login")
        session.set_offline(True)
        expect(form).to_be_hidden()
        expect(page.locator(".sheet-cover h1")).to_have_text("Scheda sintetica login")
        session.set_offline(False)
        expect(form).to_be_visible()


    hosted_login_ui(browser, screens, modules)


def hosted_login_ui(browser, screens, sdk_modules):
    sys.path.insert(0, str(CI))
    import phase_a_profile as projection
    import operational_profile as operational
    from common import FIXTURES
    from package_rc import project_staging_wip

    sdk_url = "https://www.gstatic.com/firebasejs/13.4.0/"
    identities = {"master": "M" * 28, "reserved_player": FIXTURES["identities"]["reserved_player"]}
    for namespace in ("staging", "definitive"):
        origin = f"https://r07-artificial-{namespace}.invalid"
        config = {"projectId": f"r07-synthetic-{namespace}",
                  "authDomain": f"r07-auth-{namespace}.invalid",
                  "databaseURL": f"https://r07-db-{namespace}.invalid"}
        definition = None
        if namespace == "definitive":
            site = "r07-artificial-definitive"
            origin = f"https://{site}.web.app"
            config = {"projectId": "r07-artificial-project",
                      "authDomain": "r07-artificial-project.firebaseapp.com",
                      "databaseURL": "https://r07-artificial-project-default-rtdb.europe-west1.firebasedatabase.app"}
            fingerprint = sha256(identities["master"].encode("ascii")).hexdigest()
            document = {"schema": 1, "profile": operational.DEFINITIVE, "origin": origin, "site": site,
                        **config, "masterUid": identities["master"], "masterUidSha256": fingerprint}
            definition = operational.Definition(operational.DEFINITIVE, origin, site, config["projectId"],
                                                config["authDomain"], config["databaseURL"], identities["master"],
                                                fingerprint, sha256(json.dumps(document, sort_keys=True).encode()).hexdigest())
        unexpected = []

        def serve_hosted(route):
            url = route.request.url
            if url.startswith(sdk_url):
                body = sdk_modules.get("/__nightmares-local/sdk/" + url.removeprefix(sdk_url))
                if body is not None:
                    route.fulfill(content_type="text/javascript", body=body,
                                  headers={"Access-Control-Allow-Origin": "*"})
                    return
            if url == origin + "/__/firebase/init.json":
                route.fulfill(json={**config, "apiKey": "AIza" + "X" * 35})
                return
            if url.startswith(origin + "/nightmares-master/"):
                path = urlsplit(url).path.removeprefix("/nightmares-master/")
                if path.endswith("/"):
                    path += "index.html"
                if ".." not in path.split("/") and path.startswith(("player-050-rules-rc/", "alpha-020-b06d2-rc/", "alpha-050-rules-rc/")):
                    source = CI.parent / path
                    if source.is_file():
                        raw = source.read_bytes()
                        if path in projection.STAGE_FILES and not path.endswith("/sw.js"):
                            raw = (operational.project(path, raw, identities, definition) if definition else
                                   projection.project_hosting(path, raw, identities, origin, config, True))
                        if namespace == "staging" and path == projection.DEPLOYMENT:
                            raw = project_staging_wip(raw, True)
                        route.fulfill(content_type="text/javascript" if source.suffix in {".js", ".mjs"}
                                      else guess_type(path)[0] or "application/octet-stream", body=raw)
                        return
            unexpected.append(urlsplit(url).hostname)
            route.abort()

        with browser.new_context(service_workers="block") as session:
            session.route("**/*", serve_hosted)
            session.route_web_socket("**/*", lambda socket: socket.close())
            page = session.new_page()
            page.add_init_script("""
                window.preAccessVisibleFrames=0;
                window.watchAccess=true;
                const check=()=>{
                    const app=document.getElementById('app');
                    if(window.watchAccess && app && app.getClientRects().length &&
                        app.querySelector('main, form, nav'))window.preAccessVisibleFrames++;
                    requestAnimationFrame(check);
                };
                requestAnimationFrame(check);
            """)
            page.goto(origin + "/nightmares-master" + PLAYER)
            access = page.locator("#player-access")
            form = page.locator("#campaign-login")
            email, password = form.get_by_label("Email"), form.get_by_label("Password")
            submit = button(form, "Accedi")
            status = page.locator("#campaign-status")
            logout = button(page, "Esci dalla campagna")

            def locked():
                expect(access).to_be_visible()
                expect(page.locator("#app")).to_be_hidden()
                expect(page.locator("#profileForm")).to_have_count(0)
                expect(page.locator("#campaign")).to_be_hidden()
                expect(page.locator(".sheet-cover")).to_have_count(0)
                expect(access.locator("#player-access-version")).to_have_text("2.0.0 Stable")

            def sign_in(account, secret="synthetic-fixture-only"):
                email.fill(account + "@example.invalid")
                password.fill(secret)
                submit.click()

            expect(form).to_be_visible()
            locked()
            for name in ("tablet-landscape", "tablet-portrait"):
                viewport(page, name)
                assert access.locator(".player-access-panel").evaluate(
                    "el => el.clientWidth <= 440 && el.scrollWidth <= el.clientWidth")
                no_overflow(page)
                capture(page, screens, f"player-hosted-{namespace}-{name}")
            sign_in("player", "artificial-invalid")
            expect(status).to_contain_text("Accesso non riuscito")
            expect(password).to_have_value("")
            locked()
            sign_in("unbound")
            expect(status).to_contain_text("Nessun personaggio associato")
            locked()
            expect(logout).to_be_visible()
            logout.click()
            expect(form).to_be_visible()
            locked()
            page.evaluate("loginFixture.holdBinding=true")
            sign_in("player")
            page.wait_for_function("typeof loginFixture.releaseBinding === 'function'")
            locked()
            assert page.evaluate("preAccessVisibleFrames") == 0
            page.evaluate("watchAccess=false; loginFixture.holdBinding=false; loginFixture.releaseBinding()")
            expect(status).to_contain_text("PG sintetico · Livello 1")
            expect(access).to_be_hidden()
            expect(page.locator("#app")).to_be_visible()
            backup(page, fixture(page, "PG sintetico"))
            button(page, "Conferma importazione").click()
            expect(page.locator(".sheet-cover h1")).to_have_text("PG sintetico")
            saved_key = page.evaluate("KEY")
            saved = page.evaluate("localStorage.getItem(KEY)")
            assert saved_key.startswith(f"twotn-player-personal-document:g3:{namespace}:pg:")
            session.set_offline(True)
            expect(status).to_contain_text("offline")
            expect(page.locator(".sheet-cover h1")).to_have_text("PG sintetico")
            expect(access).to_be_hidden()
            session.set_offline(False)
            expect(status).to_contain_text("sincronizzata")
            assert page.evaluate("localStorage.getItem(KEY)") == saved
            logout.click()
            expect(form).to_be_visible()
            locked()
            sign_in("second")
            expect(status).to_contain_text("PG sintetico secondo")
            expect(access).to_be_hidden()
            expect(page.locator(".sheet-cover")).to_have_count(0)
            assert page.evaluate("KEY") != saved_key
            logout.click()
            expect(form).to_be_visible()
            locked()
            sign_in("player")
            expect(page.locator(".sheet-cover h1")).to_have_text("PG sintetico")
            assert page.evaluate("localStorage.getItem(KEY)") == saved
            logout.click()
            expect(form).to_be_visible()
            locked()
            session.set_offline(True)
            expect(status).to_contain_text("offline")
            locked()
            session.set_offline(False)
            expect(form).to_be_visible()
            locked()
            assert not unexpected, unexpected
        print(f"PASS | Accesso dedicato {namespace}: flash, errori, binding, logout, offline e cambio account", flush=True)


def offline(browser, base, screens):
    with context(browser, base, workers="allow") as session:
        page = session.new_page()
        viewport(page, "smartphone")
        page.goto(base + PLAYER)
        import_sheet(page, "Scheda sintetica offline")
        page.wait_for_function("navigator.serviceWorker.controller !== null")
        session.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        expect(page.locator(".sheet-cover h1")).to_have_text("Scheda sintetica offline")
        expect(page.locator(".connectionState")).to_have_text("Offline")
        expect(page.locator("#campaign-calendar")).to_be_hidden()
        capture(page, screens, "player-offline-smartphone")
        session.set_offline(False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", required=True)
    parser.add_argument("--screens", type=Path, required=True)
    args = parser.parse_args()
    args.screens.mkdir(parents=True, exist_ok=True)
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        result = personal(browser, base, args.screens)
        print("PASS | Copertina, Scheda, Ferite, Stress, Carico, accessi diretti e temi 44/44", flush=True)
        campaign(browser, base, args.screens)
        print("PASS | Accesso Campagna, disclosure, messaggi, calendario e revoca", flush=True)
        login_ui(browser, base, args.screens)
        print("PASS | Login Player accessibile, errori, binding artificiale, logout e scheda offline", flush=True)
        offline(browser, base, args.screens)
        print("PASS | Riapertura PWA offline con scheda locale e calendario assente", flush=True)
        browser.close()
    (args.screens / "player-ui-qualification.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
