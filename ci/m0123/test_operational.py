"""M012.3-R1 browser acceptance on real Master and Player entry points."""
import argparse
import json
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'rules'))
from test_browser import MASTER, PLAYER, button, serve
from test_player import backup, fixture, select, setup_master
from test_travel_ui import context


def send(master, recipient, message):
    master.get_by_label('Destinatario', exact=True).select_option(label=recipient)
    master.get_by_role('textbox', name='Testo messaggio', exact=True).fill(message)
    master.once('dialog', lambda dialog: dialog.accept())
    button(master, 'Invia').click()


def popup(page, title):
    return page.get_by_role('dialog', name=title, exact=True)


def personal(page, view):
    button(page.get_by_role('navigation', name='Scheda personale'), view).click()


def prepare(master, name):
    button(master, 'Rituali').click()
    panel = master.locator('#ritual-module')
    button(panel, 'Configura rituale').click()
    panel.get_by_label('Incantesimo', exact=True).fill(name)
    panel.get_by_label('Livello effettivo', exact=True).fill('0')
    panel.get_by_label('Livello dello slot', exact=True).fill('0')
    panel.get_by_label('Celebrante', exact=True).select_option(label='PG 1')
    button(panel, 'Invia proposta').click()
    return panel.locator('article').filter(has_text=name)


def delivery_state(page, spell):
    return page.evaluate("""spell => {
        const [id, row] = Object.entries(ritualNotice.rows).find(([, candidate]) => candidate.spell === spell);
        return {
            id, revision: row.revision, sessionId: row.sessionId, seat: row.seat,
            share: row.share, declared: row.declaredRevision ?? null,
            document: localStorage.getItem(KEY),
        };
    }""", spell)


