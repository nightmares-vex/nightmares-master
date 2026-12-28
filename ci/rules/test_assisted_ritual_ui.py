"""Exercise the existing Master and Player entry points with synthetic preview accounts."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from test_browser import MASTER, PLAYER, button, serve
from test_player import backup, fixture, select, setup_master
from test_travel_ui import context


SPELL = 'Risonanza artificiale Q17'
SOLO = 'Eco artificiale S28'


def notice(page, spell=SPELL):
    return page.locator('#campaign-rituals article').filter(has_text=spell)


def sheet(page):
    return page.evaluate("""() => {
        const {personal, ...state} = JSON.parse(localStorage.getItem(KEY));
        return state;
    }""")


def open_inbox(page):
    panel = page.locator('#campaign-rituals')
    popup = page.locator('#ritual-notification-dialog')
    if popup.is_visible():
        button(popup, 'PIÙ TARDI').click()
    if not panel.evaluate('node => node.open'):
        panel.locator(':scope > summary').click()


def screenshots(page, path):
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
    page.screenshot(path=path)


def scenario(browser, base, screens):
    with context(browser, base, viewport={'width': 1440, 'height': 1000}, service_workers='block') as ctx:
        ctx.add_init_script("""(() => {
            window.personalWrites = 0;
            for (const method of ['setItem', 'removeItem']) {
                const original = Storage.prototype[method];
                Storage.prototype[method] = function (key, ...args) {
                    if (this === localStorage && String(key).startsWith('twotn-player-personal-document:g3:')) personalWrites++;
                    return original.call(this, key, ...args);
                };
            }
        })()""")
        master = setup_master(ctx, base, MASTER, roster_button="Carica PG dimostrativi")
        button(master, 'Rituali').click()
        panel = master.locator('#ritual-module')
        expect(button(panel, 'Configura rituale')).to_have_count(0)
        button(master, 'Sessione').click()
        button(master, 'Apri lobby').click()
        players = []
        for n in range(1, 6):
            page = ctx.new_page()
            page.goto(base + PLAYER + '?preview=1')
            select(page, n)
            button(page, 'PARTECIPA').click()
            players.append(page)
        button(master, 'Avvia sessione').click()
        lead, helper, third, outsider, _ = players
        expect(lead.get_by_text('Durata reale indicativa', exact=False)).to_be_visible()
        lead.set_viewport_size({'width': 390, 'height': 844})
        helper.set_viewport_size({'width': 820, 'height': 1100})
        document = fixture(lead, 'PG 1')
        document['state']['profile']['classes'] = [{'name': 'Mago', 'level': 1}]
        document['state']['profile']['conc'] = 5
        document['state']['profile']['magic'] = lead.evaluate("({Mago:magicDefaults('Mago',1)})")
        document['state']['load'] = 3
        backup(lead, document)
        button(lead, 'Conferma importazione').click()
        expect(lead.locator('.header .name')).to_have_text('PG 1')
        original = sheet(lead)
        focused = fixture(helper, 'PG 2')
        focused['state']['profile']['classes'] = [{'name': 'Mago', 'level': 1}]
        focused['state']['profile']['magic'] = helper.evaluate("({Mago:{...magicDefaults('Mago',1),focus:1}})")
        backup(helper, focused)
        button(helper, 'Conferma importazione').click()
        expect(helper.locator('.header .name')).to_have_text('PG 2')
        button(master, 'Rituali').click()
        button(panel, 'Configura rituale').click()
        panel.get_by_label('Incantesimo', exact=True).fill(SPELL)
        panel.get_by_label('Livello effettivo', exact=True).fill('2')
        panel.get_by_label('Livello dello slot', exact=True).fill('5')
        panel.get_by_label('Celebrante', exact=True).select_option(label='PG 1')
        slot = panel.get_by_label('Livello dello slot', exact=True)
        count = panel.get_by_label('Numero di assistenti')
        for level in ('0', '1'):
            slot.fill(level)
            expect(count.locator('option[value="1"]')).to_be_disabled()
            expect(count.locator('option[value="2"]')).to_be_disabled()
        slot.fill('2')
        expect(count.locator('option[value="1"]')).to_be_enabled()
        expect(count.locator('option[value="2"]')).to_be_disabled()
        slot.fill('5')
        count.select_option('2')
        for label, name in [('Assistente 1', 'PG 2'), ('Assistente 2', 'PG 3')]:
            panel.get_by_label(label, exact=True).select_option(label=name)
        expect(panel.get_by_label('Assistente 2', exact=True).locator('option', has_text='PG 2')).to_be_disabled()
        quota = panel.get_by_label('Quota assistente 1', exact=True)
        quota.fill('0')
        expect(button(panel, 'Invia proposta')).to_be_disabled()
        quota.fill('4')
        expect(button(panel, 'Invia proposta')).to_be_disabled()
        quota.fill('2')
        slot.fill('2')
        expect(button(panel, 'Invia proposta')).to_be_disabled()
        expect(panel.get_by_text('Scegli di nuovo il numero', exact=False)).to_be_visible()
        slot.fill('5')
        expect(button(panel, 'Invia proposta')).to_be_disabled()
        panel.get_by_label('Ho verificato di nuovo ruoli e quote').check()
        expect(panel.get_by_text('Carico totale 5 · Quota celebrante 2')).to_be_visible()
        screenshots(master, screens / 'master-proposta-desktop.png')
        master.set_viewport_size({'width': 430, 'height': 890})
        panel.get_by_label('Incantesimo', exact=True).scroll_into_view_if_needed()
        screenshots(master, screens / 'master-proposta-mobile.png')
        master.set_viewport_size({'width': 1440, 'height': 1000})
        button(panel, 'Invia proposta').click()
        card = panel.locator('article').filter(has_text=SPELL)
        expect(button(card, 'Attesta e risolvi')).to_be_disabled()
        for page in (lead, helper, third):
            expect(page.locator('#campaign-rituals')).to_be_visible()
            open_inbox(page)
            expect(notice(page)).to_be_visible()
        expect(outsider.locator('#campaign-rituals')).to_be_hidden()
        expect(notice(helper).get_by_text('Assistente · Livello effettivo 2 · Slot 5 · 2 Carico')).to_be_visible()
        assert 'PG 1' not in notice(helper).inner_text()
        button(notice(lead), 'Aderisci al rituale').click()
        expect(notice(lead).get_by_text('Adesione confermata.')).to_be_visible()
        button(card, 'Modifica proposta').click()
        panel.get_by_label('Livello dello slot', exact=True).fill('6')
        expect(button(panel, 'Invia proposta')).to_be_disabled()
        panel.get_by_label('Ho verificato di nuovo ruoli e quote').check()
        button(panel, 'Invia proposta').click()
        expect(notice(lead).get_by_text('Celebrante · Livello effettivo 2 · Slot 6 · 3 Carico')).to_be_visible()
        for page in (lead, helper, third):
            open_inbox(page)
            button(notice(page), 'Aderisci al rituale').click()
        expect(button(card, 'Attesta e risolvi')).to_be_enabled()
        assert sheet(lead) == original
        assert lead.evaluate("S.personal.receipts.map(row => row.phase)") == ['open-observed', 'open-observed']
        original_writes = lead.evaluate('personalWrites')
        print('PASS | Configurazione cooperativa, isolamento, modifica e riconferma', flush=True)

        button(panel, 'Configura rituale').click()
        panel.get_by_label('Incantesimo', exact=True).fill(SOLO)
        panel.get_by_label('Livello effettivo', exact=True).fill('0')
        panel.get_by_label('Livello dello slot', exact=True).fill('0')
        panel.get_by_label('Celebrante', exact=True).select_option(label='PG 2')
        expect(panel.get_by_text('Carico totale 1 · Quota celebrante 1')).to_be_visible()
        button(panel, 'Invia proposta').click()
        expect(notice(helper, SOLO)).to_be_visible()
        button(panel.locator('article').filter(has_text=SOLO), 'Annulla rituale').click()
        expect(notice(helper, SOLO)).to_have_count(0)
        expect(panel.get_by_role('heading', name=SOLO + ' · Annullato')).to_be_visible()
        print('PASS | Rito solitario a carico minimo e cancellazione senza quota', flush=True)

        button(card, 'Attesta e risolvi').click()
        panel.get_by_label('Minuti di preparazione').fill('12')
        panel.get_by_label('Partecipanti qualificati e presenti per tutta la preparazione').check()
        panel.get_by_label('Incantesimo normalmente accessibile al celebrante').check()
        panel.get_by_label('Condizioni adeguate').check()
        panel.get_by_label('Preparazione senza interruzioni').check()
        button(panel, 'Risolvi e comunica le quote').click()
        expect(notice(lead).get_by_text('Bonus rituale di circostanza +2.')).to_be_visible()
        expect(notice(helper).get_by_text('Bonus rituale di circostanza +0.')).to_be_visible()
        expect(card.get_by_text('In attesa di dichiarazione', exact=False)).to_have_count(3)
        open_inbox(lead)
        open_inbox(helper)
        screenshots(helper, screens / 'player-quota-tablet.png')
        helper_focused = sheet(helper)
        notice(helper).locator('details summary').click()
        notice(helper).get_by_label('Nessun riposo tra risoluzione e applicazione').check()
        button(notice(helper), 'Verifica sulla scheda').click()
        expect(notice(helper).get_by_text('Concorda il focus dell’assistente al tavolo.')).to_be_visible()
        assert sheet(helper) == helper_focused
        notice(lead).locator('details summary').click()
        button(notice(lead), 'Verifica sulla scheda').click()
        expect(notice(lead).get_by_text('oltre un riposo', exact=False)).to_be_visible()
        notice(lead).get_by_label('Nessun riposo tra risoluzione e applicazione').check()
        button(notice(lead), 'Verifica sulla scheda').click()
        expect(notice(lead).get_by_text('Carico 3 → 6 · Limite 3 · Eccesso 3 · CD 20 · Bonus rituale +2')).to_be_visible()
        screenshots(lead, screens / 'player-calcolo-mobile.png')
        assert sheet(lead) == original and lead.evaluate('personalWrites') == original_writes
        print('PASS | Risoluzione, CD effettiva, bonus, ergonomia desktop mobile tablet e sola lettura', flush=True)

        button(master, 'Sessione').click()
        button(master, 'Concludi sessione').click()
        master.once('dialog', lambda dialog: dialog.accept())
        button(master, 'Conferma e archivia').click()
        expect(master.get_by_text('Nessuna sessione attiva', exact=True)).to_be_visible()
        expect(lead.get_by_text('Durata reale indicativa', exact=False)).to_have_count(0)
        lead.close()
        lead = ctx.new_page()
        lead.goto(base + PLAYER + '?preview=1')
        select(lead, 1)
        expect(lead.locator('#campaign-rituals')).to_be_visible()
        open_inbox(lead)
        expect(notice(lead).get_by_text('Quota risolta · In attesa di applicazione')).to_be_visible()
        ctx.set_offline(True)
        expect(lead.locator('#campaign-rituals')).to_be_hidden()
        ctx.set_offline(False)
        expect(lead.locator('#campaign-rituals')).to_be_visible()
        open_inbox(lead)
        assert sheet(lead) == original
        print('PASS | Recupero della quota dopo chiusura, riapertura e riconnessione', flush=True)

        helper_before = sheet(helper)
        helper_writes = helper.evaluate('personalWrites')
        open_inbox(helper)
        expect(button(notice(helper), 'Dichiaro di aver applicato la quota')).to_have_count(0)
        assert sheet(helper) == helper_before and helper.evaluate('personalWrites') == helper_writes
        helper.reload()
        select(helper, 2)
        expect(helper.locator('#campaign-status')).to_contain_text('Anteprima locale')
        expect(helper.locator('#campaign-rituals')).to_be_visible()
        notice(lead).locator('details summary').click()
        notice(lead).get_by_label('Nessun riposo tra risoluzione e applicazione').check()
        button(notice(lead), 'Verifica sulla scheda').click()
        button(notice(lead), 'Registra quota rituale').click()
        form = lead.locator('#specialForm')
        expect(form.locator('[name="over"]')).to_have_value('20')
        expect(form.get_by_label('Livello dello slot')).to_have_value('6')
        assert sheet(lead) == original and lead.evaluate('personalWrites') == 0
        form.get_by_label('Confermo di applicare manualmente questa quota').check()
        button(form, 'Applica quota rituale').click()
        lead.wait_for_function('() => S.load === 3 && S.pendingCast?.over === 20')
        personal_navigation = lead.get_by_role('navigation', name='Scheda personale', exact=True)
        expect(button(personal_navigation, 'Carico Magico')).to_have_attribute('aria-current', 'page')
        lead.get_by_label('Risultato naturale del d20').fill('20')
        expect(lead.locator('#castRollForm [name=die]')).to_have_value('20')
        cast_form = lead.locator('#castRollForm')
        die = cast_form.locator('[name=die]')
        form_node, die_node = cast_form.element_handle(), die.element_handle()
        generation = lead.evaluate('S.personal.generation')
        writes_before_reselection = lead.evaluate('personalWrites')
        expect(die).to_be_focused()
        button(personal_navigation, 'Carico Magico').click()
        # Await the navigation's existing Web Lock, including its callback.
        lead.evaluate('() => navigator.locks.request(KEY, () => null)')
        assert form_node.evaluate("node => node === document.getElementById('castRollForm')")
        assert die_node.evaluate("node => node === document.querySelector('#castRollForm [name=die]')")
        expect(die).to_have_value('20')
        expect(die).to_be_focused()
        assert lead.evaluate('S.load === 3 && S.pendingCast?.over === 20')
        assert lead.evaluate('S.personal.generation') == generation
        assert lead.evaluate('personalWrites') == writes_before_reselection
        lead.locator('#castRollForm [name=die]').press('Enter')
        lead.wait_for_function(
            "() => S.pendingCast === null || Boolean(document.querySelector('#toastRoot .toast')) || "
            "Boolean(document.querySelector('#castRollForm .formerr')?.textContent)", timeout=6000)
        assert lead.evaluate('S.load === 6 && S.pendingCast === null'), lead.locator('#app .formerr, #toastRoot').all_text_contents()
        after = sheet(lead)
        writes = lead.evaluate('personalWrites')
        lead.get_by_role('link', name='Campagna', exact=True).click()
        open_inbox(lead)
        button(notice(lead), 'Dichiaro di aver applicato la quota').click()
        expect(notice(lead).get_by_text('Applicazione dichiarata.')).to_be_visible()
        assert sheet(lead) == after and lead.evaluate('personalWrites') == writes
        button(master, 'Rituali').click()
        expect(card.get_by_text('Applicazione dichiarata', exact=False)).to_have_count(1)
        screenshots(master, screens / 'master-dichiarazioni-desktop.png')
        print('PASS | Modulo manuale, tiro fisico e dichiarazione indipendente dalla scheda', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', required=True, type=Path)
    args = parser.parse_args()
    args.screens.mkdir(parents=True, exist_ok=True)
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        scenario(browser, base, args.screens)
        print(json.dumps({'PASS': 5, 'FAIL': 0, 'SKIPPED': 0, 'BLOCKED': 0}))
        browser.close()
