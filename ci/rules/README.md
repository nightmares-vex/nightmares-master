# Rules & DM Screen · 0.5.0

La candidate Master `alpha-050-rules-rc/` serve l’interfaccia pubblica. Il Compendio, il Catalogo e i registri si aprono con una sessione Master autorizzata e connessa. La candidate Player `player-050-rules-rc/` mantiene dati personali e comportamento offline. L’etichetta eventualmente condivisa dal Master è disponibile ai Player associati durante la connessione.

- `p0_rules.py` compone la policy P0 sul ruleset legacy già esteso. `p0-candidate.rules.json` e `p0-rules.diff` sono la proiezione completa su identità sintetiche e il confronto con la 0.5.0 legacy. Per un ambiente operativo il PO prepara la proiezione da un export autorizzato mediante il processo amministrativo.
- `validate_p0_seed.py` verifica un seed editoriale locale e stampa digest e conteggi. Lo schema e l’ordine di migrazione sono descritti in `P0-SCHEMA.md`.
- `test-rules.mjs` usa l’emulatore RTDB su loopback. `test_browser.py` usa una fixture sintetica e un adattatore locale per verificare l’interfaccia. La combinazione applicazione ed emulatore deve essere qualificata con la toolchain fissata.
- Il runner `ci/run.py` accetta un laboratorio esterno con `--offline-lab`. L’inventario dei file da predisporre è in `P0-LAB-MANIFEST.json`.
