import { formatLightMinute } from './narrative-light.mjs';

const phaseIcons = Object.freeze({
    Mattino: 'M3 19h18M5 15h14M8 15a4 4 0 0 1 8 0M12 4v3M5 8l2 2m10 0 2-2',
    Pomeriggio: 'M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    Sera: 'M3 19h18M5 14h14M8 14a4 4 0 0 1 8 0M12 3v5m-2-2 2 2 2-2',
    Notte: 'M20.5 15.1A8.8 8.8 0 0 1 9 3.5 8.9 8.9 0 1 0 20.5 15.1Z',
});

export function clockCard({ headingTag = 'h3', titleId }) {
    const root = document.createElement('section');
    root.className = 'narrative-clock-card';
    root.setAttribute('aria-labelledby', titleId);
    const heading = document.createElement(headingTag);
    heading.id = titleId;
    heading.textContent = 'Ora della campagna';
    const namespace = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(namespace, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(namespace, 'path');
    icon.append(path);
    const output = document.createElement('output');
    output.className = 'narrative-clock-hour';
    output.setAttribute('aria-live', 'off');
    const phase = document.createElement('p');
    phase.dataset.narrativeLight = '';
    const daylight = document.createElement('p');
    daylight.className = 'narrative-clock-daylight';
    const status = document.createElement('p');
    status.className = 'narrative-clock-daylight';
    root.append(heading, icon, output, phase, daylight, status);
    function text(node, value) {
        if (node.textContent !== value) node.textContent = value;
    }
    function render(hour, light, notice = '') {
        text(output, hour || '—');
        text(phase, light?.phase ?? '');
        const phaseIcon = phaseIcons[light?.phase] ?? '';
        if (path.getAttribute('d') !== phaseIcon) path.setAttribute('d', phaseIcon);
        icon.style.display = phaseIcon ? '' : 'none';
        text(daylight, !light ? '' : light.sunrise === null && light.sunset === null
            ? 'Il Sole non sorge'
            : `Alba ${formatLightMinute(light.sunrise)} · Tramonto ${formatLightMinute(light.sunset)}`);
        text(status, hour ? notice : 'Ora narrativa non disponibile.');
    }
    return { root, output, render };
}