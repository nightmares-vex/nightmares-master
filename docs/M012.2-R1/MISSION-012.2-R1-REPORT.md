# M012.2-R1 — Rapporto conclusivo

**12 dicembre 2026 · Europe/Rome**

**Stato complessivo PARTIAL · Quality Gate FAIL**

La toolchain ufficiale è stata ripristinata e verificata. JavaScript, Python, Firebase, Integrity e Audit hanno conclusione PASS. Il job Browser è fallito nella suite World sul selettore «DM Screen», che identifica due pulsanti della shell Master. Il runner ha interrotto le suite successive. Il gate ufficiale ha prodotto FAIL e convalidato 418/529 casi dai tre job funzionali completati. Nei log del job Playwright sono osservabili altri 84 PASS prima dell'arresto. L'osservazione complessiva è 502 PASS, 1 caso avviato e fallito e 26 casi non eseguiti nel passaggio ufficiale.

## Riferimenti

| Riferimento | Commit | Tree |
|---|---|---|
| Baseline 0.8.0 RC | `657e3291bdd38806ce050561bf2e7b24761720c6` | `9ab1959af6666c7b7a23e5db7a2be7adbac65c51` |
| Design M012.1-R1 | `bda19bfb7758ae3f3e61611fd709def4be403357` | `b1a67e4c90e97e5b8fa59c1660fb3add1d903e8d` |
| Riferimento tecnico sottoposto a R1 | `f5abe5bcdc6cda8f716a276728c3442debca6737` | `0194fa5fe6a2a49a8c82b4b4400d10af2486c933` |
| Consegna storica M012.2 | `104ab90ca8e57dad6ff2c2c4dc6eedb414a85815` | `bfff2fe72bfc6be2af7011d7aeeae57670f05ad3` |

Verificati ascendenza, 82 aggiunte esclusivamente sotto `docs/M012.2/` nel delta documentale storico, manifest M012.1 (129/129), M012.1-R1 (132/132), M012.2 (85/85) e SHA-256 del suo ZIP `f1108e8fa4e89df12b5348568cebd2c35f646055a980bac4b97e92c7f19a75ba`. M012.2 resta **PARTIAL / FAIL** con 284 osservazioni dalla dotazione precedente, 245 casi bloccati nella qualificazione storica e sette gruppi mirati PASS. L'accettazione estetica è acquisita.

## Ripristino e decisioni

La precedente shell di lavoro selezionava Python 3.12.16 e Node 24.24.0 perché il laboratorio M011 era separato dal PATH. La R1 ha riutilizzato gli archivi M011 verificati. La dotazione in esecuzione è Node 24.22.3, npm 11.19.1, Python 3.14.10, Playwright 1.65.2 con Chromium 159.0.8154.6, Temurin 21.0.13.1, Firebase CLI 15.37.0 e RTDB 4.11.2. Audit e Firebase hanno richiesto una singola ripetizione per il cleanup Windows, risolta con una radice temporanea breve. I log originali sono inclusi.

La revisione pre-collaudo ha confermato che il delta M012.2 conserva le asserzioni semantiche di sicurezza e PWA. La qualifica dinamica ha individuato selettori che non discriminano elementi omonimi nella nuova UI. La correzione proposta richiede un mandato separato e una nuova qualifica sul tree che la include. I gruppi mirati R1 e le diagnosi dirette sono registrati nel rapporto di regressione. L'audit ha riconciliato 14 record Moderate, con zero High, Critical e advisory Python attivi.

## Consegna

Il checkout tecnico `codex/mission-012.2-r1` resta pulito ed esattamente sul commit tecnico. Per conservare la ripetibilità si è scelto un secondo checkout con ramo locale `codex/mission-012.2-r1-dossier`, derivato dal commit delle evidenze storiche. Il suo solo delta è il dossier R1. Il collegamento dei worktree alla chat è stato tentato e il worker Git dell'app era sospeso per preparazione di un aggiornamento. I checkout, i file e i riferimenti Git rimangono accessibili localmente.

- [Cause e tentativi](M012.2-R1-ROOT-CAUSE-ANALYSIS.md)
- [Toolchain e provenienza](M012.2-R1-TOOLCHAIN-RECOVERY.md)
- [Procedura riutilizzabile](M012.2-R1-QUALIFICATION-ENVIRONMENT.md)
- [Integrità dei test](M012.2-R1-TEST-INTEGRITY-REVIEW.md)
- [Regressione, inventario e remediation](M012.2-R1-REGRESSION-REPORT.md)
- [Sicurezza](M012.2-R1-SECURITY-ASSESSMENT.md)
- [Matrice di accettazione](M012.2-R1-ACCEPTANCE-MATRIX.md)
- [Archivio](MISSION-012.2-R1-EVIDENCE.zip) e [SHA-256](SHA256SUMS.txt)

Readiness per M012.3 sospesa fino al riesame e al recupero del gate Browser. Nessuna attività M012.3 avviata.

**M012.2-R1 — AWAITING SUPERVISOR REVIEW & PRODUCT OWNER ACCEPTANCE**
