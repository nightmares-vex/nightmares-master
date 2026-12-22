import { PERIODS, WEEK, YEAR_DAYS, formatDate, parts } from '../../player-050-rules-rc/calendar.mjs';

const COLORS = ['#92a99b', '#cbb47b', '#ac8064', '#788ca5', '#e1d6b7'];
const SVG = 'http://www.w3.org/2000/svg';

const SEASONS = { Soglia: 'Primavera', Luce: 'Estate', Cenere: 'Autunno', Veglia: 'Inverno' };

export function seasonalPeriodLabel(period) {
    return SEASONS[period] ? `${period} · ${SEASONS[period]}` : period;
}

function svgNode(tag, attributes = {}, text = '') {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text) node.textContent = text;
    return node;
}

function textNode(tag, text, className = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
}

export function calendarWheel(date) {
    const panel = document.createElement('section');
    panel.className = 'panel work-panel calendar-structure';
    const heading = textNode('h2', 'Struttura dell’anno');
    const chart = svgNode('svg', { viewBox: '0 0 320 320', role: 'img', 'aria-labelledby': 'calendar-wheel-title' });
    const display = date === undefined ? null : parts(date);
    chart.append(svgNode('title', { id: 'calendar-wheel-title' },
        display ? 'Calendario della Ferita · ' + formatDate(date) : 'Calendario della Ferita · Anno da impostare'));

    let start = 0;
    for (const [[period, duration], color] of PERIODS.map((period, index) => [period, COLORS[index]])) {
        const arc = svgNode('circle', {
            cx: 160, cy: 160, r: 112, pathLength: YEAR_DAYS, fill: 'none', stroke: color,
            'stroke-width': 29, 'stroke-dasharray': `${duration} ${YEAR_DAYS - duration}`,
            'stroke-dashoffset': -start, transform: 'rotate(-90 160 160)', 'data-period': period,
        });
        chart.append(arc);
        start += duration;
    }
    if (display) {
        const angle = ((date % YEAR_DAYS) + 0.5) * 360 / YEAR_DAYS;
        chart.append(svgNode('path', {
            d: 'M 152 18 L 168 18 L 160 36 Z', transform: `rotate(${angle} 160 160)`,
            class: 'calendar-wheel-marker', 'data-calendar-marker': '',
        }));
    }
    chart.append(
        svgNode('text', { x: 160, y: 145, 'text-anchor': 'middle', class: display ? 'calendar-wheel-year' : 'calendar-wheel-caption' },
            display ? String(display.year) : 'Anno da impostare'),
        svgNode('text', { x: 160, y: 172, 'text-anchor': 'middle', class: 'calendar-wheel-caption' }, 'd.C.'),
        svgNode('text', { x: 160, y: 198, 'text-anchor': 'middle', class: 'calendar-wheel-caption' }, `${YEAR_DAYS} giorni`),
    );

    const legend = document.createElement('ul');
    legend.className = 'calendar-wheel-legend';
    PERIODS.forEach(([period, days], index) => {
        const row = document.createElement('li');
        const swatch = textNode('span', '', 'calendar-wheel-swatch');
        swatch.style.backgroundColor = COLORS[index];
        swatch.setAttribute('aria-hidden', 'true');
        row.append(swatch, textNode('span', seasonalPeriodLabel(period)), textNode('span', `${days} giorni`, 'muted'));
        legend.append(row);
    });
    const outsideDays = PERIODS.at(-1)[1];
    const weeks = (YEAR_DAYS - outsideDays) / WEEK.length;
    panel.append(heading, chart, legend,
        textNode('p', WEEK.join(' · '), 'calendar-wheel-week'),
        textNode('p', `${weeks} settimane ordinarie · ${outsideDays} giorni senza attribuzione settimanale`, 'muted'),
        textNode('p', 'Il Cataclisma segna l’Anno Zero d.C.', 'muted'));
    return panel;
}
