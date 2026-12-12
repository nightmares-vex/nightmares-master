# M012.2-R2 — Rapporto conclusivo

**12 dicembre 2026 · Europe/Rome**

**Stato PARTIAL · Quality Gate FAIL**

Il runner ufficiale ha convalidato **529/529** casi funzionali sulla candidate R2. JavaScript 272/272, Python 12/12, Firebase 134/134 e Playwright 111/111. World 5/5 e Registro PNG 7/7 chiudono i due difetti di selezione nel collaudo funzionale. Anche i due percorsi supplementari DM Screen sono PASS. La strumentazione diagnostica ha acquisito e propagato gli exit 0 e 23 nei rispettivi smoke test. Audit PASS. L’unico job bloccante è Integrity.

## Riferimenti e perimetro

| Riferimento | Commit | Tree |
|---|---|---|
| Baseline produttiva 0.8.0 RC | `657e3291bdd38806ce050561bf2e7b24761720c6` | `9ab1959af6666c7b7a23e5db7a2be7adbac65c51` |
| Baseline tecnica M012.2 | `f5abe5bcdc6cda8f716a276728c3442debca6737` | `0194fa5fe6a2a49a8c82b4b4400d10af2486c933` |
| Dossier M012.2 | `104ab90ca8e57dad6ff2c2c4dc6eedb414a85815` | `bfff2fe72bfc6be2af7011d7aeeae57670f05ad3` |
| Partenza R2 dalla consegna R1 | `da84f77757ff823e953415e87ef764fe2d1f0b27` | `c35e7986e4b0e500eb0a11f51e681135ba76292f` |
| Candidate tecnica R2 collaudata | `caed43546d4576a374e9526c8dd38851fc23d9cc` | `e87c5075181779320c9c2a52fc97949af9e7767f` |

La baseline R1 è discendente dalla consegna M012.2. Verificati 131 checksum e lo ZIP R1 `9b16574046fb933f04c51e2d52c35b42517bfa881813b94777b4e834b9efd512`, oltre ai manifest M012.1 129/129, M012.1-R1 132/132 e M012.2 85/85. I dossier precedenti sono invariati. M012.1 resta CLOSED tramite R1, M012.2 e M012.2-R1 restano PARTIAL / FAIL.

Il commit tecnico aggiunge il delta di due soli file di test al riferimento R1. Runtime Master e Player, Security Rules, contratti, manifest, dipendenze operative, runner e workflow sono identici alla candidate M012.2. Il worktree tecnico `codex/mission-012.2-r2` resta pulito e sul commit collaudato. La strumentazione diagnostica e il dossier sono consegnati su un ramo locale distinto. Il tentativo di collegamento del worktree alla chat è stato bloccato dal worker Git dell’app, sospeso per preparazione dell’aggiornamento. I file sono accessibili nel checkout documentale.

## Disposizione conclusiva

L’errore ufficiale Integrity si verifica già sul riferimento iniziale R1. I file CRLF conservati in quel dossier fanno fallire `git diff --check`. Una diagnosi separata, con riconoscimento del CR finale, produce esito zero. L’allowlist di `ci/integrity.py` accetta i test modificati ed esclude i 132 percorsi del dossier R1 ereditato. Il mandato R2 riserva la modifica del controllo al riesame. Il runner è rimasto invariato e il JSON conclusivo registra l’esito effettivo.

Readiness M012.3 sospesa fino al riesame di Integrity e alla qualificazione del riferimento conseguente. M012.3 resta da avviare. L’accettazione estetica è già acquisita.

- [Riconciliazione dei selettori](M012.2-R2-SELECTOR-RECONCILIATION.md)
- [Regressione, tentativi e risultati](M012.2-R2-REGRESSION-REPORT.md)
- [Matrice di accettazione](M012.2-R2-ACCEPTANCE-MATRIX.md)
- [Nota per il riesame Integrity](evidence/integrity-review.txt)
- [Archivio](MISSION-012.2-R2-EVIDENCE.zip) e [SHA-256](SHA256SUMS.txt)

**M012.2-R2 — AWAITING SUPERVISOR REVIEW & PRODUCT OWNER ACCEPTANCE**
