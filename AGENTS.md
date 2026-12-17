# AGENTS.md — TC's System / Fortress Core

## Mission
TC's System is a sealant-work quantity, material, cost and estimate tool. Fortress Core must be robust, deterministic, extensible and independent of the presentation. Keep the user-facing experience simple: complexity belongs inside the system, not in mandatory inputs. This is an owner-operated tool first; commercialization is out of scope unless explicitly approved.

## Working agreement
- Product owner decides workflow, requirements, UX and deployment. Do not invent business rules, change requirements, or deploy without approval.
- Start by reading current repository contents and FORTIFICATION.md. Verify the exact baseline commit and versions; do not use an old branch by assumption.
- For the initial audit, do not modify application code, persisted schema, dependencies, production branch or Pages configuration. Run read-only inspection and tests in a sandbox with synthetic data. Report findings and evidence before fixes.
- Later approved changes: work on a separate branch/PR, keep changes small, provide regression tests and reviewable diffs. No direct pushes or merges to main, no force-push, no secret access, no real user data or paid API calls.
- Do not claim tests ran unless they actually ran; distinguish static analysis, unit tests, browser tests, and real iPhone/Safari checks. Report gaps and failures. Never silence failing tests or weaken validation to make them pass.
- Preserve the published app entry point, existing user records and offline/local storage behavior. Backward-compatible migration with tests is mandatory for any schema change. Avoid replacing the working app wholesale.

## Domain requirements
- TAKEOFF: project > optional groups > counters. Linear length × count, opening perimeter 2 × (height + breadth) × count, or count-only quantity. Units are distinct; do not convert pieces to meters implicitly. Geometry is in mm, total length in m. Preserve user-defined items and groups.
- CALC: linked quantities and standalone calculation are both supported; their settings, costs and sales must remain independent. Geometry × length gives volume (mm × mm × m = ml). Pool compatible material identities, color and capacity, sum unrounded volume then apply allowance and ceil packages. Keep incompatible material prices separate. Explicit user values take priority.
- Primer: optional. Automatic estimate from depth/length and reference coverage, or direct package count. Existing specific rate/mass/density inputs take priority; do not invent density or present generic reference as a guaranteed manufacturer value. The current generic reference is 500 ml per 90 m at 10 mm depth for porous/unknown, 180 m for nonporous, inclusive of 20% allowance; confirm source before changing. Additional allowance must not be double-counted. Hide specialist settings by default.
- Revenue/cost: show all calculable amounts even if optional inputs are missing. Advisory partial results must be labeled and omitted revenue/cost identifiable; missing is not zero. Strict results and estimates are separate. Never combine incompatible tax bases or silently double-charge sources. Invalid values, stale references and duplicate assignments need safe handling.
- Subcontract: labor or meter basis. Meter basis initially suggests active total length, remains freely editable; saved amounts are snapshots, not automatically overwritten. Switching unit must not reinterpret prices. AI suggestions are future scope, not current pricing defaults.
- OUTPUT: quantity export independent of sales/cost. Quote requires complete valid sales, explicit tax and rounding; public documents must exclude private cost/profit/internal data. Do not substitute advisory totals for quote totals. Escape HTML and prevent CSV formula injection. Keep quote snapshots internally consistent.
- Persistence: local IndexedDB, explicit backups, recoverable revisions/deletions, conflict detection; no data loss or silent migrations. Confirm existing implementation versus target requirements. UI should remain usable on iPhone, avoid needless taps and show useful status without implementation jargon.

## Quality gates
Use deterministic exact-decimal calculation for package boundaries and money. Test fractional lengths, zero vs missing, invalid inputs, large values, rounding, partial estimates, mismatched tax basis, modes, pooling, count-only work, source edits, data reload/backup/restore and quote output. Add browser/interaction tests for mobile layout, edits, errors, save/cancel, and downloads when approved. Test legacy records; avoid undocumented changes to storage. Separate source and generated artifacts only after proving equivalence and agreeing on a build/release process.

## Communication
Report in Japanese: severity, reproducible scenario, expected/actual result, file and function/line, evidence, proposed fix, risk and test coverage. Distinguish verified defects from hypotheses and feature requests. Never present an untested proposal as working.
