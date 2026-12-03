import { captureDialogEscape } from './invite-dialog.mjs';

export function createMailDialog(dialog, priorityDialog, renderCard, beforeOpen = () => {}) {
    const title = dialog.querySelector('h2');
    const introduction = dialog.querySelector('[data-mail-intro]');
    const choices = dialog.querySelector('[data-mail-choices]');
    const content = dialog.querySelector('[data-mail-content]');
    const closeButton = dialog.querySelector('[data-mail-close]');
    const openButton = choices.querySelector('[data-mail-open]');
    const seen = new Set();
    let messages = null;
    let queue = [];
    let reading = false;
    let rendered = null;

    function hide() {
        if (dialog.open) dialog.close();
    }

    function clearCard() {
        reading = false;
        rendered = null;
        content.replaceChildren();
    }

    function update() {
        while (queue.length) {
            const message = messages.get(queue[0]);
            if (message && (reading || !message.read)) break;
            queue.shift();
            clearCard();
        }
        if (!queue.length || priorityDialog.open) {
            hide();
            return;
        }

        title.textContent = reading ? 'Comunicazione riservata' : 'Nuova comunicazione';
        introduction.hidden = choices.hidden = reading;
        content.hidden = closeButton.hidden = !reading;
        if (reading) {
            dialog.removeAttribute('aria-describedby');
            const id = queue[0];
            const message = messages.get(id);
            if (rendered?.id !== id || rendered.read !== message.read || rendered.text !== message.text) {
                const feedback = dialog.ownerDocument.createElement('p');
                feedback.setAttribute('role', 'status');
                content.replaceChildren(renderCard(id, message, feedback), feedback);
                rendered = { id, read: message.read, text: message.text };
            }
        } else {
            dialog.setAttribute('aria-describedby', introduction.id);
        }
        if (!dialog.open) { beforeOpen(); dialog.showModal(); }
    }

    function dismiss() {
        queue.shift();
        clearCard();
        hide();
        queueMicrotask(update);
    }

    function setMessages(entries) {
        if (!entries) {
            messages = null;
            seen.clear();
            queue = [];
            clearCard();
            hide();
            return;
        }
        const initialized = messages !== null;
        messages = new Map(entries);
        for (const [id, message] of [...entries].reverse()) {
            if (initialized && !seen.has(id) && !message.read) queue.push(id);
            seen.add(id);
        }
        update();
    }

    openButton.addEventListener('click', () => {
        reading = true;
        update();
        closeButton.focus();
    });
    choices.querySelector('[data-mail-later]').addEventListener('click', dismiss);
    closeButton.addEventListener('click', dismiss);
    captureDialogEscape(dialog, dismiss);
    priorityDialog.addEventListener('close', update);

    return { setMessages, hide };
}
