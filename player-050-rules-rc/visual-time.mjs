import { clockCard } from './clock-card.mjs';

const SCENES = Object.freeze({
    Mattino: new URL('./assets/sacra/mattino-v1.webp', import.meta.url).href,
    Pomeriggio: new URL('./assets/sacra/pomeriggio-v1.webp', import.meta.url).href,
    Sera: new URL('./assets/sacra/sera-v1.webp', import.meta.url).href,
    Notte: new URL('./assets/sacra/notte-v1.webp', import.meta.url).href,
});

function element(tag, text = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
}

function bindScene(app) {
    const scene = element('div');
    scene.className = 'sacra-scene';
    scene.setAttribute('aria-hidden', 'true');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let cover, requested, displayed, visible, animation;
    let generation = 0;

    function attach() {
        const next = app.querySelector('.sheet-cover');
        if (next === cover) return;
        cover = next;
        if (cover) {
            cover.querySelector('[data-cover-name]')?.parentElement.classList.add('sheet-cover-copy');
            cover.prepend(scene);
        } else scene.remove();
    }

    function settle() {
        animation?.cancel();
        animation = undefined;
        scene.replaceChildren(...(visible ? [visible] : []));
    }

    attach();
    new MutationObserver(attach).observe(app, { childList: true });
    motion.addEventListener('change', () => { if (motion.matches) settle(); });

    return async phase => {
        if (phase === requested) return;
        requested = phase;
        const ticket = ++generation;
        if (!Object.hasOwn(SCENES, phase)) {
            visible = displayed = undefined;
            settle();
            delete scene.dataset.phase;
            return;
        }
        if (phase === displayed) return;

        const image = new Image();
        image.alt = '';
        image.dataset.phase = phase;
        image.decoding = 'async';
        image.src = SCENES[phase];
        try {
            await image.decode();
        } catch {
            if (ticket === generation) {
                visible = displayed = undefined;
                settle();
                delete scene.dataset.phase;
            }
            return;
        }
        if (ticket !== generation) return;

        settle();
        const previous = visible;
        visible = image;
        displayed = phase;
        scene.dataset.phase = phase;
        if (!previous || !scene.isConnected || motion.matches || !image.animate) {
            settle();
            return;
        }
        scene.append(image);
        const running = image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: 'ease-in-out' });
        animation = running;
        running.onfinish = () => { if (animation === running) settle(); };
    };
}

export async function mountVisualTime(app, calendar) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = new URL('./visual-time.css', import.meta.url).href;
    await new Promise((resolve, reject) => {
        style.onload = resolve;
        style.onerror = reject;
        document.head.append(style);
    });
    const card = clockCard({ titleId: 'campaign-time-title' });
    card.root.classList.add('campaign-time-card');
    card.output.dataset.campaignTime = '';
    calendar.parentElement.classList.add('campaign-overview--visual');
    calendar.after(card.root);
    const showScene = bindScene(app);

    return ({ hour, light, expired }) => {
        card.render(hour, light, expired ? 'In attesa di ripresa.' : '');
        void showScene(light?.phase);
    };
}
