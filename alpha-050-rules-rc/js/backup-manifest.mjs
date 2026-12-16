// Metadata only. Call after the native export or verification of a single backup.
const scopes = {
    campaign: 'Archivio di campagna',
    calendar: 'Calendario della Ferita',
    npc: 'Registro PNG',
    pressure: 'Pressione Locale e Cerchi',
    market: 'Prezzi di campagna',
};

export function backupManifest(scope, envelope) {
    return {
        manifestVersion: 1,
        scope,
        format: envelope.format ?? envelope.kind,
        version: envelope.backupVersion ?? envelope.version,
        environment: envelope.environment ?? envelope.realm,
        exportedAt: envelope.exportedAt ?? null,
        sha256: envelope.sha256,
    };
}

export function manifestPanel(manifest) {
    const details = document.createElement('details');
    details.dataset.backupManifest = manifest.scope;
    const heading = document.createElement('summary');
    heading.textContent = 'Manifest · ' + scopes[manifest.scope];
    const fields = document.createElement('dl');
    for (const [label, value] of [
        ['Ambito', scopes[manifest.scope]], ['Formato', manifest.format], ['Versione', manifest.version],
        ['Ambiente', manifest.environment], ['Esportato', manifest.exportedAt ?? 'Data assente nel formato nativo'],
        ['SHA-256 del contenuto nativo', manifest.sha256],
    ]) {
        const name = document.createElement('dt'), data = document.createElement('dd');
        name.textContent = label;
        data.textContent = value;
        data.style.overflowWrap = 'anywhere';
        fields.append(name, data);
    }
    const download = document.createElement('button');
    download.type = 'button';
    download.textContent = 'Scarica manifest';
    download.onclick = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], {type: 'application/json'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'nightmares-manifest-' + manifest.scope + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    details.append(heading, fields, download);
    return details;
}
