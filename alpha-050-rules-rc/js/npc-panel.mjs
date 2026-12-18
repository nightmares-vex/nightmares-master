import { backupManifest, manifestPanel } from './backup-manifest.mjs';
import {
    MAX_NPC_BYTES, NPC_FIELDS, deleteNpc, nonce, npcFromProposal, raceLabels,
    recordById, saveNpc, searchNpcs, sexLabels,
} from './npc-domain.mjs';
import { makeNpcBackup, parseNpcBackup } from './npc-backup.mjs';
import { NpcConflict, createNpcStore } from './npc-store.mjs';

const labels = {
    name: 'Nome e cognome', race: 'Razza', sex: 'Sesso', age: 'Età',
    location: 'Località', occupation: 'Ruolo / Professione', notes: 'Annotazioni del Master',
};

function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
}

function action(text, run, disabled = false) {
    const button = node('button', text);
    button.type = 'button';
    button.disabled = disabled;
    button.addEventListener('click', run);
    return button;
}

function group(...elements) {
    const row = node('div', undefined, 'utility-actions');
    row.append(...elements);
    return row;
}

function field(key, value) {
    const label = node('label', labels[key]);
    label.htmlFor = 'npc-' + key;
    const input = node(key === 'notes' ? 'textarea' : key === 'sex' ? 'select' : 'input');
    input.id = label.htmlFor;
    input.name = key;
    input.required = key === 'name';
    input.autocomplete = 'off';
    if (key === 'sex') {
        for (const [option, caption] of [['', 'Non specificato'], ...Object.values(sexLabels).map(text => [text, text])]) {
            const item = node('option', caption);
            item.value = option;
            input.append(item);
        }
    } else {
        input.maxLength = NPC_FIELDS[key];
    }
    const wrapper = node('div', undefined, 'utility-field');
    if (key === 'race') {
        const choices = node('datalist');
        choices.id = 'npc-races';
        input.setAttribute('list', choices.id);
        for (const value of Object.values(raceLabels)) {
            const option = node('option');
            option.value = value;
            choices.append(option);
        }
        wrapper.append(choices);
    }
    if (key === 'notes') {
        input.rows = 5;
        wrapper.classList.add('npc-notes');
    }
    input.value = value ?? '';
    wrapper.append(label, input);
    return wrapper;
}

