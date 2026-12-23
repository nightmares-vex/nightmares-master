import { cancelRitual, configureRitual, resolveRitual } from './ritual-domain.mjs';
import { previewRitualRead, previewRitualUpdate, ritualChanges, ritualPath, ritualSession,
    watchPreviewRituals } from '../../player-050-rules-rc/ritual-exchange.mjs';

const el = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text ?? '', className });
const button = (text, click, primary = false) => Object.assign(el('button', text, primary ? 'primary' : ''),
    { type: 'button', onclick: click });
const field = (label, input) => {
    const wrap = el('label', '', 'work-field');
    input.setAttribute('aria-label', label);
    wrap.append(el('span', label), input);
    return wrap;
};
const input = (type, options = {}) => Object.assign(el('input'), { type, ...options });
const number = (min, max, value) => input('number', { min, max, step: 1, value, required: true });

const helpTopics = {
    proposal: ['Proposta e quote', [
        'Avvia una sessione e scegli un celebrante presente con account associato. Con slot 0 o 1 partecipa solo il celebrante. Lo slot 2 ammette un assistente e dal 3 se ne possono aggiungere due, presenti, associati e distinti.',
        'Indica incantesimo, livello effettivo e livello dello slot. Il Carico totale segue il livello dello slot, con un minimo di un punto. Ogni partecipante riceve almeno un punto e al celebrante spetta il residuo.',
        'Una modifica a incantesimo, livelli, partecipanti o quote crea una nuova revisione. Chiedi nuovamente le adesioni alla proposta corrente.',
    ]],
    resolution: ['Attestazione e risoluzione', [
        'Attendi le adesioni della revisione corrente. Per risolvere, indica almeno 10 minuti di preparazione, attesta che i partecipanti erano presenti e qualificati e che l’incantesimo era accessibile al celebrante.',
        'Registra se le condizioni erano adeguate e se la preparazione si è svolta senza interruzioni. La risoluzione comunica le quote assegnate.',
    ]],
    share: ['Quote e dichiarazioni', [
        'Dopo la risoluzione, ogni partecipante applica manualmente la propria quota e può dichiararne l’applicazione al Master.',
        'Lo stato attesta la ricezione della dichiarazione del partecipante. L’effettiva applicazione resta da gestire tra partecipante e Master.',
    ]],
};

