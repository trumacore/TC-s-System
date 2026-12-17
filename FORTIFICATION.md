# FORTIFICATION — F-001 Independent audit

Status: ready for an independent Codex audit. No application changes authorized in this task.

## Baseline
Observed main on 2026-12-18 JST: APP 0.9.4 / CORE 0.7.4, index.html blob bbfeb7bb10c4ae3c54a543c086b1522c7fd1ea7c. Verify the actual checkout and record the commit SHA. The observed entry point embeds 13 JavaScript modules, including dist/calc.js, connection.js, decimal.js, storage and output modules, and web/app.js. README.md and package.json were not found at this baseline. Inspect repository before assuming the build system. Prior ad hoc tests are not evidence of a permanent test suite.

## Assignment
Read AGENTS.md. Independently audit the current main code without modifying it. Inspect source and run reproducible checks in a sandbox. You may create temporary test scripts outside tracked files and use synthetic fixtures. Do not commit, open a PR, change application code, configure infrastructure or publish in F-001.

Priority areas:
1. P0/P1: data corruption/loss, wrong quantities/cost/profit/quote, silently incorrect results, unsafe export or stored HTML.
2. Partial estimates vs strict calculations, incomplete pools, invalid/missing/zero values, stale assignments, tax-basis mismatch, exact decimals.
3. Primer reference calculation, existing custom rate precedence, manual count, allowance, labels.
4. Linked/manual mode separation and compatibility, historical records, IndexedDB/CAS, backup, restore and deletion.
5. UI usability and event handling: editable meter subcontract defaults, sales batch, mode changes, saving/canceling, quote/CSV/HTML output, iPhone limitations.
6. Maintainability: identify viable incremental extraction from the bundled index.html, a reproducible test/build strategy, and CI options. Do not implement them yet.

## Acceptance scenarios
- 244 m plus 20 pieces: meter unit price 650 gives known revenue 158600 even if piece price is missing; quote must remain strict until all billed items are priced or explicitly excluded.
- Material cost 27000 (synthetic input), known meter revenue 158600: advisory profit 131600 with a clear omitted-scope note.
- Primer reference: 90 m at 10 mm, 500 ml and unknown/porous sides -> 1 can; 90.001 m -> 2; 180 m on known nonporous sides -> 1; 244 m at 10 mm -> 3. Manual count 2 at 1700 -> 3400. Verify no loss double count.
- Meter subcontract starts with 244 m; override to 120 m at 150 -> 18000; later takeoff changes must not overwrite saved quantity. Manual-mode quantities are independent; pieces not counted as m.
- Quote: 80 m × 650 + 5 pieces × 200 = 53000 before tax; 10% tax 5300; gross 58300. With rounding floor, 80.123 m × 650 -> 52079 per line. Verify public output excludes cost, internal keys and profit.
- Unknown values never masquerade as zero; zero is explicitly valid where appropriate. Test contradictory/invalid data, duplicates, stale references, old-schema snapshots and recovery. These fixtures are expectations, not proof of current behavior.

## Deliverable
Japanese audit report in the Codex response: baseline SHA/version, actual commands and test counts (including failures), prioritized findings with reproduction and evidence, uncertainties and gaps, incremental fix plan, proposed persistent tests and CI. No fake pass counts. If browser or device checks cannot be performed, say so explicitly. Stop before code changes and await owner approval. The next task F-002 will be scoped using the audit.
