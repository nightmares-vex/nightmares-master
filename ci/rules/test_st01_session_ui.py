"""Targeted Master configuration and session controls using artificial localhost data."""
import argparse
from playwright.sync_api import expect, sync_playwright
from test_browser import MASTER, button, serve


def run(chrome):
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=chrome, chromium_sandbox=True)
        context = browser.new_context(viewport={"width": 1280, "height": 800}, service_workers="block")
        context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
        page = context.new_page()
        confirmations = []
        def accept(dialog):
            confirmations.append(dialog.message)
            dialog.accept()
        page.on("dialog", accept)
        page.goto(base + MASTER + "?preview=1")
        button(page, "Personaggi").click()
        button(page, "Carica PG dimostrativi").click()
        expect(page.get_by_text("Gruppo · 7/7")).to_be_visible()
        panel = page.get_by_role("heading", name="Capacità e quorum").locator("..")
        panel.get_by_label("Capacità PG attivi").fill("9")
        expect(panel.get_by_text("Quorum predefinito: 7")).to_be_visible()
        button(panel, "Attiva configurazione sessioni").click()
        expect(page.get_by_text("Gruppo · 7/9")).to_be_visible()
        panel.get_by_label("Usa un quorum personalizzato").check()
        panel.get_by_label("Quorum personalizzato", exact=True).fill("5")
        button(panel, "Salva configurazione").click()
        expect(page.get_by_text("Configurazione confermata.")).to_be_visible()
        panel.get_by_label("Capacità PG attivi").fill("8")
        button(panel, "Salva configurazione").click()
        expect(page.get_by_text("Gruppo · 7/8")).to_be_visible()
        expect(panel.get_by_label("Quorum personalizzato", exact=True)).to_have_value("5")
        page.reload()
        button(page, "Personaggi").click()
        expect(page.get_by_text("Gruppo · 7/8")).to_be_visible()
        expect(panel.get_by_label("Quorum personalizzato", exact=True)).to_have_value("5")
        page.evaluate("""async () => {
          const { openPreviewArchive } = await import('/alpha-020-b06d2-rc/js/preview-store.js');
          const { transition } = await import('/alpha-020-b06d2-rc/js/transaction.js');
          const archive = openPreviewArchive();
          await archive.update(state => transition(state, state.revision, [
            {type: 'BIND', pg: 'demo-1', uid: 'local-test-1'}
          ]));
        }""")
        button(page, "Sessione").click()
        button(page, "Apri lobby").click()
        expect(page.get_by_text("Lobby aperta", exact=True)).to_be_visible()
        expect(button(page, "Avvia sessione")).to_be_disabled()
        expect(button(page, "Lancia con quorum non raggiunto")).to_have_count(0)
        page.evaluate("""async () => {
          const { openPreviewArchive } = await import('/alpha-020-b06d2-rc/js/preview-store.js');
          const { joinSession } = await import('/alpha-020-b06d2-rc/js/shared-session.js');
          const archive = openPreviewArchive();
          await archive.update(state => joinSession(state, 'local-test-1', 'demo-1', state.current.id));
        }""")
        button(page, "Lancia con quorum non raggiunto").click()
        assert any("Quorum ordinario: 5. Presenti effettivi: 1." in message for message in confirmations)
        expect(page.get_by_text("Sessione in corso", exact=True)).to_be_visible()
        button(page, "Concludi sessione").click()
        button(page, "Conferma e archivia").click()
        page.get_by_text("Sessione 1 · Conclusa", exact=True).click()
        expect(page.get_by_text("Deroga al quorum · 1 presenti su 5 richiesti.")).to_be_visible()
        browser.close()
    print("PASS UI Master: 7/5 storico, migrazione esplicita, 9/7, soglia 5, capacità 8, persistenza, conferma e traccia della deroga.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", required=True)
    run(parser.parse_args().chrome)
