import { openPreviewArchive } from '../../alpha-020-b06d2-rc/js/preview-store.js';
import { transition } from '../../alpha-020-b06d2-rc/js/transaction.js';
import { validateArchive, verifyBackup, restoreTransition } from '../../alpha-020-b06d2-rc/js/backup.js';
import { resolveEnvironment } from './environment.js';

export function previewStore(onState, onConnection, onError) {
    if (!navigator.locks || resolveEnvironment(location) !== 'preview') throw Error('Anteprima richiede localhost e Web Locks');
    const archive = openPreviewArchive();
    async function read() {
        try {
            onState(await archive.read());
            onConnection(true);
        } catch {
            onConnection(false);
            onError('Archivio dimostrativo non leggibile. Nessuna scrittura eseguita.');
        }
    }
    archive.subscribe(read);
    void read();
    return {
        now: () => Date.now(),
        snapshot: () => archive.read(),
        restore: async (expected, backup) => {
            const checked = await verifyBackup(backup, 'preview');
            const before = validateArchive(expected);
            return archive.update(state => restoreTransition(state, before, checked.archive, checked.backupVersion));
        },
        submit: (expected, commands) => archive.update(state => transition(state.revision === 0 ? null : state, expected, commands)),
    };
}
