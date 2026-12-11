
# MISSION M012.1 · Design System & Consolidation Architecture

**Esito PARTIAL · Quality Gate FAIL per completezza documentale**
**M012.1 — AWAITING SUPERVISOR REVIEW & PRODUCT OWNER ACCEPTANCE**

Le analisi, le proposte, le matrici, i prototipi isolati e la dimostrazione di packaging sono consegnati. La verifica della Roadmap ufficiale resta bloccata. Per CONS-002, CONS-003 e CONS-004 il mandato attesta la destinazione Player, senza definizioni singole. Il confronto storico con Player 1.0.0 originale resta indisponibile e la proposta Player è provvisoria come previsto dal mandato.

## Baseline e preflight

| Voce | Riscontro |
|---|---|
| Release produttiva accettata indicata dal mandato | 0.8.0 RC — Cooperative Rituals, M011 CLOSED, 529/529 storico. |
| Commit e tree verificati | `657e3291bdd38806ce050561bf2e7b24761720c6` e `9ab1959af6666c7b7a23e5db7a2be7adbac65c51`. |
| Checkout iniziale | `develop/0.5.0-secure`, commit `e771a8400d87a122e23c1453a80c4bd17a12a8ed`, tree `2ef847efe9f70d4fb623980b2a3730bf1aa742e6`, con modifiche preesistenti. Escluso dagli interventi. |
| Riferimento development | `develop/m011-3-0-8-0-rc` indicato nel mandato, assente nei riferimenti Git locali esaminati. Il worktree M011.1 pulito puntava allo stesso commit e tree, usati per la derivazione locale. |
| Checkout di lavoro | Worktree dedicato `codex/mission-012.1`, creato pulito allo SHA autorizzato. Il delta di missione è sotto `docs/M012.1/`. |
| Identità e strumenti | Windows Vex-Dev verificato con `whoami`. Git 2.56.1.windows.1, Node 26.13.1, Chrome 158.0.8127.108, PowerShell. Python non disponibile come comando effettivo, i controlli previsti usano Node/Chrome già installati. |
| Fonti interne | AGENTS.md, Release Runbook locale escluso da Git, note CI e stato 0.7.0, rapporti e documenti architetturali M011 pertinenti. Ricerca mirata per nome e riferimenti Git nei due workspace autorizzati. Roadmap distinta e materiale Player 1.0.0 con provenienza verificabile indisponibili. |
| Autorità | Mandato M012.1 del PO per analisi, prototipi, dimostrazioni e artefatti locali. Nessun uso di CodexSandboxOnline o di identità GitHub/Firebase. |

## Risultati

| Deliverable | File |
|---|---|
| Assessment e inventario | [CURRENT-STATE-ASSESSMENT](M012.1-CURRENT-STATE-ASSESSMENT.md) |
| Token e componenti | [DESIGN-SYSTEM](M012.1-DESIGN-SYSTEM.md) |
| UX Master e Player | [MASTER-UX-PROPOSAL](M012.1-MASTER-UX-PROPOSAL.md) · [PLAYER-UX-PROPOSAL](M012.1-PLAYER-UX-PROPOSAL.md) |
| Distribuzione e installazioni | [PRODUCTION-PACKAGING-ARCHITECTURE](M012.1-PRODUCTION-PACKAGING-ARCHITECTURE.md) · [PWA-METADATA-ASSESSMENT](M012.1-PWA-METADATA-ASSESSMENT.md) |
| Implementazione e verifiche | [IMPLEMENTATION-ROADMAP](M012.1-IMPLEMENTATION-ROADMAP.md) · [REQUIREMENTS-TRACEABILITY-MATRIX](M012.1-REQUIREMENTS-TRACEABILITY-MATRIX.md) · [ACCEPTANCE-MATRIX](M012.1-ACCEPTANCE-MATRIX.md) |
| Evidenze, archivio e digest | [Galleria e script](evidence/README.md) · [MISSION-012.1-EVIDENCE.zip](MISSION-012.1-EVIDENCE.zip) · [SHA256SUMS.txt](SHA256SUMS.txt) |

L’archivio contiene questo rapporto, gli altri documenti e le evidenze. Il suo digest è nel file SHA256SUMS esterno. SHA e tree del commit locale conclusivo sono riportati nella consegna in chat perché il rapporto stesso fa parte del commit.

## Esiti effettivi

