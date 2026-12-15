"""Qualify Player ritual presentation with controlled races and the real preview flow."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from test_browser import MASTER, PLAYER, button, serve
from test_player import select, setup_master
from test_travel_ui import context


FIRST = 'a' * 32
SECOND = 'b' * 32
SESSION = 'laboratory-session-one'
SPELL = 'Risonanza artificiale Q19'
REPLACEMENT = 'Eco artificiale Q20'
NEUTRAL = 'Proposta rituale non più disponibile.'
SENT = 'Adesione inviata al Master.'
FAILURE = 'Conferma non riuscita. Rileggi la comunicazione e riprova.'
PANEL = '#campaign-rituals'
HARNESS = """<!doctype html><meta charset="utf-8"><title>Laboratorio rituale</title>
<section id="campaign"><h2 id="campaign-title">Campagna</h2>
  <details id="campaign-rituals" hidden>
    <summary>Rituali</summary><div data-ritual-cards></div><p role="status"></p>
  </details>
</section>
<script type="module">
import {cloudRitualNotices, createRitualNotices} from './ritual-notices.mjs';

const watches = new Map(), sends = [];
const auth = {};
const sdk = {
    ref: (_db, path) => path,
    onValue(path, callback, canceled) {
        const listener = {callback, canceled, active: true};
        if (!watches.has(path)) watches.set(path, []);
        watches.get(path).push(listener);
        return () => { listener.active = false; };
    },
};
function emit(path, value) {
    for (const listener of watches.get(path) ?? []) {
        if (listener.active) listener.callback({val: () => value});
    }
}
let fresh, failRead = false, localProof = false;
document.addEventListener('ritual-personal-check', event => {
    if (!localProof) return;
    event.detail.phase = 'applied';
    event.detail.persisted = true;
});
window.fetch = (url, options) => {
    if (url.origin !== location.origin) throw Error('Synthetic transport must remain on loopback');
    if (options?.method !== 'PATCH') {
        if (failRead) return Promise.reject(Error('Read unavailable'));
        return Promise.resolve(new Response(JSON.stringify(fresh ?? null)));
    }
    return new Promise(resolve => sends.push({body: JSON.parse(options.body), resolve}));
};
const controller = createRitualNotices(document.querySelector('#campaign-rituals'));
controller.connect(cloudRitualNotices(sdk, {}, auth, location.origin));
function bind(uid, pg, session) {
    auth.currentUser = uid ? {uid, getIdToken: async () => 'synthetic-proof'} : null;
    controller.setIdentity(uid, pg);
    if (uid) emit('.info/connected', true);
    controller.setSession(session);
}
const inbox = 'rituals/inboxV1/';
const account = 'pg-a/fixture-a';
bind('fixture-a','pg-a','laboratory-session-one');
window.ritualFixture = {
    bind,
    localProof: value => {
        localProof = value;
        document.dispatchEvent(new Event('personal-document-change'));
    },
    fresh: value => { fresh = value; },
    failRead: value => { failRead = value; },
    session: key => controller.setSession(key),
    rows: (rows, forAccount = account) => emit(inbox + forAccount, rows),
    oldRows: rows => watches.get(inbox + account)[0].callback({val: () => rows}),
    oldConnection: () => watches.get('.info/connected')[0].callback({val: () => true}),
    disconnect: () => emit('.info/connected', false),
    reconnect: () => emit('.info/connected', true),
    denied: () => { for (const listener of watches.get(inbox + account)) if (listener.active) listener.canceled(); },
    sent: () => sends.map(({body}) => body),
    reply: (index, ok) => sends[index].resolve(new Response('', {status: ok ? 200 : 403})),
};
</script>
"""


def row(revision=1, **overrides):
    record = dict(sessionId=SESSION, phase='open', revision=revision, spell=SPELL,
                  level=2, slot=4, seat='celebrant', share=3, bonus=0)
    return {**record, **overrides}


def panel(page):
    return page.locator(PANEL)


def open_panel(page):
    details = panel(page)
    expect(details).to_be_visible()
    if not details.evaluate('element => element.open'):
        details.locator(':scope > summary').click()
    return details


def post(page, rows):
    page.evaluate('rows => ritualFixture.rows(rows)', rows)


def send(page, label, index):
    count = index + 1
    button(open_panel(page), label).click()
    page.wait_for_function('count => ritualFixture.sent().length === count', arg=count)
    return page.evaluate('index => ritualFixture.sent()[index]', index)


def reply(page, index, ok=True):
    # Flush the queued response and the downstream async continuation.
    page.evaluate('([index, ok]) => { ritualFixture.reply(index, ok); return new Promise(requestAnimationFrame); }',
                  [index, ok])


def synthetic_page(ctx, base):
    page = ctx.new_page()
    address = base + PLAYER + 'synthetic-ritual-feedback.html'
    page.route(address, lambda route: route.fulfill(content_type='text/html', body=HARNESS))
    page.goto(address)
    page.wait_for_function('Boolean(window.ritualFixture)')
    return page


def disappear_and_dismiss(page):
    post(page, {FIRST: row()})
    details = open_panel(page)
    expect(details.get_by_text('Proposta rituale · Partecipazione richiesta.')).to_be_visible()
    assert send(page, 'Aderisci al rituale', 0) == {
        f'rituals/v1/{FIRST}/participants/celebrant/acceptedRevision': 1,
        f'rituals/inboxV1/pg-a/fixture-a/{FIRST}/acceptedRevision': 1,
    }
    reply(page, 0)
    expect(details.get_by_text(SENT, exact=True)).to_be_visible()
    post(page, {FIRST: row(acceptedRevision=1)})
    expect(details.get_by_text('Adesione confermata.', exact=True)).to_be_visible()
    expect(details.get_by_text(SENT, exact=True)).to_have_count(0)
    post(page, None)
    expect(details.get_by_text(NEUTRAL, exact=True)).to_be_visible()
    expect(details.locator('article')).to_have_count(0)
    expect(details.get_by_text(SENT, exact=True)).to_have_count(0)
    expect(details.get_by_text('Annullato', exact=False)).to_have_count(0)
    close = button(details, 'Chiudi l’avviso rituale')
    close.focus()
    close.press('Enter')
    expect(details).to_be_hidden()
    expect(page.locator('#campaign-title')).to_be_focused()


def concurrent_revisions(page):
    post(page, {FIRST: row()})
    send(page, 'Aderisci al rituale', 0)
    post(page, {FIRST: row(2)})
    reply(page, 0)
    details = open_panel(page)
    expect(details.get_by_text(SENT, exact=True)).to_have_count(0)
    assert send(page, 'Aderisci al rituale', 1)[
        f'rituals/inboxV1/pg-a/fixture-a/{FIRST}/acceptedRevision'] == 2
    post(page, None)
    reply(page, 1, False)
    expect(details.get_by_text(NEUTRAL, exact=True)).to_be_visible()
    expect(details.get_by_text(FAILURE, exact=True)).to_have_count(0)
    post(page, {SECOND: row(spell=REPLACEMENT)})
    expect(details.get_by_text(REPLACEMENT, exact=True)).to_be_visible()
    expect(details.get_by_text(NEUTRAL, exact=True)).to_have_count(0)
    send(page, 'Aderisci al rituale', 2)
    post(page, {FIRST: row(), SECOND: row(spell=REPLACEMENT)})
    reply(page, 2)
    expect(details.locator('article')).to_have_count(2)
    expect(details.get_by_text(SENT, exact=True)).to_have_count(0)
    expect(button(details.locator('article').filter(has_text=REPLACEMENT), 'Aderisci al rituale')).to_be_enabled()


def recover_connection(page):
    post(page, {FIRST: row()})
    send(page, 'Aderisci al rituale', 0)
    page.evaluate('ritualFixture.disconnect()')
    reply(page, 0)
    details = panel(page)
    expect(details).to_be_hidden()
    expect(details.locator('article')).to_have_count(0)
    expect(details.get_by_text(NEUTRAL, exact=True)).to_have_count(0)
    page.evaluate('ritualFixture.reconnect()')
    page.evaluate('rows => ritualFixture.oldRows(rows)', {FIRST: row()})
    expect(details).to_be_hidden()
    post(page, None)
    expect(details.get_by_text(NEUTRAL, exact=True)).to_have_count(0)
    post(page, {SECOND: row(spell=REPLACEMENT)})
    expect(details).to_be_visible()
    assert details.locator('article').count() == 1
    send(page, 'Aderisci al rituale', 1)
    page.evaluate('ritualFixture.denied()')
    reply(page, 1, False)
    expect(details).to_be_hidden()
    expect(details.get_by_text(REPLACEMENT, exact=True)).to_have_count(0)
    expect(details.get_by_text(NEUTRAL, exact=True)).to_have_count(0)
    expect(details.get_by_text(FAILURE, exact=True)).to_have_count(0)


def change_context(page):
    post(page, {FIRST: row()})
    send(page, 'Aderisci al rituale', 0)
    page.evaluate("ritualFixture.session('new-session')")
    reply(page, 0)
    expect(panel(page)).to_be_hidden()
    post(page, {SECOND: row(sessionId='new-session', spell=REPLACEMENT)})
    send(page, 'Aderisci al rituale', 1)
    page.evaluate("ritualFixture.bind('fixture-b','pg-b','new-session')")
    page.evaluate('ritualFixture.oldConnection()')
    page.evaluate('rows => ritualFixture.oldRows(rows)', {SECOND: row(sessionId='new-session', spell=REPLACEMENT)})
    reply(page, 1, False)
    expect(panel(page)).to_be_hidden()
    expect(panel(page).locator('article')).to_have_count(0)
    page.evaluate("rows => ritualFixture.rows(rows, 'pg-b/fixture-b')", {FIRST: row(sessionId='new-session')})
    expect(panel(page)).to_be_visible()
    expect(panel(page).get_by_text(REPLACEMENT, exact=True)).to_have_count(0)
    send(page, 'Aderisci al rituale', 2)
    page.evaluate('ritualFixture.bind(null, null, null)')
    reply(page, 2)
    expect(panel(page)).to_be_hidden()
    expect(panel(page).locator('[role=status]')).to_be_empty()


def declare_with_persisted_proof(page):
    page.evaluate("localStorage.setItem('synthetic-personal-sheet', 'originale')")
    record = row(phase='resolved', bonus=2)
    post(page, {FIRST: record})
    details = open_panel(page)
    label = 'Dichiaro di aver applicato la quota'
    expect(details.get_by_text('Applicazione da verificare con il Master.')).to_be_visible()
    expect(button(details, label)).to_have_count(0)
    declared = {**record, 'declaredRevision': 1}
    post(page, {FIRST: declared})
    expect(details.get_by_text('Dichiarazione ricevuta, applicazione locale da verificare.')).to_be_visible()
    expect(button(details, label)).to_have_count(0)

    post(page, {FIRST: record})
    page.evaluate("row => { ritualFixture.localProof(true); ritualFixture.fresh(row); }", record)
    assert send(page, label, 0) == {
        f'rituals/v1/{FIRST}/participants/celebrant/declaredRevision': 1,
        f'rituals/inboxV1/pg-a/fixture-a/{FIRST}/declaredRevision': 1,
    }
    reply(page, 0, False)
    expect(details.get_by_text('Dichiarazione non ricevuta. Puoi ritentare l’invio.')).to_be_visible()
    send(page, label, 1)
    page.evaluate("ritualFixture.failRead(true)")
    reply(page, 1, False)
    expect(details.get_by_text('Dichiarazione da verificare. La quota resta salvata sulla scheda.')).to_be_visible()
    button(details, label).click()
    expect(details.get_by_text('Dichiarazione da verificare. La quota resta salvata sulla scheda.')).to_be_visible()
    assert page.evaluate('ritualFixture.sent().length') == 2

    page.evaluate("row => { ritualFixture.failRead(false); ritualFixture.fresh(row); }", record)
    send(page, label, 2)
    page.evaluate('row => ritualFixture.fresh(row)', declared)
    reply(page, 2, False)
    expect(details.get_by_text('Dichiarazione già ricevuta.')).to_be_visible()
    button(details, label).click()
    expect(details.get_by_text('Dichiarazione già ricevuta.')).to_be_visible()
    assert page.evaluate('ritualFixture.sent().length') == 3
    post(page, {FIRST: declared})
    expect(details.get_by_text('Applicazione dichiarata.')).to_be_visible()
    assert page.evaluate("localStorage.getItem('synthetic-personal-sheet')") == 'originale'


def actual_preview(browser, base, screens):
    with context(browser, base, viewport={'width': 1440, 'height': 900}, service_workers='block') as ctx:
        master = setup_master(ctx, base, MASTER)
        button(master, 'Sessione').click()
        button(master, 'Apri lobby').click()
        players = []
        for number in range(1, 6):
            player = ctx.new_page()
            player.goto(base + PLAYER + '?preview=1')
            select(player, number)
            button(player, 'PARTECIPA').click()
            players.append(player)
        player = players[0]
        button(master, 'Avvia sessione').click()
        button(master, 'Rituali').click()
        controls = master.locator('#ritual-module')

        def propose(spell):
            button(controls, 'Configura rituale').click()
            controls.get_by_label('Incantesimo', exact=True).fill(spell)
            controls.get_by_label('Livello effettivo', exact=True).fill('0')
            controls.get_by_label('Livello dello slot', exact=True).fill('0')
            controls.get_by_label('Celebrante', exact=True).select_option(label='PG 1')
            button(controls, 'Invia proposta').click()

        proposal = player.get_by_role('dialog', name='Partecipazione al rituale')
        propose(SPELL)
        button(proposal, 'VISUALIZZA RITUALE').click()
        details = open_panel(player)
        card = details.locator('article').filter(has_text=SPELL)
        button(card, 'Aderisci al rituale').click()
        expect(card.get_by_text('Adesione confermata.', exact=True)).to_be_visible()
        before = player.evaluate('JSON.stringify(S)')
        if screens:
            details.screenshot(path=screens / 'rituale-confermato-desktop.png', animations='disabled')
        master_card = controls.locator('article').filter(has_text=SPELL)
        button(master_card, 'Annulla rituale').click()
        expect(details.get_by_text(NEUTRAL, exact=True)).to_be_visible()
        expect(details.locator('article')).to_have_count(0)
        expect(details.get_by_text(SENT, exact=True)).to_have_count(0)
        assert player.evaluate('JSON.stringify(S)') == before
        if screens:
            for name, width, height in (('desktop', 1440, 900), ('tablet-landscape', 1280, 800),
                                        ('tablet-portrait', 800, 1280), ('smartphone', 390, 844)):
                player.set_viewport_size({'width': width, 'height': height})
                assert player.evaluate('document.documentElement.scrollWidth <= innerWidth')
                details.screenshot(path=screens / f'rituale-indisponibile-{name}.png', animations='disabled')
        ctx.set_offline(True)
        expect(details).to_be_hidden()
        expect(details.locator('[role=status]')).to_be_empty()
        if screens:
            player.locator('#campaign').screenshot(path=screens / 'rituale-offline-smartphone.png', animations='disabled')
        ctx.set_offline(False)
        expect(player.locator('#campaign-status')).to_contain_text('Anteprima locale')
        expect(details).to_be_hidden()
        expect(details.get_by_text(NEUTRAL, exact=True)).to_have_count(0)
        assert player.evaluate('JSON.stringify(S)') == before

        propose(REPLACEMENT)
        button(proposal, 'VISUALIZZA RITUALE').click()
        open_panel(player)
        button(details, 'Aderisci al rituale').click()
        button(controls.locator('article').filter(has_text=REPLACEMENT), 'Attesta e risolvi').click()
        controls.get_by_label('Minuti di preparazione').fill('12')
        controls.get_by_label('Partecipanti qualificati e presenti per tutta la preparazione').check()
        controls.get_by_label('Incantesimo normalmente accessibile al celebrante').check()
        controls.get_by_label('Condizioni adeguate').check()
        controls.get_by_label('Preparazione senza interruzioni').check()
        button(controls, 'Risolvi e comunica le quote').click()
        button(player.locator('#ritual-notification-dialog'), 'VISUALIZZA ESITO').click()
        expect(details.get_by_text('Applicazione da verificare con il Master.', exact=True)).to_be_visible()
        expect(button(details, 'Dichiaro di aver applicato la quota')).to_have_count(0)
        button(master, 'Sessione').click()
        button(master, 'Concludi sessione').click()
        master.once('dialog', lambda dialog: dialog.accept())
        button(master, 'Conferma e archivia').click()
        expect(master.get_by_text('Nessuna sessione attiva', exact=True)).to_be_visible()
        expect(details.get_by_text(REPLACEMENT, exact=True)).to_be_visible()

        button(master, 'Account').click()
        first_account = master.locator('.player-line').filter(has=master.get_by_text('PG 1', exact=True))
        master.once('dialog', lambda dialog: dialog.accept())
        button(first_account, 'Revoca associazione').click()
        expect(player.locator('#campaign-status')).to_contain_text('Nessun personaggio associato')
        expect(details).to_be_hidden()
        expect(details.locator('article')).to_have_count(0)
        expect(details.locator('[role=status]')).to_be_empty()
        if screens:
            player.locator('#campaign').screenshot(path=screens / 'rituale-revoca-smartphone.png', animations='disabled')


def run(browser, base, screens):
    checks = [
        ('Rimozione attendibile, avviso neutro, chiusura e focus', disappear_and_dismiss),
        ('Nuova proposta, revisione e risposte tardive concorrenti', concurrent_revisions),
        ('Caduta trasporto, riconnessione e revoca del recapito', recover_connection),
        ('Cambio sessione, identità, destinatario e logout', change_context),
        ('Dichiarazione separata con prova persistita, retry e risposta persa', declare_with_persisted_proof),
    ]
    for label, check in checks:
        with context(browser, base, service_workers='block') as ctx:
            check(synthetic_page(ctx, base))
        print(f'PASS | {label}', flush=True)
    actual_preview(browser, base, screens)
    print('PASS | Player reale in anteprima, proposta rimossa, offline, riconnessione e revoca', flush=True)
    print(json.dumps({'PASS': len(checks) + 1, 'FAIL': 0, 'SKIPPED': 0, 'BLOCKED': 0}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', required=True)
    parser.add_argument('--screens', type=Path)
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    with serve() as base, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, chromium_sandbox=True)
        try:
            run(browser, base, args.screens)
        finally:
            browser.close()