def scenario(browser, base, screens):
    with context(browser, base, viewport={'width': 1440, 'height': 1000}, service_workers='block') as ctx:
        ctx.set_default_timeout(10000)
        master = setup_master(ctx, base, MASTER)
        button(master, 'Calendario').click()
        button(master, 'Imposta data iniziale').click()
        players = []
        for i in range(1, 8):
            player = ctx.new_page()
            player.goto(base + PLAYER + '?preview=1')
            select(player, i)
            expect(player.locator('#campaign-status')).to_have_text('Anteprima locale')
            expect(player.locator('#campaign-local')).to_contain_text('Crea la scheda personale')
            players.append(player)
        first, second = players[:2]
        doc = fixture(first, 'PG 1')
        doc['state']['profile']['classes'] = [{'name': 'Mago', 'level': 1}]
        doc['state']['profile']['magic'] = first.evaluate("({Mago:magicDefaults('Mago',1)})")
        backup(first, doc)
        button(first, 'Conferma importazione').click()
        expect(first.locator('[data-calendar-progress]')).to_be_visible()
        expect(first.locator('.sheet-cover h1')).to_have_text('PG 1')

        button(master, 'Messaggi').click()
        master.evaluate("""async () => {
            await new Promise(resolve => navigator.locks.request('nightmares-master-b06d2-preview-v1',
                () => new Promise(release => { window.releaseTest=release; resolve(); })));
        }""")
        personal(first, 'Ferite')
        expect(first.locator('#campaign')).to_be_hidden()
        send(master, 'PG 1', 'Busta sintetica R1 • 01')
        expect(button(master, 'Invia')).to_be_disabled()
        expect(master.locator('#work-notice')).to_contain_text('Invio in attesa')
        expect(master.get_by_role('textbox', name='Testo messaggio')).to_have_value('Busta sintetica R1 • 01')
        button(master, 'Invia').dispatch_event('click')
        master.screenshot(path=screens / 'invio-pendente.png')
        master.evaluate('releaseTest()')
        expect(master.locator('#work-notice')).to_contain_text('Comunicazione registrata')
        expect(master.get_by_role('textbox', name='Testo messaggio')).to_have_value('')
        expect(master.locator('.message-card')).to_have_count(1)
        alert = popup(first, 'Nuova comunicazione')
        expect(alert).to_be_visible()
        expect(alert.get_by_text('Busta sintetica R1 • 01')).to_have_count(0)
        expect(popup(second, 'Nuova comunicazione')).to_be_hidden()
        button(alert, 'LEGGI DOPO').click()
        first.get_by_role('link', name='Campagna', exact=True).click()
        expect(first.locator('#campaign-message-open')).to_have_attribute('aria-label', 'Messaggi, 1 in attesa di presa visione')
        expect(first.locator('[data-calendar-progress]')).to_be_visible()

        master.evaluate("""() => {
            const original = LockManager.prototype.request;
            LockManager.prototype.request = function(key, ...args) {
                if (key !== 'nightmares-master-b06d2-preview-v1') return original.call(this,key,...args);
                LockManager.prototype.request = original;
                return Promise.reject(Error('SYNTHETIC_OFFLINE'));
            };
        }""")
        send(master, 'PG 1', 'Bozza da conservare')
        expect(master.locator('#work-notice')).to_contain_text('Salvataggio non confermato')
        expect(master.get_by_role('textbox', name='Testo messaggio')).to_have_value('Bozza da conservare')
        expect(master.locator('.message-card')).to_have_count(1)

        personal(first, 'Stress')
        expect(first.locator('#campaign')).to_be_hidden()
        send(master, 'Tutti i PG attivi associati', 'Busta sintetica R1 • broadcast')
        for page in players:
            expect(popup(page, 'Nuova comunicazione')).to_be_visible()
        first.screenshot(path=screens / 'comunicazione-su-stress.png')
        for page in players:
            button(popup(page, 'Nuova comunicazione'), 'LEGGI').click()
            content = popup(page, 'Comunicazione riservata')
            expect(content.get_by_text('Busta sintetica R1 • broadcast')).to_be_visible()
            button(content, 'Ho preso visione').click()
            expect(content.get_by_text('Presa visione confermata.')).to_be_visible()
            button(content, 'Chiudi comunicazione').click()
        expect(master.locator('.message-card').filter(has_text='broadcast')).to_contain_text('7/7 prese visione')

        personal(first, 'Carico Magico')
        expect(first.locator('#campaign')).to_be_hidden()
        first.screenshot(path=screens / 'campagna-vista-personale.png', full_page=True)
        send(master, 'PG 1', 'Busta sintetica R1 • concorrente')
        button(popup(first, 'Nuova comunicazione'), 'LEGGI').click()
        reading = popup(first, 'Comunicazione riservata')
        button(master, 'Sessione').click()
        button(master, 'Apri lobby').click()
        for page in players[1:5]:
            button(popup(page, 'Sessione lanciata'), 'PARTECIPA').click()
        expect(reading.get_by_text('Busta sintetica R1 • concorrente')).to_be_visible()
        expect(first.locator('dialog[open]')).to_have_count(1)
        button(reading, 'Chiudi comunicazione').click()
        button(popup(first, 'Sessione lanciata'), 'PARTECIPA').click()
        button(master, 'Avvia sessione').click()
        print('PASS | Invii Master individuale e broadcast, errore, bozza, duplicati, UX-009, viste personali e convocazione in coda', flush=True)

        # Hold a personal editor while several real requests arrive. One ritual then expires.
        button(first, 'Scheda').click()
        cancelled = prepare(master, 'Rito sintetico annullabile')
        button(cancelled, 'Annulla rituale').click()
        current = prepare(master, 'Rito sintetico R1')
        button(master, 'Messaggi').click()
        send(master, 'PG 1', 'In coda al combattimento e al rituale')
        button(master, 'Combattimento').click()
        combat = master.locator('#combat-module')
        button(combat, 'CHIAMA COMBATTIMENTO').click()
        expect(second.locator('#combat-notification-dialog')).to_be_visible()
        expect(first.locator('#profileForm')).to_be_visible()
        expect(first.locator('dialog[open]')).to_have_count(0)
        first.keyboard.press('Escape')
        expect(first.locator('#profileForm')).to_be_hidden()
        for i, page in enumerate(players[:5], 1):
            call = popup(page, 'INIZIO COMBATTIMENTO')
            call.get_by_label('Risultato complessivo').fill(str(24 - i))
            button(call, 'CONFERMA INIZIATIVA').click()

        ritual = popup(first, 'Partecipazione al rituale')
        expect(ritual).to_be_visible()
        expect(ritual.get_by_text('Rito sintetico R1')).to_have_count(0)
        expect(first.locator('dialog[open]')).to_have_count(1)
        expect(second.locator('#ritual-notification-dialog')).to_be_hidden()
        first.screenshot(path=screens / 'rituale-proposta.png')
        button(ritual, 'VISUALIZZA RITUALE').click()
        center = first.locator('#campaign-ritual-center')
        expect(center).to_be_visible()
        expect(first.locator('#campaign-rituals')).not_to_contain_text('Rito sintetico annullabile')
        expect(center.get_by_role('heading', name='Rito sintetico R1')).to_be_focused()
        expect(popup(first, 'Nuova comunicazione')).to_be_hidden()
        button(center, 'Chiudi').click()
        expect(popup(first, 'Nuova comunicazione')).to_be_visible()
        button(popup(first, 'Nuova comunicazione'), 'LEGGI DOPO').click()
        expect(first.locator('dialog[open]')).to_have_count(0)
        first.locator('#campaign-ritual-cue').click()
        card = first.locator('#campaign-rituals article').filter(has_text='Rito sintetico R1')
        button(card, 'Aderisci al rituale').click()
        expect(card.get_by_text('Adesione confermata.')).to_be_visible()

        button(combat, 'Avvia combattimento').click()
        turn = popup(first, 'Turno di PG 1')
        expect(turn).to_be_hidden()
        button(center, 'Chiudi').click()
        button(turn, 'AGISCI').click()
        master.once('dialog', lambda dialog: dialog.accept())
        button(combat, 'TERMINA COMBATTIMENTO').click()
        expect(first.locator('#toastRoot')).to_contain_text('Combattimento concluso')
        expect(turn).to_be_hidden()

        button(master, 'Rituali').click()
        button(current, 'Attesta e risolvi').click()
        panel = master.locator('#ritual-module')
        panel.get_by_label('Minuti di preparazione').fill('12')
        for text in ('Partecipanti qualificati e presenti per tutta la preparazione',
                     'Incantesimo normalmente accessibile al celebrante', 'Condizioni adeguate',
                     'Preparazione senza interruzioni'):
            panel.get_by_label(text).check()
        personal(first, 'Stress')
        button(panel, 'Risolvi e comunica le quote').click()
        outcome = popup(first, 'Esito rituale personale')
        expect(outcome).to_be_visible()
        expect(second.locator('#ritual-notification-dialog')).to_be_hidden()
        first.screenshot(path=screens / 'rituale-esito.png')
        button(outcome, 'VISUALIZZA ESITO').click()
        expect(first.locator('.nav [data-view="stress"]')).to_have_attribute('aria-current', 'page')
        expect(center.get_by_role('heading', name='Rito sintetico R1')).to_be_focused()
        first.screenshot(path=screens / 'rituale-pannello.png')
        expect(card.get_by_text('Quota risolta · In attesa di applicazione')).to_be_visible()
        declaration = button(card, 'Dichiaro di aver applicato la quota')
        expect(declaration).to_have_count(0)
        pending = delivery_state(first, 'Rito sintetico R1')
        identity = {field: pending[field] for field in ('id', 'revision', 'sessionId', 'seat')}
        before = json.loads(pending['document'])
        assert pending['declared'] is None
        assert [receipt for receipt in before['personal']['receipts']
                if all(receipt[field] == value for field, value in identity.items())] == [
                    {**identity, 'phase': 'open-observed'}]

        card.locator('details summary').click()
        card.get_by_label('Nessun riposo tra risoluzione e applicazione').check()
        button(card, 'Verifica sulla scheda').click()
        button(card, 'Registra quota rituale').click()
        form = first.locator('#specialForm')
        expect(center).to_be_hidden()
        expect(form.locator('[name=cost]')).to_have_value(str(pending['share']))
        expect(declaration).to_have_count(0)
        assert delivery_state(first, 'Rito sintetico R1') == pending
        form.get_by_label('Confermo di applicare manualmente questa quota').check()
        button(form, 'Applica quota rituale').click()
        first.locator('#campaign-ritual-cue').click()
        expect(card.get_by_text('Quota salvata sulla scheda.')).to_be_visible()

        applied = delivery_state(first, 'Rito sintetico R1')
        after = json.loads(applied['document'])
        assert {field: applied[field] for field in identity} == identity
        assert applied['declared'] is None
        assert after['load'] == before['load'] + pending['share']
        assert after['clock'] == before['clock']
        assert len(after['history']) == len(before['history']) + 1
        assert [receipt for receipt in after['personal']['receipts']
                if all(receipt[field] == value for field, value in identity.items())] == [
                    {**identity, 'phase': 'applied'}]

        before_declaration = first.evaluate('JSON.stringify(S)')
        declaration.click()
        expect(card.get_by_text('Applicazione dichiarata.')).to_be_visible()
        declared = delivery_state(first, 'Rito sintetico R1')
        assert declared == {**applied, 'declared': pending['revision']}
        assert first.evaluate('JSON.stringify(S)') == before_declaration
        button(center, 'Chiudi').click()
        expect(first.locator('dialog[open]')).to_have_count(0)

        button(master, 'Sessione').click()
        button(master, 'Concludi sessione').click()
        master.get_by_label('EXP complessivi').fill('25')
        master.once('dialog', lambda dialog: dialog.dismiss())
        button(master, 'Conferma e archivia').click()
        expect(master.get_by_label('EXP complessivi')).to_have_value('25')
        master.once('dialog', lambda dialog: dialog.accept())
        button(master, 'Conferma e archivia').click()
        expect(master.get_by_text('Nessuna sessione attiva', exact=True)).to_be_visible()
        expect(first.locator('#campaign-session-summary')).to_contain_text('Sessione conclusa')
        expect(first.locator('#campaign-session-summary')).to_contain_text('5 EXP totali')
        expect(first.locator('#toastRoot')).to_contain_text('Assegnati 5 EXP')
        first.screenshot(path=screens / 'chiusura-sessione.png')
        print('PASS | Priorità, editor preservato, annullo, risoluzione e Scenario B, visibilità, turni, chiusure ed EXP', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', required=True, type=Path)
    args = parser.parse_args()
    args.screens.mkdir(parents=True, exist_ok=True)
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        scenario(browser, base, args.screens)
        browser.close()
