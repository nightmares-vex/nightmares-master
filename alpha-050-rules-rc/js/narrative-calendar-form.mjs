import { PERIODS, MAX_YEAR, START_DATE, parts, toDate, formatDate } from '../../player-050-rules-rc/calendar.mjs';
import { DAY } from '../../player-050-rules-rc/campaign-time.mjs';

export function narrativeDateForm(read, formatTime, submit, report) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Imposta data e ora';
    const form = document.createElement('form');
    const year = number(0, MAX_YEAR);
    const day = number(1, 115);
    const period = document.createElement('select');
    PERIODS.forEach(([name], index) => period.append(new Option(name, index)));
    const time = document.createElement('input');
    Object.assign(time, { type: 'time', step: 1, required: true });
    const preview = document.createElement('output');
    const propose = document.createElement('button');
    propose.type = 'submit';
    propose.textContent = 'Anteprima data e ora';
    const confirmChange = document.createElement('button');
    confirmChange.type = 'button';
    confirmChange.textContent = 'Conferma data e ora';
    confirmChange.hidden = true;
    form.append(field('Anno d.C. narrativo', year), field('Periodo narrativo', period),
        field('Giorno narrativo', day), field('Ora narrativa', time), propose, ' ', preview, ' ', confirmChange);
    details.append(summary, form);
    let proposed;

    function clear() {
        proposed = undefined;
        preview.textContent = '';
        confirmChange.hidden = true;
    }

    function limits() {
        day.max = PERIODS[Number(period.value)][1];
    }

    details.ontoggle = () => {
        if (!details.open) return;
        const current = read();
        const date = current.snapshot?.day ?? current.calendar?.clock?.date ?? START_DATE;
        const value = parts(date);
        Object.assign(year, { value: value.year });
        period.value = value.period;
        day.value = value.day;
        time.value = formatTime(Math.floor((current.position ?? 0) % DAY / 1000));
        limits();
        clear();
    };

    form.oninput = () => { limits(); clear(); };
    form.onsubmit = event => {
        event.preventDefault();
        clear();
        try {
            const current = read();
            if (!current.calendar) return;
            const date = toDate(year.valueAsNumber, Number(period.value), day.valueAsNumber);
            if (date < START_DATE) throw Error('CLOCK_DATE_RANGE');
            const [h, m, s = 0] = time.value.split(':').map(Number);
            const position = date * DAY + (h * 3600 + m * 60 + s) * 1000;
            proposed = { position, expected: current.snapshot?.revision ?? 0, calendarRevision: current.calendar.revision };
            preview.textContent = 'Anteprima · ' + formatDate(date) + ' · ' + formatTime(Math.floor(position % DAY / 1000)) +
                (current.position !== undefined && position < current.position ? ' · Correzione retroattiva' : '');
            confirmChange.hidden = false;
        } catch {
            report('Data o ora narrativa fuori intervallo.');
        }
    };
    confirmChange.onclick = () => {
        if (!proposed || confirmChange.disabled) return;
        const value = proposed;
        clear();
        details.open = false;
        submit(value);
    };
    return {
        details,
        enabled(value) {
            for (const control of [year, day, period, time, propose, confirmChange]) control.disabled = !value;
        },
    };
}

function number(min, max) {
    return Object.assign(document.createElement('input'), { type: 'number', required: true, min, max });
}

function field(label, control) {
    const wrapper = document.createElement('label');
    wrapper.className = 'work-field';
    wrapper.append(label, control);
    return wrapper;
}
