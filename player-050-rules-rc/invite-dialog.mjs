export function captureDialogEscape(dialog, dismiss = () => {}) {
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    dialog.ownerDocument.addEventListener('keydown', event => {
        if (!dialog.open || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss();
    }, true);
}

export function createInviteDialog(dialog, join, onSuccess, schedule) {
    const button = dialog.querySelector('button');
    const notice = dialog.querySelector('[role="status"]');
    let invitation = null;
    let confirmed = null;

    function close() {
        invitation = null;
        notice.textContent = '';
        if (dialog.open) dialog.close();
    }

    function show(lobby, scope) {
        if (!lobby) {
            close();
            return;
        }
        if (invitation?.id === lobby.id && invitation.scope === scope) {
            invitation.joined = lobby.joined;
            if (lobby.joined && !invitation.pending) {
                confirmed = { id: lobby.id, scope };
                close();
            }
            return;
        }
        if (lobby.joined || (confirmed?.id === lobby.id && confirmed.scope === scope)) {
            if (lobby.joined) confirmed = { id: lobby.id, scope };
            close();
            return;
        }
        close();
        invitation = { id: lobby.id, scope, joined: false, pending: false };
        button.disabled = false;
        schedule();
    }

    function open() {
        if (invitation && !invitation.joined && !dialog.open) dialog.showModal();
    }

    captureDialogEscape(dialog);
    button.addEventListener('click', async () => {
        const selected = invitation;
        if (!selected || selected.pending) return;
        selected.pending = true;
        button.disabled = true;
        notice.textContent = 'Conferma in corso…';
        try {
            await join(selected.id);
        } catch {
            if (invitation !== selected) return;
            if (selected.joined) {
                confirmed = { id: selected.id, scope: selected.scope };
                close();
            } else {
                selected.pending = false;
                button.disabled = false;
                button.focus();
                notice.textContent = 'Partecipazione non confermata. Riprova.';
            }
            return;
        }
        if (invitation !== selected) return;
        confirmed = { id: selected.id, scope: selected.scope };
        close();
        onSuccess();
    });

    return { show, close, open };
}
