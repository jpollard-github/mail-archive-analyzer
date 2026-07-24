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
