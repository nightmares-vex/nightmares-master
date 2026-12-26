import { addParticipants, advance, changeHp, correct, duplicate, exclude, hpSettings, MAX_PARTICIPANTS,
    move, nextTurn, prepareCombat, setInitiative, skip, start } from './combat-domain.mjs';
import { browserCombat } from './combat-store.mjs';
import { searchBestiary } from './bestiary.mjs';

const roles = { pg: 'PG', enemy: 'Nemico', ally: 'Alleato', other: 'Altro' };
const errors = {
    EMPTY_ROSTER: 'Aggiungi o reinserisci almeno un partecipante.',
    ROSTER_LIMIT: `Lo scontro può contenere fino a ${MAX_PARTICIPANTS} partecipanti.`,
    HP: 'Verifica i valori dei PF.', HP_UNSET: 'Imposta i PF attuali per applicare danni o cure.',
    COMBAT_OTHER_DEVICE: 'Un altro browser Master gestisce il combattimento condiviso.',
    CLOCK_UNAVAILABLE: 'Orologio di campagna non disponibile. Riapri il Companion prima di cambiare round.',
};

function el(tag, value = '', className = '') {
    const node = document.createElement(tag);
    if (value !== '') node.textContent = value;
    if (className) node.className = className;
    return node;
}

function section(title, ...children) {
    const node = el('section', '', 'panel work-panel');
    node.append(el('h2', title), ...children);
    return node;
}

function button(label, action, disabled = false, primary = false) {
    const node = el('button', label, primary ? 'primary' : '');
    node.type = 'button';
    node.disabled = disabled;
    node.onclick = action;
    return node;
}

function field(label, options) {
    const wrap = el('label', '', 'work-field');
    const input = el('input');
    Object.assign(input, options);
    wrap.append(el('span', label, 'muted'), input);
    return [wrap, input];
}

function inputNumber(label, value, min, max) {
    return field(label, { type: 'number', value: value ?? '', min, max });
}

const number = element => element.value === '' ? null : element.valueAsNumber;

function participantNames(order) {
    const totals = new Map();
    const seen = new Map();
    for (const { name } of order) totals.set(name, (totals.get(name) ?? 0) + 1);
    return new Map(order.map(({ id, name }) => {
        const index = (seen.get(name) ?? 0) + 1;
        seen.set(name, index);
        return [id, totals.get(name) > 1 ? name + ' ' + index : name];
    }));
}

