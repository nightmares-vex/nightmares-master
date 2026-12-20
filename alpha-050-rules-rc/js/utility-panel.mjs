import { generateNames } from './name-generator.mjs';
import { dragonBreeds, dragonAges, dragonAlignments } from './dragon-data.mjs';
import { dragonFields, generateDragon, regenerateDragonField, dragonNotes } from './dragon-generator.mjs';
import { calculateTrauma, damageSources } from './trauma-calculator.mjs';

const raceOptions = [
    ['human', 'Umano'], ['elf', 'Elfo'], ['halfElf', 'Mezzelfo'], ['dwarf', 'Nano'],
    ['gnome', 'Gnomo'], ['halfling', 'Halfling'], ['halfOrc', 'Mezzorco'],
];

const sourceOptions = [
    ['melee', 'Mischia / attacco naturale'], ['ranged', 'Attacco a distanza / da lancio'],
    ['spellSave', 'Incantesimo con TS ordinario'], ['spellNoSave', 'Incantesimo senza TS ordinario'],
    ['effect', 'Trappola, caduta, ambiente'],
];

const numericFields = {
    maxHp: ['PF massimi del bersaglio', 'Inserisci un numero intero di PF massimi maggiore di zero.', 'numeric'],
    damage: ['Danno effettivo subito', 'Inserisci un danno intero pari a zero o superiore.', 'numeric'],
    strength: ['Modificatore di Forza', 'Inserisci il modificatore di Forza, anche se negativo.'],
    dexterity: ['Modificatore di Destrezza', 'Inserisci il modificatore di Destrezza, anche se negativo.'],
    spellDc: ['CD dell’incantesimo', 'Inserisci la CD ordinaria dell’incantesimo.'],
    spellLevel: ['Livello dell’incantesimo', 'Inserisci un livello intero pari a zero o superiore.', 'numeric'],
    castingModifier: ['Modificatore della caratteristica di lancio', 'Inserisci il modificatore di lancio, anche se negativo.'],
    effectDc: ['CD dell’effetto o stabilita dal Master', 'Inserisci la CD dell’effetto o la CD stabilita dal Master.'],
};

const reasonLabels = {
    critical: 'Critico confermato con danno letale',
    threshold: 'Soglia di Trauma raggiunta',
    explicit: 'Effetto con rischio esplicito di Ferita',
};

function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
}

function button(text, type = 'button') {
    const element = node('button', text);
    element.type = type;
    return element;
}

function field(label, control) {
    const wrapper = node('div', undefined, 'utility-field');
    const caption = node('label', label);
    caption.htmlFor = control.id;
    wrapper.append(caption, control);
    return wrapper;
}

function select(key, label, options) {
    const control = node('select');
    control.name = key;
    control.id = 'utility-' + key;
    for (const [value, text] of options) {
        const option = node('option', text);
        option.value = value;
        control.append(option);
    }
    return { control, wrapper: field(label, control) };
}

function status() {
    const element = node('p', undefined, 'utility-status');
    element.setAttribute('role', 'status');
    return element;
}

