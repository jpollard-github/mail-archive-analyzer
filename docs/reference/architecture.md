# Semantic module map

The enduring implementation is organized by responsibility rather than delivery phase.

## Identity

- `src/identity/model.ts`: mailbox, candidate, evidence, and reconciliation domain shapes.
- `src/identity/paths.ts`: private paths, normalization, hashing, and atomic local I/O.
- `src/identity/mailbox-records.ts`: cohesive mailbox-record initialization and accumulation helpers.
- `src/identity/self-identities.ts`: entry validation and explicit self-identity application.
- `src/identity/mailbox-index.ts`: exact-address mailbox indexing from existing derived records.
- `src/identity/alias-signals.ts`: non-decision fragmentation signals.
- `src/identity/person-candidates.ts`: conservative pairwise candidate rules and inflation audit.
- `src/identity/reconciliation.ts`: safety invariants and merged-total prohibitions.
- `src/identity/decisions.ts`: create-once, hash-bound decision preparation and validation.

## Analysis and reporting

- `src/analysis/correspondent-atlas.ts`: source-separated mailbox atlas calculations.
- `src/analysis/mailbox-readiness.ts`: mailbox-analysis completion boundary and its historical wire serialization.
- `src/analysis/contract/baseline.ts`: fixed artifact/count baseline and historical readiness adapter.
- `src/analysis/contract/input-inventory.ts`: derived-input allowlist, private I/O, and schema/count inventory.
- `src/analysis/contract/question-readiness.ts`: required versus optional inputs and structured capabilities.
- `src/analysis/contract/mailbox-metrics.ts`: deterministic metric definitions only.
- `src/analysis/contract/run-state.ts`: private stale-refusing execution state with repository-relative paths.
- `src/analysis/contract/report.ts`: static masked contract report.
- `src/analysis/contract/diagnostic-privacy.ts`: bounded truth record for prior local diagnostics.
- `src/analysis/contract/index.ts`: input-contract orchestration and semantic exports.
- `src/reporting/person-resolution-shared.ts`: shared private masked-report primitives.
- `src/reporting/person-resolution-report.ts`, `alias-signal-report.ts`, and `correspondent-atlas-report.ts`: bounded report renderers.
- `src/cli/command-catalog.ts` and `src/cli/mail-archive.ts`: canonical orchestration metadata and dispatcher.
- `src/cli/person-resolution.ts` and `src/cli/mailbox-analysis-contract.ts`: focused semantic stage entry points retained behind the dispatcher.

Allowed dependencies flow from CLI to analysis/identity/reporting, from analysis/reporting to identity models and helpers, and from contract orchestration to its focused contract modules. Identity rules do not depend on CLI code. Reporting does not create decisions.

## Historical-to-semantic path map

| Historical tracked path | Semantic destination |
| --- | --- |
| `src/model/phase5b-person-resolution.ts` | `src/identity/model.ts` |
| `src/lib/phase5b-person-resolution.ts` | `src/identity/*`, `src/analysis/correspondent-atlas.ts`, `src/analysis/mailbox-readiness.ts`, `src/reporting/*` |
| `src/cli/phase5b-person-resolution.ts` | `src/cli/person-resolution.ts` |
| `tests/phase5b-person-resolution.test.ts` | `tests/identity/person-resolution.test.ts` |
| `src/model/phase5c-mailbox-first.ts` | `src/analysis/contract/model.ts` |
| `src/lib/phase5c-mailbox-first.ts` | `src/analysis/contract/*` |
| `src/cli/phase5c-mailbox-first.ts` | `src/cli/mailbox-analysis-contract.ts` |
| `tests/phase5c-mailbox-first.test.ts` | `tests/mailbox-analysis-contract.test.ts` |

`mailbox-records.ts`, `diagnostic-privacy.ts`, and the shared reporting helper are small additional boundaries extracted because they each own repeated cohesive behavior. No production module in this semantic area exceeds roughly 700 lines.

Historical filenames under ignored `working/`, serialized readiness fields, and stage IDs remain unchanged because they are artifact and run-state wire contracts. Historical npm aliases were removed from `package.json`; their migrations are preserved in the canonical command catalog and [command reference](commands.md).
