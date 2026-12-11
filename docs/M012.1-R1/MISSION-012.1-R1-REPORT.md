
# MISSION M012.1-R1 · Design System & Architecture Reconciliation

**Esito COMPLETE · Quality Gate R1 PASS tecnico.**

**M012.1-R1 — AWAITING SUPERVISOR REVIEW & PRODUCT OWNER ACCEPTANCE**

La remediation riconcilia la direzione artistica, la densità della plancia, i percorsi Player, i calendari, i rituali e il registro requisiti. L’accettazione estetica rimane al PO. La Roadmap ufficiale completa è indisponibile e resta un residuo per il controllo delle collisioni globali dei due nuovi ID calendariali. R1 usa il registro approvato nel mandato, come autorizzato.

## Baseline e preflight

| Voce | Riscontro |
|---|---|
| Baseline funzionale 0.8.0 RC | Commit `657e3291bdd38806ce050561bf2e7b24761720c6`, tree `9ab1959af6666c7b7a23e5db7a2be7adbac65c51`. M011 CLOSED, 529/529 storico. |
| Baseline progettuale M012.1 | Ramo `codex/mission-012.1`, commit `a4c70ecd576338533d6c3bc420a735f4715b3b18`, tree `530b397675c704a463fcbfdfe5cfe243d88fa1e4`, checkout pulito. Integrità verificata 129/129 e delta runtime zero. |
| Worktree R1 | `codex/mission-012.1-r1` creato dalla baseline progettuale verificata. Delta limitato a `docs/M012.1-R1`. Hash conclusivi nel messaggio di consegna. |
| Fonti | AGENTS.md, Release Runbook locale, dossier M012.1, mandato R1 e inventario pubblico esatto del Player storico. Roadmap distinta cercata nei workspace autorizzati. |
| Identità e toolchain | Vex-Dev su Windows verificato mediante `whoami`. Git, PowerShell, Node 26.13.1 e Chrome 158.0.8127.108 già installati. Prove web storiche e prototipi confinati a loopback. |
| Autorizzazione | GO formale del PO per M012.1-R1. Non è stato necessario usare CodexSandboxOnline, token, credenziali, GitHub autenticato o Firebase. |

## Risultati

- **Provenienza Player verificata.** Commit `f4f96a7e576bc4e57daffa531e82600a09e64c51`, tree `2daef5350efdb583883b309259c322e4b20cc108`, otto blob su otto, SHA-256 archivio `6441f544741d1006c4430b594c6bd7c779b3462a34409e6a4b1e619f19459c50`. [Riferimento storico](M012.1-R1-HISTORICAL-PLAYER-REFERENCE.md)
- **Master.** Recuperati oro, grigi e font di sistema. Riepiloghi di sessione, partecipanti, luogo, data, comunicazioni e condizioni locali in una plancia compatta. Calendario approvato in stack indipendenti e Registri con lista e dettaglio. [Master UX](M012.1-R1-MASTER-UX-PROPOSAL.md)
- **Player.** Identità 1.0.0 recuperata nella gerarchia personale, nel ritratto, nelle classi e nelle meccaniche dedicate. Campagna compattata e barra canonica subito sotto la data. Neutralità di feedback DEF-011-02 prevista senza attribuzione automatica di un annullamento. [Player UX](M012.1-R1-PLAYER-UX-PROPOSAL.md) · [Design System](M012.1-R1-DESIGN-SYSTEM.md)
- **Requisiti.** CONS-009 assegnato alla procedura di release, CONS-010 al Calendario Master, CONS-011 alla progressione Player, CONS-007 senza assegnazione. UX-011-02 differito post-Stable salvo prova di fonte esistente. DEF-011-02, EXC-011-02 ed EXC-011-01 rimangono aperti. [Matrice](M012.1-R1-REQUIREMENTS-TRACEABILITY-MATRIX.md) · [Roadmap](M012.1-R1-IMPLEMENTATION-ROADMAP.md)
- **Distribuzione.** Architettura Pages Actions approvata con payload deterministico. Preservate evidenze M012.1 per doppia materializzazione, 71 file, cinque 404 e smoke PWA. Definiti responsabilità e rollback. La decisione della radice e l’adozione effettiva restano al PO. [Decisioni distributive](M012.1-R1-PRODUCTION-PACKAGING-DECISIONS.md)

## Verifiche e limiti

96 PNG nuovi, di cui 26 storici, 8 aggiuntivi AS-IS per Ferite e Stress e 62 R1, più quattro tavole essenziali e due tablet. Tutte le acquisizioni usano dati sintetici. Il browser ha verificato 44 combinazioni classe/viewport, accessibilità di navigazione e help campionata, layout del Calendario, proporzioni e marker, feedback rituali simulati. Zero richieste esterne e zero eccezioni browser nei log finali. Le richieste automatiche del browser a `/favicon.ico` senza risorsa sono ammesse come rilievo di laboratorio. [Evidenze](evidence/README.md) · [Matrice di accettazione](M012.1-R1-ACCEPTANCE-MATRIX.md)

Nel collaudo intermedio l’incisione anatomica isolata risultava poco visibile. La tavola consegnata combina i tracciati, il colore di zona e l’incisione del riferimento storico identici alla baseline corrente. Il contrasto delle etichette del tema è stato affinato sulle superfici tinte mantenendo gli accenti originali. Il primo script delle tavole si è fermato su una variabile riservata di PowerShell. Correzione applicata e tutte le sei tavole rigenerate. In attach del worktree il nome dell’API precedente non era disponibile. Il collegamento è riuscito con l’API supportata.

Le prove storiche M011 e il packaging M012.1 sono state preservate, senza rieseguirle. Qualifiche PWA, dispositivi fisici, collaudo in staging e produzione spettano alle missioni successive. Il dossier originale rimane PARTIAL / FAIL e non è stato modificato.

## Consegna e readiness M012.2

Il Master è pronto per il riesame progettuale di M012.2. La raccomandazione è partire da shell, dati della plancia e Calendario in delta separabili, quindi applicare il glossario e l’help ai Rituali. L’avvio di M012.2 e l’accettazione estetica di entrambe le UI competono al PO secondo il mandato. [Archivio R1](MISSION-012.1-R1-EVIDENCE.zip) · [SHA-256 e inventario](SHA256SUMS.txt)