- **PASS · Baseline e perimetro.** Commit, tree, stato dei due worktree e identità verificati. Il checkout iniziale con modifiche è stato lasciato intatto. Il delta Git della missione è confinato a `docs/M012.1/`.
- **PASS · Dominio 20/20.** Eseguiti `node --test ci/calendar/test-calendar.mjs ci/rules/test-rituals.mjs`, 8 casi calendario e 12 casi rituali. Le tre prove baseline sui limiti della persistenza personale sono riscontri di comportamento storico, coerenti con l’esclusione di exactly-once. Le 529 prove storiche restano il riferimento per la release futura.
- **PASS · Evidenze visuali.** 100 PNG a 1440×900, 1280×800, 800×1280 e 390×844. CDP ha verificato l’ordine del Calendario, avanzamento da tastiera, focus, apertura help con tap emulato, chiusura del dialog e stati simulati. Verificati dimensioni e inventario delle catture, layout campionati e 25 coppie cromatiche. Registro PNG mostrato con adattatore locale in memoria, accompagnato dal gate reale. Lo scroll orizzontale osservato nella baseline Master 1280 px nella vista PNG è un rilievo visuale per M012.2. La UI baseline può effettuare una richiesta locale a `/favicon.ico`, esclusa dal payload dimostrativo. L’unico 404 rilevato nell’acquisizione finale riguarda quel percorso. [Log browser](evidence/checks/browser.json)
- **PASS · Packaging locale.** Due materializzazioni da blob Git con gli stessi 71 file e manifest SHA-256 `7e234327d5e669fb9e7a008598ec16d145c3e6e66722907bac51591f3e11901c`. Chiusura dei riferimenti locali dichiarati, precache, omessi e hash sui byte. [Manifest](evidence/checks/payload-manifest.json)
- **PASS · Smoke PWA.** Cinque URL esclusi restituiscono 404, entrambi i service worker controllano il loro scope e le cache coesistono. A server spento, Master riprende dal gate di accesso e Player riapre la scheda artificiale. [Esiti PWA](evidence/checks/pwa-smoke.json)
- **PASS · Sanificazione del dossier.** Inventario testuale controllato per credenziali, indirizzi di servizi di progetto, dump e file di ambiente. Acquisizioni ottenute in profili effimeri con identità artificiali e richieste esterne bloccate. Marchio originale, nomenclatura calendariale canonica e ritratto sintetico sono i soli elementi grafici usati come riferimenti.
- **BLOCCATO IN PARTE · Fonti e tracciabilità ufficiale.** Mancano Roadmap e fonte Player 1.0.0. CONS-009 e CONS-010 sono identificativi proposti, subordinati al registro centrale. La data di creazione dei rituali non è dimostrabile dalla baseline.
- **DIFFERITO · Staging, installazione e rollback.** Nessun controllo di ambienti remoti, installazione fisica, prova completa di lettori di schermo o riqualifica 529/529. L’aggiornamento degli effettivi nomi PWA e il rollback di release entrano in M012.5 con il relativo mandato.

## Anomalie e correzioni

- Windows risolveva `python` nell’alias dello Store. Sono stati usati Node e CDP locali senza installazioni.
- La prima chiusura statica del payload ha rilevato un import transitivo di `alpha-020-b06d2-rc/js/environment.js`. La lista esplicita ora lo include.
- CDP rifiutava zero punti touch. In prove successive sono emersi un’asserzione di roster, la soglia minima effettiva della lobby, un timeout di acquisizione su una scheda in background, una sequenza incompleta di invocazione da tastiera e la disponibilità del Registro PNG nel contesto preview. Il laboratorio usa cinque associazioni sintetiche, attiva prima la scheda da acquisire, invia la sequenza tastiera completa e istanzia separatamente il Registro con un adattatore usato solo per le evidenze. Le verifiche finali sono passate.
- La prima smoke PWA ha confrontato il checkout Windows convertito a CRLF con i blob Git. La prova finale serve i file materializzati dai blob canonici. La manifestazione del confronto è rimasta nel log di esecuzione, mentre gli esiti allegati sono quelli ripetuti.
- Una cattura intermedia aveva la ruota sotto una riga di griglia condivisa e testo tra data Player e barra. La versione consegnata rende indipendenti le due colonne desktop e pone la barra direttamente sotto la data.
- Il tentativo iniziale di impostare il riepilogo della chat ha usato un parametro errato. È stato ripetuto con il formato corretto senza effetti sul workspace.

## Decisioni proposte per il riesame

1. Adottare token comuni, priorità a sessione e densità sul Master, priorità a ritratto e meccaniche personali sul Player. Confermare il trattamento del tema Player contro un riferimento 1.0.0 attestato. Preservare Pressione Locale, Cerchi e simbolo.
2. Approvare il raggruppamento del Calendario Master e la barra Player derivata dal contratto esistente. Approvare gli ID calendariali dopo verifica del registro centrale.
3. Per il Master, avviare M012.2 da shell e Calendario con commit separabili. Per M012.3, partire da scheda e Home, quindi Campagna e feedback rituali. Validare help, touch, dialog e stati disconnessi. Conservare il flusso manuale-assistito.
4. Approvare il lessico comune. Decidere il trattamento dei record rituali senza data di creazione e la presenza di un eventuale stato esplicito di annullamento già autorizzato. Concordare il rinvio di UI-P01 se il ritocco richiede persistenza aggiuntiva.
5. Adottare, con mandato di release, Pages Actions su artefatto verificato o valutare il branch generato come fallback. Confermare le condizioni del costo zero, il contratto della radice, le licenze incluse e il rollback. Approvare i nomi PWA senza versioni prima della relativa qualifica.

Il Supervisor conduce la revisione. Le decisioni di implementazione, pubblicazione, qualificazione della release e accettazione spettano al PO secondo i rispettivi mandati. M012.2 rimane da avviare con mandato separato.