export function mountNpcPanel(root, proposal, focusBackup=false) {
    const body = node('div', undefined, 'npc-body');
    const status = node('p', undefined, 'utility-status');
    status.setAttribute('role', 'status');
    root.classList.add('panel', 'utility-tool', 'npc-panel');
    root.append(node('h1', 'Registro PNG'), status, body);

    let initial = proposal ? npcFromProposal(proposal) : null;
    proposal = null;
    let cloud, store, stop, state, editor, restore, confirmAction, download, manifest;
    let query = '', message = '', backupOpen = focusBackup, phase = 'blocked', busy = false;
    let epoch = 0, request = 0, online = navigator.onLine;
    let writing = false, interrupted = false;
    const pendingNotice = 'Un’operazione è rimasta senza conferma. Verifica il registro prima di ripeterla.';
    function beforeLeave(event) {
        if (editor?.dirty || restore || writing) {
            event.preventDefault();
            event.returnValue = '';
        }
    }
    window.addEventListener('beforeunload', beforeLeave);
    const available = () => Boolean(store && cloud?.ready() && online);
    const current = ticket => ticket === epoch && available();
    const updateStatus = () => { status.textContent = message; };

    function clear() {
        ++epoch;
        ++request;
        stop?.();
        stop = store = cloud = state = editor = restore = confirmAction = manifest = undefined;
        if (download) URL.revokeObjectURL(download);
        download = undefined;
        query = message = '';
        backupOpen = focusBackup;
        busy = writing = false;
        phase = 'blocked';
    }

    function accept(snapshot) {
        if (phase === 'loading') message = '';
        if (!state || snapshot.revision >= state.revision) state = snapshot;
        phase = 'ready';
    }

    async function refresh() {
        if (!available()) return;
        const ticket = epoch;
        const order = ++request;
        try {
            const snapshot = await store.read();
            if (!current(ticket) || order !== request) return;
            accept(snapshot);
            if (interrupted) {
                message = pendingNotice;
                interrupted = false;
            }
            if (initial) startEditor(undefined, initial);
            initial = null;
            if (!editor && !restore && !busy) render();
            else if (!body.hasChildNodes()) render();
        } catch {
            if (!current(ticket) || order !== request) return;
            state = editor = restore = confirmAction = undefined;
            query = '';
            phase = 'error';
            message = 'Lettura del Registro PNG non riuscita.';
            render();
        }
    }

    function connect(next, connected) {
        if ((next || undefined) === cloud && connected === online && phase !== 'blocked') return;
        if (!next && !cloud && connected === online && phase === 'blocked' && body.hasChildNodes()) return;
        interrupted ||= writing;
        clear();
        online = connected;
        if (next?.ready() && online) {
            cloud = next;
            const source = {
                ready: () => cloud === next && online && next.ready(),
                read: path => next.read(path),
                update: changes => next.update(changes),
                watch: (path, changed, error) => next.watch(path, changed, error),
            };
            store = createNpcStore(source);
            phase = 'loading';
            const ticket = epoch;
            stop = store.watch(() => {
                if (current(ticket)) void refresh();
            }, () => {
                if (ticket === epoch) connect(null, online);
            });
        } else {
            initial = null;
        }
        render();
    }

    function startEditor(record, values) {
        const fields = record ? Object.fromEntries(Object.keys(NPC_FIELDS).filter(key => key in record)
            .map(key => [key, record[key]])) : values ?? {};
        editor = {
            id: record?.id, creation: record ? undefined : nonce(), fields,
            revision: state.revision, dirty: Boolean(values), review: false,
        };
        confirmAction = undefined;
        message = '';
        render();
        body.querySelector('#npc-name')?.focus();
    }

    function ask(question, label, run) {
        confirmAction = { question, label, run };
        render();
        body.querySelector('.npc-confirm button')?.focus();
    }

    function promptLeave(leave) {
        if (busy) {
            message = 'Operazione in corso. Attendi il riscontro del registro.';
            updateStatus();
            return false;
        }
        if (!editor?.dirty && !restore) return true;
        ask('Scartare le modifiche e tornare alla navigazione?', 'Scarta e continua', leave);
        return false;
    }

    function closeEditor() {
        editor = confirmAction = undefined;
        message = '';
        render();
        body.querySelector('.npc-new')?.focus();
    }

    async function write(kind, expected, change) {
        if (!available() || busy) return;
        const ticket = epoch;
        busy = writing = true;
        confirmAction = undefined;
        message = 'Attendo la conferma del Registro PNG…';
        render();
        try {
            const snapshot = await store.write(expected, kind, change);
            if (!current(ticket)) return;
            if (kind === 'restore') {
                const observed = await store.read();
                if (!current(ticket)) return;
                if (observed.revision !== snapshot.revision || observed.mutation.id !== snapshot.mutation.id)
                    throw Error('Ripristino PNG da verificare. Il registro riletto è cambiato.');
                manifest = restore?.manifest;
            }
            accept(snapshot);
            editor = restore = undefined;
            message = { save: 'PNG salvato.', delete: 'PNG eliminato.', restore: 'Registro PNG ripristinato.' }[kind];
        } catch (error) {
            if (!current(ticket)) return;
            if (error instanceof NpcConflict) accept(error.state);
            const unsure = error.message.startsWith('Salvataggio non confermato.');
            if (editor && (error instanceof NpcConflict || unsure)) editor.review = true;
            if (kind === 'restore') restore = undefined;
            message = error.message;
        } finally {
            if (current(ticket)) {
                busy = writing = false;
                render();
            }
        }
    }

    async function rereadDraft() {
        if (!available() || busy || !editor) return;
        const ticket = epoch;
        const draft = editor;
        busy = true;
        render();
        try {
            const snapshot = await store.read();
            if (!current(ticket) || editor !== draft) return;
            accept(snapshot);
            draft.revision = state.revision;
            draft.review = false;
            const record = draft.id && recordById(state.entries, draft.id);
            draft.latest = record || (draft.id ? null : undefined);
            message = 'Registro riletto. Controlla la scheda prima di confermare.';
        } catch {
            if (current(ticket)) message = 'Lettura del Registro PNG non riuscita.';
        } finally {
            if (current(ticket)) {
                busy = false;
                render();
            }
        }
    }

    async function exportBackup() {
        if (!available() || busy) return;
        const ticket = epoch;
        busy = true;
        render();
        try {
            const snapshot = await store.read();
            if (!current(ticket)) return;
            const text = await makeNpcBackup(snapshot.entries, location.origin);
            if (!current(ticket)) return;
            const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            if (download) URL.revokeObjectURL(download);
            download = url;
            const link = node('a');
            link.href = url;
            link.download = 'nightmares-registro-png.json';
            link.click();
            setTimeout(() => {
                if (download === url) {
                    URL.revokeObjectURL(url);
                    download = undefined;
                }
            }, 200);
            manifest = backupManifest('npc', JSON.parse(text));
            message = 'Backup PNG esportato.';
        } catch {
            if (current(ticket)) message = 'Esportazione del Registro PNG non riuscita.';
        } finally {
            if (current(ticket)) {
                busy = false;
                render();
            }
        }
    }

    async function inspectBackup(file) {
        if (!file || !available() || busy) return;
        const ticket = epoch;
        const revision = state.revision;
        restore = undefined;
        busy = true;
        render();
        try {
            if (file.size > MAX_NPC_BYTES) throw Error('Il backup supera 3 MiB.');
            const text = await file.text();
            if (!current(ticket)) return;
            const contents = await parseNpcBackup(text, location.origin);
            if (current(ticket)) {
                restore = { ...contents, revision, manifest: backupManifest('npc', JSON.parse(text)) };
                message = 'Backup verificato.';
            }
        } catch (error) {
            if (current(ticket)) message = error.message;
        } finally {
            if (current(ticket)) {
                busy = false;
                render();
            }
        }
    }

    function renderBackup() {
        const tools = node('details', undefined, 'npc-backup');
        tools.open = backupOpen || Boolean(restore);
        tools.addEventListener('toggle', () => { if (tools.isConnected) backupOpen = tools.open; });
        const input = node('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.id = 'npc-backup-file';
        input.disabled = busy;
        input.addEventListener('change', () => void inspectBackup(input.files[0]));
        const label = node('label', 'Seleziona un backup PNG');
        label.htmlFor = input.id;
        tools.append(node('summary', 'Backup e ripristino PNG'), node('p', 'Il backup contiene materiale privato in chiaro. Custodiscilo in un luogo protetto.', 'muted'),
            action('Esporta backup PNG', exportBackup, busy), label, input);
        if (restore) {
            const { exportedAt, entries, revision } = restore;
            const records = searchNpcs(entries, '');
            const summary = node('section', undefined, 'npc-confirm');
            summary.setAttribute('aria-label', 'Riepilogo ripristino');
            summary.append(node('h2', 'Riepilogo ripristino'),
                node('p', records.length + ' PNG · ' + new Date(exportedAt).toLocaleString('it-IT')));
            if (records.length) summary.append(node('p', records.slice(0, 5).map(record => record.name).join(' · ') +
                (records.length > 5 ? ' · …' : ''), 'muted'));
            summary.append(node('p', 'Il ripristino sostituirà l’intero Registro PNG corrente.'),
                group(action('Conferma ripristino', () => void write('restore', revision, () => entries), busy),
                    action('Annulla ripristino', () => { restore = undefined; message = ''; render(); }, busy)));
            summary.append(manifestPanel(restore.manifest));
            tools.append(summary);
        } else if (manifest) tools.append(manifestPanel(manifest));
        return tools;
    }

    function renderList() {
        const listPanel = node('section', undefined, 'npc-list-panel');
        const search = node('input');
        search.type = 'search';
        search.id = 'npc-search';
        search.autocomplete = 'off';
        search.maxLength = NPC_FIELDS.name;
        search.value = query;
        const label = node('label', 'Cerca nel Registro PNG');
        label.htmlFor = search.id;
        const searchField = node('div', undefined, 'utility-field');
        searchField.append(label, search);
        const create = action('Nuovo PNG', () => selectEditor(), busy);
        create.className = 'npc-new utility-primary';
        const results = node('p', undefined, 'muted');
        results.setAttribute('role', 'status');
        const list = node('ul', undefined, 'npc-results');

        function updateList() {
            const records = searchNpcs(state.entries, query);
            results.textContent = records.length + (records.length === 1 ? ' risultato' : ' risultati');
            list.replaceChildren(...records.map(record => {
                const entry = node('li');
                const open = action(record.name, () => selectEditor(record), busy);
                if (editor?.id === record.id) open.setAttribute('aria-current', 'true');
                const details = [record.race, record.location, record.occupation].filter(Boolean).join(' · ');
                entry.append(open);
                if (details) entry.append(node('span', details, 'muted'));
                return entry;
            }));
            if (!records.length) {
                list.append(node('li', Object.keys(state.entries).length ?
                    'Nessun PNG corrisponde alla ricerca.' : 'Il Registro PNG è vuoto.', 'muted'));
            }
        }

        search.addEventListener('input', () => { query = search.value; updateList(); });
        listPanel.append(create, searchField, results, list);
        if (!editor) listPanel.append(renderBackup());
        updateList();
        return listPanel;
    }

    function selectEditor(record) {
        const open = () => startEditor(record);
        if (editor?.dirty) ask('Scartare le modifiche alla scheda prima di cambiare selezione?', 'Scarta e continua', open);
        else open();
    }

    function renderEditor() {
        const details = node('section', undefined, 'npc-editor-panel');
        const draft = editor;
        const form = node('form', undefined, 'utility-form');
        const fields = node('div', undefined, 'utility-grid');
        for (const key of Object.keys(NPC_FIELDS)) fields.append(field(key, draft.fields[key]));
        form.addEventListener('input', ({ target }) => {
            if (!Object.hasOwn(NPC_FIELDS, target.name)) return;
            draft.fields[target.name] = target.value;
            draft.dirty = true;
        });
        const save = node('button', 'Salva', 'utility-primary');
        save.type = 'submit';
        save.disabled = busy || draft.review || draft.latest === null;
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (save.disabled) return;
            void write('save', draft.revision, entries => saveNpc(entries, draft.fields, draft));
        });
        const actions = group(save, action('Annulla', () => {
            if (!draft.dirty) closeEditor();
            else ask('Scartare le modifiche alla scheda?', 'Scarta modifiche', closeEditor);
        }, busy));
        if (draft.id) actions.append(action('Elimina', () => {
            const record = recordById(state.entries, draft.id);
            if (!record) return;
            ask('Eliminare «' + record.name + '» dal Registro PNG?', 'Conferma eliminazione',
                () => void write('delete', draft.revision, entries => deleteNpc(entries, draft.id)));
        }, save.disabled));
        if (draft.review) actions.append(action('Rileggi il registro', rereadDraft, busy));
        form.append(fields, actions);
        for (const control of fields.querySelectorAll('input, select, textarea')) control.disabled = busy;
        details.append(node('h2', draft.id ? 'Scheda PNG' : 'Nuovo PNG'), form);
        if (draft.latest !== undefined) {
            const comparison = draft.latest ? Object.entries(labels).filter(([key]) => draft.latest[key])
                .map(([key, title]) => title + ' — ' + draft.latest[key]).join('\n') : 'Il PNG non è più presente.';
            details.append(node('p', 'Versione corrente nel registro', 'npc-compare-label'), node('p', comparison, 'npc-compare'));
        }
        return details;
    }

    function render() {
        body.replaceChildren();
        const blocked = online ? 'Accesso P0 al Registro PNG non disponibile.' : 'Connessione assente. Il Registro PNG richiede una connessione attiva.';
        if (phase === 'blocked') message = blocked + (interrupted ? ' ' + pendingNotice : '');
        else if (phase === 'loading') message = 'Caricamento del Registro PNG…';
        updateStatus();
        if (phase === 'error') body.append(action('Riprova la lettura', refresh));
        if (phase !== 'ready') return;
        if (editor) {
            const layout = node('div', undefined, 'npc-split');
            layout.append(renderList(), renderEditor());
            body.append(layout);
        } else body.append(renderList());
        if (confirmAction) {
            const confirmation = confirmAction;
            const panel = node('section', undefined, 'npc-confirm');
            panel.setAttribute('aria-label', 'Conferma operazione');
            panel.append(node('p', confirmation.question), group(action(confirmation.label, confirmation.run),
                action('Torna alla scheda', () => { confirmAction = undefined; render(); })));
            body.append(panel);
        }
    }

    return {
        connect,
        promptLeave,
        destroy() {
            window.removeEventListener('beforeunload', beforeLeave);
            clear();
            interrupted = false;
            initial = null;
            body.replaceChildren();
            status.textContent = '';
        },
    };
}