export function createRitualPanel({ campaign, preview, access }) {
    const panel = el('section', '', 'panel work-panel');
    panel.id = 'ritual-module';
    const feedback = el('p', '', 'work-notice');
    feedback.setAttribute('role', 'status');
    const edit = el('div', '', 'ritual-editor'), cards = el('div', '', 'work-list ritual-cards'), actions = el('div', '', 'work-actions');
    const workspace = el('div', '', 'ritual-workspace');
    workspace.append(edit, cards);
    const heading = el('div', undefined, 'ritual-heading');
    const help = el('dialog', undefined, 'ritual-help');
    const helpTitle = el('h2', 'Guida ai rituali');
    helpTitle.id = 'ritual-help-title';
    help.setAttribute('aria-labelledby', helpTitle.id);
    const closeHelp = button('Chiudi aiuto', () => help.close());
    const helpBody = el('div', undefined, 'ritual-help-body');
    const helpHeader = el('div', undefined, 'dialog-head');
    helpHeader.append(helpTitle, closeHelp);
    help.append(helpHeader, helpBody);
    let helpOpener;
    function helpButton(label, topics) {
        const control = button(label, () => {
            helpOpener = control;
            helpBody.replaceChildren(...topics.map(topic => {
                const [title, lines] = helpTopics[topic];
                const section = el('section');
                section.append(el('h3', title), ...lines.map(line => el('p', line)));
                return section;
            }));
            help.showModal();
            closeHelp.focus();
        });
        control.className = 'ritual-help-trigger';
        control.setAttribute('aria-haspopup', 'dialog');
        const icon = el('span', 'ⓘ');
        icon.setAttribute('aria-hidden', 'true');
        control.prepend(icon);
        return control;
    }
    const overviewHelp = helpButton('Guida ai rituali', ['proposal', 'resolution', 'share']);
    help.addEventListener('close', () => {
        if (panel.isConnected && access()) (helpOpener?.isConnected ? helpOpener : overviewHelp).focus({ preventScroll: true });
        helpOpener = undefined;
    });
    heading.append(el('h2', 'Rituali cooperativi'), overviewHelp);
    panel.append(heading, feedback, actions, workspace, help);
    let rows = {}, source, stop, busy = false, draftSession, readEpoch = 0;

    // Keep the editor mounted while live acknowledgements repaint the list.
    // Position it alongside its own ritual without changing record order.
    function positionAttestation() {
        const target = edit.firstElementChild?.dataset.ritualTarget;
        const entries = Array.from(cards.children);
        const index = target ? entries.findIndex(card => card.dataset.ritualId === target) : -1;
        workspace.classList.toggle('ritual-attesting', index !== -1);
        if (index !== -1) edit.style.setProperty('--ritual-row', String(index + 1));
        else edit.style.removeProperty('--ritual-row');
        entries.forEach((card, position) => {
            card.classList.toggle('ritual-attest-target', position === index);
            card.style.setProperty('--ritual-row', String(position + 1));
        });
    }

    function setEditor(form) {
        edit.replaceChildren(...(form ? [form] : []));
        positionAttestation();
    }

    function current() { return ritualSession(campaign(), preview); }
    const previewSource = {
        read: path => previewRitualRead(path),
        update: (changes, calculate) => previewRitualUpdate(calculate ?? (() => changes)),
        watch: (_path, refresh) => watchPreviewRituals(refresh),
    };

    async function readRows(expected) {
        const epoch = ++readEpoch;
        try {
            const next = await expected.read(ritualPath);
            if (source !== expected || epoch !== readEpoch) return;
            rows = next ?? {};
            repaint();
        } catch {
            if (source !== expected || epoch !== readEpoch) return;
            rows = {};
            feedback.textContent = 'Comunicazioni rituali non disponibili.';
            repaint();
        }
    }

    function sync() {
        const granted = panel.isConnected && access();
        const next = granted ? (preview ? previewSource : granted) : null;
        if (next !== source) {
            if (help.open && !next) help.close();
            stop?.();
            stop = null;
            source = next;
            rows = {};
            setEditor();
            if (next) {
                stop = next.watch(ritualPath, () => readRows(next), () => readRows(next));
                void readRows(next);
            }
        }
        if (draftSession && (current()?.id !== draftSession || current()?.state !== 'active')) setEditor();
        repaint();
    }

    function draft(id, record) {
        const session = current();
        if (!source || busy || session?.state !== 'active') return;
        draftSession = session.id;
        const names = Object.keys(session.attendance ?? {}).filter(pg => session.attendance[pg] && session.owners[pg] && session.players[pg]?.active);
        const choose = selected => {
            const select = el('select');
            select.append(new Option('Seleziona', ''));
            for (const pg of names) select.append(new Option(session.players[pg].name, pg));
            select.value = selected ?? '';
            select.required = true;
            return select;
        };
        const form = el('form', '', 'work-form panel work-panel ritual-draft');
        const spell = input('text', { value: record?.spell ?? '', maxLength: 120, required: true });
        const level = number(0, 9, record?.level ?? 1), slot = number(0, 9, record?.slot ?? 1);
        const lead = choose(record?.participants.celebrant.pg);
        const roles = el('div', '', 'ritual-roles');
        const assistantCount = el('select');
        ['Nessuno', 'Uno', 'Due'].forEach((label, index) => assistantCount.append(new Option(label, index)));
        assistantCount.value = String(Number(Boolean(record?.participants.assistant1)) + Number(Boolean(record?.participants.assistant2)));
        const assistants = ['assistant1', 'assistant2'].map((seat, index) => {
            const row = record?.participants[seat];
            const pg = choose(row?.pg);
            const share = number(1, 8, row?.share ?? 1);
            const fields = el('div', '', 'ritual-assistant');
            fields.append(field('Assistente ' + (index + 1), pg), field('Quota assistente ' + (index + 1), share));
            return { pg, share, fields };
        });
        const leadFields = el('div', '', 'ritual-field-pair');
        leadFields.append(field('Celebrante', lead), field('Numero di assistenti', assistantCount));
        roles.append(leadFields,
            ...assistants.map(({ fields }) => fields));

        const total = el('p', '', 'ritual-draft-total');
        total.setAttribute('aria-live', 'polite');
        const review = input('checkbox', { required: true });
        const confirmation = el('div');
        confirmation.append(field('Ho verificato di nuovo ruoli e quote', review));
        const save = Object.assign(el('button', 'Invia proposta', 'primary'), { type: 'submit' });
        const configuration = el('div', '', 'ritual-surface ritual-configuration');
        const levels = el('div', '', 'ritual-field-pair');
        levels.append(field('Livello effettivo', level), field('Livello dello slot', slot));
        configuration.append(el('h4', 'Configurazione'), field('Incantesimo', spell), levels);
        const participants = el('div', '', 'ritual-surface');
        participants.append(el('h4', 'Partecipanti e quote di Carico'), roles, total);
        const layout = el('div', '', 'ritual-draft-layout');
        layout.append(configuration, participants);
        const tools = el('div', '', 'ritual-form-actions');
        tools.append(helpButton('Aiuto sulla proposta', ['proposal']),
            button('Chiudi proposta', () => setEditor()), save);
        form.append(el('h3', record ? 'Modifica proposta' : 'Nuovo rituale'));
        if (record) form.append(el('p', record.spell + ' · Revisione ' + record.revision, 'muted'));
        form.append(layout, confirmation, tools);

        const selected = () => assistants.slice(0, Number(assistantCount.value))
            .map(({ pg, share }) => ({ pg: pg.value, share: share.valueAsNumber }));
        let needsReview = false, wasValid = false;
        function summarize(event) {
            const levelsValid = spell.value.trim() && level.validity.valid && slot.validity.valid;
            const load = Math.max(1, slot.valueAsNumber);
            const capacity = Math.min(2, load - 1);
            const count = Number(assistantCount.value);
            roles.hidden = !levelsValid;
            lead.disabled = !levelsValid;
            assistantCount.disabled = !levelsValid || !lead.value;
            for (const option of assistantCount.options) option.disabled = Number(option.value) > capacity;
            assistants.forEach(({ pg, share, fields }, index) => {
                const shown = levelsValid && Boolean(lead.value) && index < count;
                fields.hidden = !shown;
                pg.disabled = !shown;
                share.disabled = !shown || !pg.value;
                share.max = Math.max(1, load - count);
            });
            const participants = [lead, ...assistants.slice(0, count).map(({ pg }) => pg)];
            for (const selector of participants) {
                const occupied = participants.filter(other => other !== selector).map(other => other.value);
                for (const option of selector.options) option.disabled = !!option.value &&
                    option.value !== selector.value && occupied.includes(option.value);
            }
            const shares = selected();
            const remainder = load - shares.reduce((sum, row) => sum + row.share, 0);
            const distinct = new Set(participants.map(selector => selector.value)).size === participants.length;
            const valid = levelsValid && count <= capacity && distinct && participants.every(selector => selector.value)
                && shares.every(row => Number.isInteger(row.share) && row.share >= 1) && remainder >= 1;
            if (event && event.target !== review && (record || wasValid)) {
                needsReview = true;
                review.checked = false;
            }
            wasValid = Boolean(valid);
            confirmation.hidden = !needsReview || !valid;
            review.disabled = confirmation.hidden;
            save.disabled = !valid || needsReview && !review.checked;

            if (!levelsValid) total.textContent = 'Compila incantesimo, livello effettivo e livello dello slot.';
            else if (count > capacity) total.textContent = 'Lo slot consente ' + capacity + ' assistenti. Scegli di nuovo il numero e verifica le quote.';
            else if (!valid) total.textContent = 'Carico totale ' + load + ' · Scegli ruoli distinti e lascia almeno un punto al celebrante.';
            else total.replaceChildren('Carico totale ', el('strong', String(load)), ' · Quota celebrante ',
                el('strong', String(remainder)), shares.length ? ' + ' + shares.map(row => row.share).join(' + ') + ' (assistenti)' : '');
            if (levelsValid && capacity === 0 && count === 0) total.append(' · Questo slot è riservato al celebrante.');
            if (record && valid) total.append(' · Una variazione richiede nuove adesioni.');
        }
        form.addEventListener('input', summarize);
        summarize();
        form.addEventListener('submit', event => {
            event.preventDefault();
            summarize();
            if (save.disabled || !form.reportValidity()) return;
            const terms = { spell: spell.value.trim(), level: level.valueAsNumber, slot: slot.valueAsNumber,
                celebrant: lead.value, assistants: selected() };
            const target = id ?? crypto.randomUUID().replaceAll('-', '');
            void write(target, session.id, (before, live) =>
                configureRitual(before, live, record?.revision ?? 0, terms), 'Proposta inviata.', true);
        });
        setEditor(form);
        spell.focus();
    }

    async function write(id, sessionId, change, message, closeDraft = false) {
        const expected = source;
        if (!expected || busy || current()?.id !== sessionId || !navigator.onLine) return;
        busy = true;
        feedback.textContent = 'Invio in corso…';
        repaint();
        try {
            async function calculate() {
                const before = await expected.read(ritualPath + '/' + id);
                if (source !== expected || current()?.id !== sessionId) throw Error('RITUAL_SESSION');
                const next = change(before, current());
                return next === before ? {} : ritualChanges(id, before, next);
            }
            if (preview) await expected.update(null, calculate);
            else {
                const changes = await calculate();
                if (Object.keys(changes).length) await expected.update(changes);
            }
            if (source !== expected) return;
            feedback.textContent = message;
            if (closeDraft) setEditor();
            await readRows(expected);
        } catch (error) {
            if (source !== expected) return;
            feedback.textContent = ({
                RITUAL_SHARE: 'Verifica le quote. Ogni partecipante deve ricevere almeno un punto.',
                RITUAL_SPELL: 'Verifica incantesimo, livello effettivo e livello dello slot.',
                RITUAL_PARTICIPANTS: 'Scegli partecipanti distinti.',
                RITUAL_PREPARATION: 'Verifica la durata e le attestazioni della preparazione.',
                RITUAL_ACCEPTANCES: 'Attendi le adesioni alla proposta corrente.',
                RITUAL_PARTICIPANT: 'Controlla presenze e associazioni dei partecipanti.',
            })[error.message] ?? 'Operazione rifiutata. Rileggi la proposta e la sessione.';
        } finally {
            busy = false;
            repaint();
        }
    }

    function resolveForm(id, record) {
        const form = el('form', '', 'work-form panel work-panel ritual-attest');
        form.dataset.ritualTarget = id;
        const minutes = number(10, Number.MAX_SAFE_INTEGER, '');
        const present = input('checkbox', { required: true }), accessible = input('checkbox', { required: true });
        const adequate = input('checkbox'), uninterrupted = input('checkbox');
        const tools = el('div', '', 'ritual-form-actions');
        tools.append(helpButton('Aiuto sulla risoluzione', ['resolution', 'share']),
            button('Chiudi attestazione', () => setEditor()),
            Object.assign(el('button', 'Risolvi e comunica le quote', 'primary'), { type: 'submit' }));
        form.append(el('h3', 'Attesta la preparazione'), el('p', record.spell + ' · Revisione ' + record.revision, 'muted'),
            field('Minuti di preparazione', minutes),
            field('Partecipanti qualificati e presenti per tutta la preparazione', present),
            field('Incantesimo normalmente accessibile al celebrante', accessible),
            field('Condizioni adeguate', adequate), field('Preparazione senza interruzioni', uninterrupted),
            tools);
        form.addEventListener('submit', event => {
            event.preventDefault();
            void write(id, record.sessionId, (before, live) => resolveRitual(before, live, record.revision, {
                preparedMinutes: minutes.valueAsNumber, allPresentAndQualified: present.checked, spellAccessible: accessible.checked,
                conditionsAdequate: adequate.checked, uninterrupted: uninterrupted.checked,
            }), 'Quote risolte e comunicate.', true);
        });
        draftSession = record.sessionId;
        setEditor(form);
        minutes.focus();
    }

    function repaint() {
        const session = current();
        const active = session?.state === 'active';
        actions.replaceChildren();
        if (!source) actions.append(el('p', 'Comunicazioni rituali disponibili con accesso Master attivo.'));
        else if (active) {
            const create = button('Configura rituale', () => draft(), true);
            create.disabled = busy || !navigator.onLine;
            actions.append(create);
        } else actions.append(el('p', 'Apri una sessione per configurare nuovi rituali.'));
        cards.replaceChildren();
        for (const [id, record] of Object.entries(rows)) {
            const seats = Object.values(record.participants);
            const pending = record.phase === 'resolved' && seats.some(row => row.declaredRevision !== record.revision);
            if (record.sessionId !== session?.id && !pending) continue;
            const card = el('article', '', 'panel work-panel ritual-card');
            card.dataset.ritualId = id;
            const phase = { open: 'Proposta', resolved: 'Risolto', cancelled: 'Annullato' }[record.phase];
            const resolved = record.phase === 'resolved', cancelled = record.phase === 'cancelled';
            const header = el('div', '', 'ritual-card-header'), identity = el('div'), meta = el('div', '', 'ritual-card-meta');
            const nameHeading = el('h3', record.spell);
            nameHeading.setAttribute('aria-label', record.spell + ' · ' + phase);
            meta.append(el('span', phase, 'state-tag ' + (resolved ? 'confirmed' : cancelled ? 'absent' : 'waiting')),
                el('strong', 'Revisione ' + record.revision));
            identity.append(meta, nameHeading, el('p',
                'Livello effettivo ' + record.level + ' · Slot ' + record.slot, 'muted'));
            const total = el('div', '', 'ritual-card-total');
            total.append(el('small', 'Carico totale'), el('strong', String(seats.reduce((sum, row) => sum + row.share, 0))));
            header.append(identity, total);
            const body = el('div', '', 'ritual-card-body'), roster = el('div', '', 'ritual-roster');
            const table = el('table', '', 'ritual-participants'), caption = el('caption',
                resolved ? 'Quote e dichiarazioni dei partecipanti' : 'Partecipanti, adesioni e quote');
            const columns = el('tr');
            for (const label of ['Partecipante / ruolo', 'Quota', resolved ? 'Dichiarazione' : 'Adesione']) {
                const th = el('th', label);
                th.scope = 'col';
                columns.append(th);
            }
            const thead = el('thead'), tbody = el('tbody');
            thead.append(columns);
            table.append(caption, thead, tbody);
            roster.append(table);
            let confirmedCount = 0;
            for (const [seat, row] of Object.entries(record.participants)) {
                const state = record.phase === 'resolved' ?
                    (row.declaredRevision === record.revision ? 'Applicazione dichiarata' : 'In attesa di dichiarazione') :
                    (record.phase === 'open' ? (row.acceptedRevision === record.revision ? 'Adesione confermata' : 'In attesa di adesione') : 'Annullato');
                const name = campaign().players[row.pg]?.name ?? row.pg;
                const confirmed = record.phase === 'open' ? row.acceptedRevision === record.revision
                    : record.phase === 'resolved' && row.declaredRevision === record.revision;
                if (confirmed) confirmedCount++;
                const line = el('tr'), who = el('th');
                who.scope = 'row';
                who.append(el('strong', name), el('small', seat === 'celebrant' ? 'Celebrante' :
                    seat === 'assistant1' ? 'Assistente 1' : 'Assistente 2', 'muted'));
                const quota = el('td', String(row.share), 'ritual-participant-share');
                const receipt = el('td');
                receipt.append(el('span', state, 'state-tag ' + (confirmed ? 'confirmed' : cancelled ? 'absent' : 'waiting')));
                line.append(who, quota, receipt);
                tbody.append(line);
            }
            const stage = el('div', '', 'ritual-surface ritual-stage');
            stage.append(el('h4', resolved ? 'Risoluzione e verifica' : 'Stato e azioni'));
            if (cancelled) stage.append(el('p', 'Rituale annullato.', 'muted'));
            else {
                const status = el('div', '', 'ritual-stage-count');
                status.append(el('span', resolved ? 'Dichiarazioni ricevute' : 'Adesioni confermate', 'muted'),
                    el('strong', confirmedCount + '/' + seats.length));
                const bar = el('div', '', 'ritual-stage-progress');
                bar.setAttribute('aria-hidden', 'true');
                for (let index = 0; index < seats.length; index++) {
                    bar.append(el('span', '', index < confirmedCount ? 'confirmed' : ''));
                }
                stage.append(status, bar);
            }
            if (resolved) stage.append(el('p', 'Quote risolte e comunicate.', 'muted'),
                el('p', helpTopics.share[1][1], 'ritual-stage-note'),
                helpButton('Aiuto su quote e dichiarazioni', ['share']));
            else if (!cancelled) stage.append(el('p', confirmedCount === seats.length ?
                'Tutte le adesioni della revisione corrente sono confermate.' :
                'Attendi le adesioni mancanti alla proposta corrente.', 'muted'));
            if (record.phase === 'open' && active && record.sessionId === session.id && source) {
                const tools = el('div', '', 'ritual-card-actions');
                const resolve = button('Attesta e risolvi', () => resolveForm(id, record), true);
                resolve.disabled = busy || seats.some(row => row.acceptedRevision !== record.revision);
                const cancel = button('Annulla rituale', () => write(id, record.sessionId,
                    (before, live) => cancelRitual(before, live, record.revision), 'Rituale annullato.', true));
                cancel.classList.add('ritual-cancel');
                tools.append(resolve, button('Modifica proposta', () => draft(id, record)), cancel);
                stage.append(tools);
            }
            body.append(roster, stage);
            card.append(header, body);
            cards.append(card);
        }
        positionAttestation();
    }

    return { mount(page) { page.append(panel); sync(); }, sync };
}
