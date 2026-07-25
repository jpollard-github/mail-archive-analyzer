# Deep-context run state

`working/deep-context/run-state.json` records each Phase 5A stage, implementation and input fingerprints, output paths, sizes and SHA-256 digests, timestamps, aggregate counts, bounded warnings, and one of `not-started`, `running`, `complete`, `failed`, or `stale`.

A matching complete stage verifies and reuses its outputs. Changed input or implementation fingerprints mark it stale; `--force` is required to replace a verified complete stage. A stage writes `running` before work begins and cannot become `complete` until every declared output exists and is hashed. Exceptions write `failed`.

Source stages create fresh mode-`0600` temporary streams and atomically replace final files only after row validation. Reruns replace rather than append, so they cannot duplicate records. Per-message Gmail spools close after each record. Orphaned process-local temporary files may be deleted before a retry; verified final outputs must not be removed unless the stage is deliberately forced or rolled back.

The resource stage compares source sizes and available modification metadata with recorded inventory, records unavailable metadata explicitly, checks free bytes against final, temporary, and safety-margin estimates, and does not open archive payloads.

To resume, rerun the stage command. Use `--force` only after reviewing the stale reason. To roll back all derived state, remove ignored deep-context outputs and rerun from resource preflight; never alter the source archives.

The Phase 5A.2 dependency graph is: format probes → six source stages; message outputs → segmentation and thread evidence; message, Contact, Calendar, segmentation, and authoritative identity configuration → identity evidence; source summaries → reconciliation and coverage exceptions; content-bearing source streams → failed-representation and residue audits; reconciliation, audits, source streams, and attachment reconciliation → quality report and class-coverage matrix; all bounded corrective artifacts → pending closeout review → closeout packet. Source and affected derived stages use implementation version `3`; verified older outputs become stale and refuse replacement without `--force`.

Rollback remains explicit: close local reports, remove the ignored Phase 5A.2 audits/reports/pointer and matching private packet, then rerun affected stages. Never remove or modify source archives or the authoritative private identity configuration.

The human decision file is intentionally outside the generated-stage output graph. Preparation captures the completed run-state SHA-256 and current artifact fingerprint without changing run state, creates the decision file atomically, and refuses to replace it. Applying decisions recomputes the run-state and artifact fingerprints and fails closed when either changed. Completed closeout JSON and HTML are replaceable derived validation results; the pending artifact and human input remain separate.

The reconciliation stage reads the existing probe decision artifact in addition to existing derived source summaries and indexes. Its computed required-probe family invariant is an integrity gate. The bounded family-label correction does not authorize source-stage, segmentation, thread, identity, Contact, Calendar, message, or attachment extraction reruns.

Phase 5B adds interruption-safe derived stages for the explicit self-identity delta, mailbox entities, pairwise person candidates, reconciliation, masked review report, and mailbox atlas preview. They consume existing derived message, Contact, Calendar, identity, signature-review, folder, label, and archaeology evidence only. No Phase 5B stage names or fingerprints a source archive or attachment-binary path.

The self-identity delta treats the authoritative configuration and its audit as verified outputs so a later manual configuration change makes the stage stale. Mailbox direction is recomputed in Phase 5B only where the explicit self set changes the existing derived classification; the Phase 5A completion artifact remains unchanged historical evidence.

Phase 5B.1 adds a corrected candidate stage with a before/after inflation audit and display-name alias-signal components. Before the first corrected run, the CLI verifies the exact original decision-template hash and zero-human-edit state, atomically moves that template under `person-resolution/superseded/`, and preserves companion proof metadata. The corrected stage never deletes or rewrites the superseded file.

The mailbox-first completion runs after corrected reconciliation and reports but before replacement decision preparation. The create-once replacement decision file then binds the completed global run-state hash plus current mailbox, corrected candidate, inflation-audit, alias-signal, identity, self-configuration, and closeout hashes. The bounded packet exporter runs atomically after decision preparation but does not mutate run state, avoiding a circular decision binding. Any later stage or input change makes the decision binding stale instead of silently rebinding human input.

Rollback removes only the intended replaceable ignored Phase 5B stage outputs after closing reports. Preserve `person-resolution/superseded/` and any human-edited current decision file; never use `--force` to replace either. Source archives and attachment binaries remain outside this graph.

## Separate Phase 5C state

Phase 5C uses `working/deep-context/human-questions/phase5c-run-state.json`; it never appends stages to `working/deep-context/run-state.json`. Phase 5C.0 permits only `phase5c-entry-gate` and `phase5c-input-contract`. The separate state records implementation and input fingerprints, `running`, `complete`, or `failed`, and hashes every declared output before marking a stage complete.

Matching complete stages are reused. Changed implementations, inputs, output paths, or output hashes are refused as stale; Phase 5C.0 intentionally has no `--force` mode. Writes use a mode-`0700` parent directory, mode-`0600` temporary and final files, and atomic rename. The input-contract completion artifact records the Phase 5B run-state and decision-metadata bindings, while the separate Phase 5C state binds the completion artifact itself and avoids a self-hash cycle.

The completed historical state is immutable and retains its original absolute output paths. Future mailbox-analysis state serializes repository-relative output paths and uses those relative paths as size/digest keys, so state is stable across repository relocation and does not expose a user-home prefix. Runtime resolution rejects traversal, paths outside the repository, and symbolic-link inputs or outputs. Contract review packets summarize the historical state into relative paths rather than copying it.