function mountNames(root, { canRegister, register }) {
    const form = node('form', undefined, 'utility-form');
    const race = select('race', 'Razza', raceOptions);
    const sex = select('sex', 'Sesso', [['random', 'Casuale'], ['male', 'Maschile'], ['female', 'Femminile']]);
    const age = select('age', 'Fascia d’età', [
        ['random', 'Casuale'], ['child', 'Bambino'], ['young', 'Giovane'], ['adult', 'Adulto'], ['elder', 'Anziano'],
    ]);
    const surname = select('surname', 'Cognome', [['included', 'Incluso'], ['excluded', 'Escluso']]);
    const fields = node('div', undefined, 'utility-grid');
    fields.append(race.wrapper, sex.wrapper, age.wrapper, surname.wrapper);
    const generate = button('Genera nomi', 'submit');
    generate.className = 'utility-primary';
    const actions = node('div', undefined, 'utility-actions');
    const reset = button('Azzera generatore');
    actions.append(generate, reset);
    const results = node('ul', undefined, 'utility-names');
    results.setAttribute('aria-label', 'Nomi proposti');
    results.hidden = true;
    const feedback = status();
    const registryNotice = node('p', 'Registra PNG richiede una connessione attiva e l’accesso P0.', 'utility-status');
    registryNotice.hidden = true;
    function refreshRegistration() {
        const enabled = canRegister();
        registryNotice.hidden = results.hidden || enabled;
        for (const control of results.querySelectorAll('[data-npc-register]')) control.disabled = !enabled;
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        const proposals = generateNames({
            race: race.control.value, sex: sex.control.value, age: age.control.value,
            includeSurname: surname.control.value === 'included',
        });
        results.replaceChildren(...proposals.map(proposal => {
            const { displayName } = proposal;
            const row = node('li');
            const copy = button('Copia');
            copy.setAttribute('aria-label', 'Copia ' + displayName);
            copy.addEventListener('click', async () => {
                let message;
                try {
                    await navigator.clipboard.writeText(displayName);
                    message = 'Copiato: ' + displayName;
                } catch {
                    message = 'Copia non disponibile. Seleziona il nome per copiarlo.';
                }
                if (copy.isConnected) feedback.textContent = message;
            });
            const save = button('Registra PNG');
            save.dataset.npcRegister = '';
            save.setAttribute('aria-label', 'Registra PNG ' + displayName);
            save.addEventListener('click', () => {
                if (canRegister()) register(proposal);
                else refreshRegistration();
            });
            const actions = node('div', undefined, 'utility-name-actions');
            actions.append(copy, save);
            row.append(node('span', displayName), actions);
            return row;
        }));
        results.hidden = false;
        refreshRegistration();
        generate.textContent = 'Rigenera nomi';
        feedback.textContent = 'Cinque proposte disponibili.';
    });
    reset.addEventListener('click', () => {
        form.reset();
        results.replaceChildren();
        results.hidden = true;
        refreshRegistration();
        generate.textContent = 'Genera nomi';
        feedback.textContent = '';
        race.control.focus();
    });
    form.append(fields, actions);
    root.append(form, results, registryNotice, feedback);
    return refreshRegistration;
}

function mountDragons(root, { canRegister, register }) {
    const form = node('form', undefined, 'utility-form');
    const breedOptions = Object.entries(dragonBreeds).map(([id, value]) => [id, value.label]);
    const ageOptions = Object.entries(dragonAges);
    const breed = select('dragon-filter-breed', 'Stirpe iniziale', [['', 'Casuale'], ...breedOptions]);
    const age = select('dragon-filter-age', 'Età iniziale', [['', 'Casuale'], ...ageOptions]);
    const filters = node('div', undefined, 'utility-grid');
    filters.append(breed.wrapper, age.wrapper);
    const generate = button('Genera drago', 'submit');
    generate.className = 'utility-primary';
    const result = node('section');
    result.setAttribute('aria-label', 'Drago generato');
    result.hidden = true;
    const fields = node('div', undefined, 'utility-grid');
    const controls = {};
    let draft;
    const options = { breed: breedOptions, age: ageOptions, alignment: dragonAlignments.map(value => [value, value]) };
    const registerButton = button('Registra PNG');
    registerButton.dataset.npcRegister = '';
    const feedback = status();
    const count = status();
    count.id = 'dragon-notes-count';
    const registryNotice = node('p', 'Registra PNG richiede una connessione attiva e l’accesso P0.', 'utility-status');
    registryNotice.hidden = true;

    function refreshRegistration() {
        if (!draft) return;
        const length = dragonNotes(draft).length;
        const valid = draft.name.trim().length > 0 && draft.name.length <= 120 &&
            Object.keys(dragonFields).every(key => draft[key].trim()) && length <= 700;
        count.textContent = 'Nome: ' + draft.name.length + '/120 · Annotazioni PNG: ' + length + '/700 caratteri' +
            (length > 700 || draft.name.length > 120 ? ' — riduci il testo.' : '');
        count.classList.toggle('utility-error', length > 700 || draft.name.length > 120);
        registryNotice.hidden = canRegister();
        registerButton.disabled = !valid || !canRegister();
    }

    function show() {
        for (const key of Object.keys(dragonFields)) controls[key].value = draft[key];
        result.hidden = false;
        generate.textContent = 'Rigenera drago';
        refreshRegistration();
    }

    for (const [key, label] of Object.entries(dragonFields)) {
        const selector = options[key] ? select('dragon-' + key, label, options[key]) : null;
        const control = selector?.control ?? node(key === 'name' ? 'input' : 'textarea');
        if (!selector) {
            control.id = 'utility-dragon-' + key;
            control.name = 'dragon-' + key;
            control.autocomplete = 'off';
            if (key !== 'name') control.rows = 3;
        }
        const wrapper = selector?.wrapper ?? field(label, control);
        controls[key] = control;
        control.addEventListener('input', () => {
            if (!draft) return;
            draft[key] = control.value;
            refreshRegistration();
        });
        const reroll = button('Rigenera ' + label.toLocaleLowerCase('it'));
        reroll.addEventListener('click', () => {
            if (!draft) return;
            draft = regenerateDragonField(draft, key);
            // Change only the selected control, including any manual edits in the other fields.
            control.value = draft[key];
            feedback.textContent = label + ' rigenerato.';
            refreshRegistration();
        });
        wrapper.append(reroll);
        fields.append(wrapper);
    }
    form.addEventListener('submit', event => {
        event.preventDefault();
        draft = generateDragon({ breed: breed.control.value, age: age.control.value });
        feedback.textContent = 'Drago generato. Puoi modificare ciascun campo.';
        show();
    });
    registerButton.addEventListener('click', () => {
        refreshRegistration();
        if (!registerButton.disabled && canRegister()) register({ kind: 'dragon', dragon: { ...draft } });
    });
    form.append(filters, generate);
    result.append(fields, count, registryNotice, registerButton, feedback);
    root.append(form, result);
    return refreshRegistration;
}

