function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

export function makeAttendanceList(roster, confirmedIds, sessionState) {
    const confirmed = new Set(confirmedIds);
    const list = element('ul', undefined, 'presence-list');
    for (const [id, character] of roster) {
        const row = element('li', undefined, 'presence-item');
        const badge = confirmed.has(id) ? ['Presenza confermata', 'confirmed'] : sessionState === 'lobby'
            ? ['In attesa di adesione', 'waiting'] : ['Assente all’avvio della sessione', 'absent'];
        row.append(element('span', character.name), element('span', badge[0], `state-tag ${badge[1]}`));
        list.append(row);
    }
    return list;
}

function groupMessages(campaign) {
    const groups = new Map();
    for (const [pg, inbox] of Object.entries(campaign.inboxes ?? {})) {
        for (const [id, message] of Object.entries(inbox)) {
            if (!groups.has(id)) groups.set(id, { id, text: message.text, createdAt: message.createdAt, deliveries: [] });
            groups.get(id).deliveries.push({ name: campaign.players[pg].name, read: message.read });
        }
    }
    return [...groups.values()].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

function messageCard(group, read, expanded) {
    const card = element('article', undefined, 'message-card');
    const header = element('header', undefined, 'message-card-header');
    const broadcast = group.deliveries.length > 1;
    const complete = read === group.deliveries.length;
    header.append(element('strong', broadcast ? 'Broadcast' : group.deliveries[0].name, 'message-destination'),
        element('span', complete ? 'Confermata' : 'In attesa di presa visione', `state-tag ${complete ? 'confirmed' : 'waiting'}`));
    const date = new Date(group.createdAt);
    const stamp = element('time', date.toLocaleString('it-IT'), 'message-date');
    stamp.dateTime = date.toISOString();
    card.append(header, stamp, element('p', group.text, 'message-content'));
    if (broadcast) {
        const details = element('details', undefined, 'message-receipts');
        details.open = expanded.has(group.id);
        details.addEventListener('toggle', () => {
            if (!details.isConnected) return;
            if (details.open) expanded.add(group.id);
            else expanded.delete(group.id);
        });
        details.append(element('summary', `${read}/${group.deliveries.length} prese visione`));
        const list = element('ul', undefined, 'presence-list');
        const deliveries = [...group.deliveries].sort((a, b) => a.name.localeCompare(b.name, 'it'));
        for (const delivery of deliveries) {
            const row = element('li', undefined, 'presence-item');
            row.append(element('span', delivery.name), element('span', delivery.read ? 'Confermata' : 'In attesa',
                `state-tag ${delivery.read ? 'confirmed' : 'waiting'}`));
            list.append(row);
        }
        details.append(list);
        card.append(details);
    }
    return card;
}

export function makeMessageHistory(campaign, view) {
    const section = element('div', undefined, 'message-history');
    const filters = element('div', undefined, 'message-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filtra comunicazioni');
    const list = element('div', undefined, 'message-list');
    const groups = groupMessages(campaign);
    const buttons = new Map();
    function render() {
        for (const [mode, button] of buttons) button.setAttribute('aria-pressed', String(view.filter === mode));
        const visible = [];
        for (const group of groups) {
            const read = group.deliveries.filter(delivery => delivery.read).length;
            const state = read === group.deliveries.length ? 'read' : 'waiting';
            if (view.filter === 'all' || view.filter === state) visible.push(messageCard(group, read, view.expanded));
        }
        list.replaceChildren(...(visible.length ? visible : [element('p', 'Nessuna comunicazione in questa vista.', 'muted')]));
    }
    for (const [mode, label] of [['all', 'Tutte'], ['waiting', 'In attesa di presa visione'], ['read', 'Confermate']]) {
        const button = element('button', label, 'small message-filter');
        button.type = 'button';
        button.addEventListener('click', () => { view.filter = mode; render(); });
        filters.append(button);
        buttons.set(mode, button);
    }
    section.append(filters, list);
    render();
    return section;
}
