# Mailbox-first analysis gate

`phase5b-mailbox-first.completed.json` is a readiness record for a later mailbox-level Phase 5C. It is not person-resolved readiness and it does not start Phase 5C.

`mailboxFirstPhase5CReady=true` requires:

- the completed Phase 5A human closeout to remain current;
- the exact-mailbox index to reconcile;
- the candidate-inflation audit to pass;
- every decision candidate to have an existing explicit human map or exact same-record Contact co-membership;
- pending candidates and alias groups to remain outside merged totals;
- no accepted new cross-address map;
- exact mailbox equality to remain the default cross-source alignment;
- authoritative self identities and existing explicit private mappings to remain current;
- Gmail and Outlook totals to remain separate;
- no canonical conversation graph; and
- no source archive or attachment-binary read.

The completion always reports `personResolvedPhase5CReady=false`, zero accepted new merges, the corrected and pending candidate counts, alias-signal group count, an unresolved-fragmentation warning, and `phase5CStartedAutomatically=false`.

Mailbox-first analysis may later answer source-separated mailbox appearance, direction, duration, folder, label, and deterministic inactivity questions. It must state that multiple mailboxes may still represent one natural person. Cross-address person totals, person-resolved rankings, and person-level interpretations require a separate explicit human decision-application workflow.

Run the mailbox-first completion before creating the replacement decision template. The template then binds the completed run-state hash without creating a circular dependency. Packet creation subsequently validates the pending template and completion flags.

Rollback removes only the ignored completion JSON/HTML after closing the report. It does not undo or delete the superseded template, alter private configurations, accept or reject a candidate, or change source data.