function numericField(key) {
    const [label, errorMessage, inputMode = 'decimal'] = numericFields[key];
    const control = node('input');
    control.id = 'utility-' + key;
    control.name = key;
    control.type = 'number';
    control.step = 'any';
    control.inputMode = inputMode;
    const message = node('small', errorMessage, 'utility-error');
    message.id = control.id + '-error';
    message.hidden = true;
    control.setAttribute('aria-describedby', message.id);
    const wrapper = field(label, control);
    wrapper.append(message);
    return { control, wrapper, message };
}

function checkbox(label) {
    const control = node('input');
    control.type = 'checkbox';
    const wrapper = node('label', undefined, 'utility-check');
    wrapper.append(control, node('span', label));
    return { control, wrapper };
}

function mountTrauma(root) {
    const form = node('form', undefined, 'utility-form');
    form.noValidate = true;
    const numbers = Object.fromEntries(Object.keys(numericFields).map(key => [key, numericField(key)]));
    const vitals = node('div', undefined, 'utility-grid');
    vitals.append(numbers.maxHp.wrapper, numbers.damage.wrapper);
    const damageHint = node('p', 'Usa il danno di una sola fonte, dopo riduzioni, resistenze e protezioni.', 'utility-hint muted');
    damageHint.id = 'utility-damage-hint';
    numbers.damage.control.setAttribute('aria-describedby', damageHint.id + ' ' + numbers.damage.message.id);
    const source = select('source', 'Fonte del danno', sourceOptions);
    const modifiers = node('div', undefined, 'utility-grid utility-modifiers');
    modifiers.append(...Object.keys(numbers).slice(2).map(key => numbers[key].wrapper));
    const flags = {
        critical: checkbox('Critico confermato'),
        immuneToCritical: checkbox('Bersaglio immune ai critici'),
        nonlethal: checkbox('Danno non letale'),
        explicitRisk: checkbox('Effetto che impone esplicitamente il rischio di Ferita'),
    };
    const conditions = node('div', undefined, 'utility-conditions');
    conditions.append(...Object.values(flags).map(flag => flag.wrapper));

    const output = node('section', undefined, 'utility-trauma-result');
    output.setAttribute('aria-label', 'Esito del Trauma');
    output.setAttribute('aria-live', 'polite');
    const metrics = node('dl', undefined, 'utility-metrics');
    const figures = Object.fromEntries([
        ['threshold', 'Soglia di Trauma'], ['effectiveDamage', 'Danno effettivo'],
        ['baseDc', 'CD base'], ['bonus', 'Modificatore CD'], ['finalDc', 'CD Tempra finale'],
    ].map(([key, label]) => {
        const item = node('div');
        const value = node('dd');
        item.append(node('dt', label), value);
        metrics.append(item);
        return [key, value];
    }));
    const verdict = node('p', undefined, 'utility-verdict');
    const explanation = node('p', undefined, 'utility-explanation');
    const sourceError = node('p', 'Verifica la fonte e i valori della CD.', 'utility-error');
    const followup = node('p', 'Un solo TS. Successo: nessuna Ferita. Fallimento: una casella Ferita nella zona determinata dal Master. Nessun danno aggiuntivo ai PF.', 'utility-followup');
    output.append(metrics, verdict, explanation, sourceError, followup);
    const reset = button('Azzera calcolatore');
    reset.className = 'utility-reset';

    const touched = new Set();
    function refresh() {
        const activeModifiers = damageSources[source.control.value] ?? [];
        const values = {};
        for (const [key, { control, wrapper }] of Object.entries(numbers)) {
            const visible = key === 'maxHp' || key === 'damage' || activeModifiers.includes(key);
            wrapper.hidden = !visible;
            if (visible && (control.value !== '' || control.validity.badInput)) values[key] = control.valueAsNumber;
        }
        const result = calculateTrauma({
            ...values, source: source.control.value,
            ...Object.fromEntries(Object.entries(flags).map(([key, flag]) => [key, flag.control.checked])),
        });
        for (const [key, { control, message }] of Object.entries(numbers)) {
            const invalid = Boolean(result.errors[key]) &&
                (touched.has(control) || (result.requiresSave && activeModifiers.includes(key)));
            if (invalid) control.setAttribute('aria-invalid', 'true');
            else control.removeAttribute('aria-invalid');
            message.hidden = !invalid;
        }
        for (const [key, figure] of Object.entries(figures)) {
            const value = result[key];
            figure.textContent = value === null || (key === 'bonus' && !value) ? '—' :
                (key === 'bonus' ? '+' : '') + String(value).replace('.', ',');
        }
        const { requiresSave, reasons, effectiveDamage, threshold } = result;
        verdict.textContent = requiresSave === null ? 'Inserisci PF massimi e danno effettivo.' :
            requiresSave ? 'Tiro salvezza su Tempra richiesto' : 'Nessun tiro salvezza su Tempra';
        verdict.dataset.required = String(requiresSave === true);
        explanation.textContent = requiresSave === null ? '' :
            requiresSave ? reasons.map(reason => reasonLabels[reason]).join(' · ') :
                flags.nonlethal.control.checked ? 'Danno non letale senza effetto esplicito.' :
                    flags.immuneToCritical.control.checked && flags.critical.control.checked ?
                        'Critico escluso per immunità. Soglia non raggiunta.' :
                        effectiveDamage === 0 ? 'Nessun danno effettivo e nessun effetto esplicito.' :
                            effectiveDamage < threshold ? 'Soglia non raggiunta e nessun altro criterio valido.' : '';
        sourceError.hidden = !result.errors.source;
        followup.hidden = requiresSave !== true;
    }

    form.addEventListener('input', event => {
        touched.add(event.target);
        refresh();
    });
    form.addEventListener('submit', event => event.preventDefault());
    reset.addEventListener('click', () => {
        form.reset();
        touched.clear();
        refresh();
        numbers.maxHp.control.focus();
    });
    form.append(vitals, damageHint, source.wrapper, modifiers, conditions, output, reset);
    root.append(form);
    refresh();
}

export function mountUtilityTool(root, tool, title, integration) {
    root.classList.add('panel', 'utility-tool');
    root.append(node('h1', title));
    if (tool === 'names') return mountNames(root, integration);
    if (tool === 'dragons') return mountDragons(root, integration);
    mountTrauma(root);
}