export function createCombatPanel({ realm, campaign, present, ready, openModule }) {
    const store = browserCombat(realm);
    let send;
    let clock, clockBlocked;
    let stopAnswers;
    let sharing = '';
    let notice = '';
    let requested = false;
    let running = false;
    let showHp = false;
    let query = '';
    let bestiaryOpen = false;
    let selected = null;
    let editingInitiative = false;
    let editingHp = false;

    function connect(publisher) {
        stopAnswers?.();
        send = publisher;
        stopAnswers = send?.observe?.(answers => {
            const before = store.read().state?.reported;
            void store.accept(answers, campaign()).then(({ state }) => {
                if (JSON.stringify(before) !== JSON.stringify(state?.reported)) refreshResponses();
            }).catch(() => { sharing = 'Iniziative Player non salvate in questo browser.'; status(); });
        });
        sharing = '';
        notice = '';
        sync();
    }

    function sync() {
        requested = true;
        if (running) return;
        if (!send || !ready()) {
            status();
            return;
        }
        const publisher = send;
        requested = false;
        running = true;
        store.sync(campaign, publisher).then(() => {
            if (send === publisher) sharing = '';
        }).catch(error => {
            if (send === publisher) sharing = errors[error.message] ?? 'Aggiornamento Player non confermato. Riprova alla riconnessione.';
        }).finally(() => {
            running = false;
            status();
            if (requested) sync();
        });
        status();
    }

    function status() {
        const node = document.getElementById('combat-sync');
        if (!node) return;
        let pending = false;
        try { pending = Boolean(store.read().delivery); } catch { }
        node.textContent = sharing || (running || pending ? 'Aggiornamento Player in attesa di conferma.' :
            !ready() ? 'Connessione non pronta. Le modifiche restano in questo browser.' : '');
        node.hidden = !node.textContent;
        const retry = document.getElementById('combat-retry');
        retry.hidden = !(sharing || pending) || !ready() || running;
    }

    async function change(action, success = '') {
        try {
            const currentClock = clock;
            await store.save(before => {
                const after = action(before);
                if ((clockBlocked || currentClock !== clock) && campaign().current?.state === 'active' &&
                    (before?.round ?? 0) !== (after?.round ?? 0)) {
                    throw Error('CLOCK_UNAVAILABLE');
                }
                return after;
            }, currentClock?.roundIntents);
            clock?.wake();
            notice = success;
            repaint();
            sync();
            return true;
        } catch (error) {
            notice = errors[error.message] ?? 'Operazione non salvata. Controlla i valori e lo spazio del browser.';
            repaint();
            return false;
        }
    }

    function call(current) {
        if (current) return current;
        const state = prepareCombat(present());
        const session = campaign().current;
        return session?.state === 'active' ? { ...state, request: crypto.randomUUID(), session: session.id } : state;
    }

    function participantForm() {
        const form = el('form', '', 'combat-fields');
        const [nameLabel, name] = field('Nome', { required: true, maxLength: 80 });
        const select = el('select');
        Object.entries(roles).filter(([role]) => role !== 'pg')
            .forEach(([role, label]) => select.append(new Option(label, role)));
        const kind = el('label', '', 'work-field');
        kind.append(el('span', 'Tipo', 'muted'), select);
        const [initiativeLabel, initiative] = inputNumber('Iniziativa facoltativa', null, -999, 999);
        const [hpLabel, hp] = inputNumber('PF facoltativi', null, 1, 99999);
        const submit = button('Aggiungi', null, false, true);
        submit.type = 'submit';
        form.append(nameLabel, kind, initiativeLabel, hpLabel, submit);
        form.onsubmit = event => {
            event.preventDefault();
            const entry = { name: name.value, role: select.value, initiative: number(initiative),
                hp: hp.value ? { enabled: true, max: number(hp), current: number(hp) } : null };
            void change(state => addParticipants(call(state), [entry]), 'Partecipante aggiunto.');
        };
        return form;
    }

    function bestiary() {
        const panel = section('Bestiario SRD 3.5');
        const [label, search] = field('Cerca in italiano o inglese', { type: 'search', value: query });
        const list = el('div', '', 'combat-bestiary');
        const license = el('a', 'Fonti e licenza');
        license.href = './BESTIARIO-LICENZA.md';
        license.target = '_blank';
        license.rel = 'noopener noreferrer';
        let limit = 24;
        function results() {
            list.replaceChildren();
            const matches = searchBestiary(query);
            for (const creature of matches.slice(0, limit)) {
                const name = creature.it ?? creature.en;
                const details = el('details');
                details.append(el('summary', name === creature.en ? name : `${creature.it} · ${creature.en}`));
                const link = el('a', 'Scheda completa SRD');
                link.href = creature.url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                const form = el('form', '', 'combat-fields');
                const [countLabel, count] = inputNumber('Quantità', 1, 1, MAX_PARTICIPANTS);
                count.required = true;
                const [hpLabel, hp] = inputNumber('PF per creatura', creature.hp, 1, 99999);
                const [initLabel, init] = inputNumber('Iniziativa facoltativa', null, -999, 999);
                const submit = button('Inserisci nel combattimento', null);
                submit.type = 'submit';
                form.append(countLabel, hpLabel, initLabel, submit);
                form.onsubmit = event => {
                    event.preventDefault();
                    const amount = number(count);
                    const value = number(hp);
                    const entry = { name, role: 'enemy', initiative: number(init),
                        hp: value === null ? null : { enabled: false, max: value, current: value } };
                    void change(state => addParticipants(call(state), [entry], amount), `${amount} creature aggiunte.`)
                        .then(saved => { if (saved) openModule('combat'); });
                };
                details.append(el('p', `PF standard ${creature.hp} · DV ${creature.dice} · GS ${creature.cr}`), link, form);
                list.append(details);
            }
            if (!list.childElementCount) list.append(el('p', 'Nessun risultato. Usa l’inserimento manuale in Combattimento.', 'muted'));
            if (matches.length > limit) list.append(button('Altre creature', () => { limit += 24; results(); }));
        }
        search.oninput = () => { query = search.value; limit = 24; results(); };
        panel.append(label, list, license);
        results();
        return panel;
    }

    function hitPoints(row) {
        const details = el('div', '', 'combat-point-panel');
        const enabled = row.hp?.enabled === true;
        const toggle = button(enabled ? 'Disattiva gestione PF' : 'Attiva gestione PF', () => change(state =>
            hpSettings(state, row.id, { max: row.hp?.max ?? null, current: row.hp?.current ?? null, enabled: !enabled })));
        toggle.setAttribute('aria-pressed', String(enabled));
        const [maxLabel, max] = inputNumber('PF massimi', row.hp?.max, 1, 99999);
        const [currentLabel, current] = inputNumber('PF attuali', row.hp?.current, -99999, 99999);
        const form = el('form', '', 'combat-fields');
        const save = button('Salva PF', null);
        save.type = 'submit';
        form.onsubmit = event => {
            event.preventDefault();
            void change(state => hpSettings(state, row.id, {
                enabled, max: number(max), current: number(current),
            }));
        };
        form.append(maxLabel, currentLabel, save);
        const deltaForm = el('form', '', 'combat-fields');
        const [deltaLabel, delta] = inputNumber('Quantità PF', null, 1, 99999);
        delta.required = true;
        const canAdjust = row.hp?.enabled && row.hp.current !== null;
        for (const [label, cure] of [['Applica danni', false], ['Applica cure', true]]) {
            const apply = button(label, () => {
                if (delta.reportValidity()) void change(state => changeHp(state, row.id, number(delta), cure));
            }, !canAdjust);
            deltaForm.append(apply);
        }
        deltaForm.prepend(deltaLabel);
        deltaForm.onsubmit = event => event.preventDefault();
        details.append(el('h3', 'Punti ferita'), toggle, form, deltaForm);
        return details;
    }

    function selectParticipant(id) {
        selected = id;
        editingInitiative = false;
        editingHp = false;
        repaint();
        if (id) {
            const detail = document.getElementById('combat-detail');
            detail.focus({ preventScroll: true });
            if (matchMedia('(max-width: 899px)').matches) detail.scrollIntoView({ block: 'nearest' });
        }
    }

    function detailPanel(state, names) {
        const panel = section('Dettaglio partecipante');
        panel.id = 'combat-detail';
        panel.classList.add('combat-detail');
        panel.tabIndex = -1;
        panel.setAttribute('aria-label', 'Dettaglio partecipante');
        const index = state.order.findIndex(row => row.id === selected);
        if (index < 0) {
            panel.classList.add('combat-detail-empty');
            panel.append(el('p', 'Seleziona un partecipante dall’ordine delle iniziative.', 'muted'));
            return panel;
        }
        const row = state.order[index];
        const header = el('div', '', 'combat-detail-header');
        header.append(el('h3', names.get(row.id)), button('Chiudi dettaglio', () => {
            selectParticipant(null);
            document.getElementById('combat-row-' + row.id)?.focus({ preventScroll: true });
        }));
        const status = el('p', roles[row.role] + ' · Iniziativa ' + (row.initiative ?? '—'), 'muted');
        panel.append(header, status);
        if (editingInitiative) {
            const form = el('form', '', 'combat-fields');
            const [label, input] = inputNumber('Iniziativa', row.initiative, -999, 999);
            const save = button('Salva iniziativa', null, false, true);
            save.type = 'submit';
            form.append(label, save, button('Annulla', () => { editingInitiative = false; repaint(); }));
            form.onsubmit = event => {
                event.preventDefault();
                editingInitiative = false;
                const total = number(input);
                void change(value => ({ ...setInitiative(value, row.id, total),
                    manual: { ...value.manual, [row.id]: true } }));
            };
            panel.append(form);
        } else {
            panel.append(button('Modifica iniziativa', () => {
                editingInitiative = true;
                repaint();
                document.querySelector('#combat-detail input')?.focus({ preventScroll: true });
            }));
        }
        const actions = el('div', '', 'combat-actions');
        for (const [label, delta] of [['Sposta su', -1], ['Sposta giù', 1]]) {
            const neighbor = state.order[index + delta];
            actions.append(button(label, () => change(value => move(value, row.id, delta)),
                !neighbor || (!state.round && neighbor.initiative !== row.initiative)));
        }
        actions.append(button(row.excluded ? 'Reinserisci' : 'Escludi', () => change(value => {
            const next = exclude(value, row.id, !row.excluded);
            if (!value.round && !row.excluded && Object.hasOwn(value.reported ?? {}, row.id)) {
                next.withdrawn = { ...value.withdrawn, [row.id]: true };
            }
            return next;
        })));
        if (state.round) actions.append(button('Salta turno', () => change(value => skip(value, row.id)),
            row.excluded || state.spent.includes(row.id)));
        if (row.role !== 'pg') actions.append(button('Duplica', () => change(value => duplicate(value, row.id))));
        if (!state.round && Object.hasOwn(state.reported ?? {}, row.id)) {
            panel.append(el('p', 'Valore ricevuto dal Player · ' + state.reported[row.id], 'muted'));
        }
        panel.append(actions);
        if (row.role !== 'pg') {
            const hp = el('details');
            hp.open = editingHp;
            hp.ontoggle = () => { if (hp.isConnected) editingHp = hp.open; };
            hp.append(el('summary', 'Gestione PF'), hitPoints(row));
            panel.append(hp);
        }
        return panel;
    }

    function rosterPanel(state, names, rows = state.order, group = '') {
        const roster = section(group === 'pg' ? 'Iniziative ricevute' : group === 'others' ?
            'Creature e alleati' : 'Ordine delle iniziative');
        roster.classList.add('combat-order');
        if (group !== 'pg') {
            const hpButton = button(showHp ? 'Nascondi PF' : 'Mostra PF', () => { showHp = !showHp; repaint(); });
            hpButton.setAttribute('aria-pressed', String(showHp));
            roster.append(hpButton);
        }
        if (group === 'pg') {
            const invited = rows.filter(row => !row.excluded);
            const received = invited.filter(row => Object.hasOwn(state.reported ?? {}, row.id)).length;
            const missing = invited.filter(row => row.initiative == null).length;
            const summary = el('div', '', 'combat-prep-progress');
            const progress = el('progress');
            progress.max = invited.length || 1;
            progress.value = received;
            progress.setAttribute('aria-label', 'Risposte Player');
            summary.append(el('output', received + '/' + invited.length), progress);
            roster.append(summary, el('p', `Risposte Player ${received}/${invited.length} · Iniziative mancanti ${missing}`, 'muted'));
        }
        const list = el('ol', '', 'combat-roster');
        list.dataset.hp = String(showHp && group !== 'pg');
        const legend = el('div', '', 'combat-row combat-column-labels muted');
        legend.setAttribute('aria-hidden', 'true');
        legend.append(...['Partecipante', 'Tipo', group === 'pg' ? 'Risposta' : 'Turno', 'Iniz.', ...(showHp && group !== 'pg' ? ['PF'] : [])].map(label => el('span', label)));
        roster.append(legend);
        rows.forEach(row => {
            const item = el('li', '', 'combat-entry');
            const current = row.id === state.current;
            const turn = row.excluded ? 'Escluso' : current ? 'Corrente' : state.spent.includes(row.id) ? 'Concluso' : '—';
            item.dataset.turn = turn;
            if (group === 'pg' && !row.excluded) item.dataset.response = Object.hasOwn(state.reported ?? {}, row.id) ?
                'received' : row.initiative == null ? 'waiting' : 'manual';
            if (current) item.setAttribute('aria-current', 'step');
            const pick = button('', () => selectParticipant(row.id));
            pick.id = 'combat-row-' + row.id;
            pick.className = 'combat-row';
            pick.setAttribute('aria-pressed', String(row.id === selected));
            const label = names.get(row.id);
            const name = el('strong', label, 'combat-row-name');
            name.title = label;
            pick.append(name, el('span', roles[row.role], 'combat-role combat-role-' + row.role),
                el('span', !state.round && state.request && row.role === 'pg' && !row.excluded ?
                    (Object.hasOwn(state.reported ?? {}, row.id) ? 'Ricevuta' : row.initiative == null ? 'Manca' : 'Manuale') : turn, 'combat-row-status'), el('span', String(row.initiative ?? '—'), 'combat-initiative'));
            if (showHp && group !== 'pg' && row.hp?.enabled) pick.append(el('span',
                `PF ${row.hp.current ?? '—'} / ${row.hp.max ?? '—'}`, 'combat-hp'));
            item.append(pick);
            list.append(item);
        });
        roster.append(list);
        if (group === 'pg') roster.append(el('p', 'Puoi inserire o correggere i valori mancanti ed escludere un partecipante.', 'muted'));
        if (group === 'others' && !rows.length) roster.append(el('p', 'Nessuna creatura o alleato aggiunto.', 'muted'));
        return roster;
    }

    function tracker() {
        let state;
        try { state = store.read().state; }
        catch { return section('Combattimento', el('p', 'Archivio locale del combattimento non leggibile.')); }
        const info = el('p', notice, 'work-notice');
        info.setAttribute('role', 'status');
        const shared = el('p', '', 'muted');
        shared.id = 'combat-sync';
        shared.hidden = true;
        const actions = el('div', '', 'combat-actions');
        const preparing = state && !state.round && state.request;
        const panel = section(preparing ? 'Preparazione combattimento' : 'Combattimento', info, shared, actions);
        const names = state ? participantNames(state.order) : null;
        if (!state) actions.append(button('CHIAMA COMBATTIMENTO', () => change(call), false, true));
        else {
            const current = state.order.find(row => row.id === state.current);
            const next = nextTurn(state);
            if (state.round) {
                const heading = el('div', '', 'combat-current');
                heading.append(el('strong', 'Round ' + state.round),
                    el('strong', 'Turno · ' + (current?.excluded ? 'partecipante escluso' : names.get(current?.id) ?? '—')),
                    el('span', 'Prossimo · ' + (names.get(next?.id) ?? '—'), 'muted'));
                panel.insertBefore(heading, actions);
                actions.append(button('PROSSIMO TURNO', () => change(advance), !next, true),
                    button('Correggi ultimo turno', () => change(correct), !state.undo));
            } else {
                actions.append(button('Avvia combattimento', () => change(start), !state.order.some(row => !row.excluded), true));
            }
            if (!state.round) actions.append(button('Annulla preparazione', () => {
                if (confirm('Annullare la preparazione e chiudere le richieste di iniziativa?')) {
                    selected = null;
                    editingInitiative = editingHp = false;
                    void change(() => null, 'Preparazione annullata.');
                }
            }));
            if (state.round || !preparing) actions.append(button('TERMINA COMBATTIMENTO', () => {
                if (confirm('Terminare il combattimento corrente?')) {
                    selected = null;
                    editingInitiative = false;
                    editingHp = false;
                    void change(() => null, 'Combattimento terminato in questo browser.');
                }
            }));
        }
        const retry = button('Riprova sincronizzazione Player', sync);
        retry.id = 'combat-retry';
        retry.hidden = true;
        actions.append(button('Bestiario', () => { bestiaryOpen = !bestiaryOpen; repaint(); }), retry);
        const layout = el('div', '', 'combat-layout');
        layout.append(panel);
        const add = el('details');
        add.append(el('summary', 'Aggiungi partecipante'), participantForm());
        if (preparing) {
            const body = el('div', '', 'combat-console combat-preparation');
            const side = el('div', '', 'combat-prep-side');
            const others = rosterPanel(state, names, state.order.filter(row => row.role !== 'pg'), 'others');
            others.append(add, actions);
            side.append(others);
            if (bestiaryOpen) side.append(bestiary());
            const detail = detailPanel(state, names);
            if (selected) side.append(detail);
            body.append(rosterPanel(state, names, state.order.filter(row => row.role === 'pg'), 'pg'), side);
            layout.append(body);
        } else {
            panel.append(add);
            if (state) {
                const body = el('div', '', 'combat-console');
                body.append(rosterPanel(state, names), detailPanel(state, names));
                layout.append(body);
            }
            if (bestiaryOpen) layout.append(bestiary());
        }
        return layout;
    }

    function repaint() {
        const target = document.getElementById('combat-module');
        if (!target) return;
        target.replaceChildren(target.dataset.view === 'bestiary' ? bestiary() : tracker());
        status();
    }

    function refreshResponses() {
        const target = document.getElementById('combat-module');
        const field = document.activeElement;
        if (target?.contains(field) && field.matches('input, select')) {
            field.addEventListener('blur', () => requestAnimationFrame(() => {
                if (!target.contains(document.activeElement) || !document.activeElement.matches('input, select, button')) repaint();
            }), { once: true });
        } else repaint();
    }

    store.watch(() => { refreshResponses(); sync(); });
    return { connect, sync, repaint, journal: store, connectClock(next, blocked = false) { clock = next; clockBlocked = blocked; } };
}
