# Phase 5B conservative person resolution

Phase 5B reads only existing ignored derived outputs after the completed Phase 5A human closeout validates. It does not reopen an OLM, MBOX, Takeout payload, source Contact or Calendar archive, message body stream, or attachment binary.

## Mailbox entities are not people

One exact normalized email address becomes one stable private mailbox entity across Gmail and Outlook. Exact equality aligns a mailbox, not a natural person, and source counts remain separate. Name-only observations remain source-scoped and never become mailbox entities.

The private mailbox index retains source presence, dates, direction counts, display-name history, Contact and Calendar evidence, bounded signature corroboration and risks, folder and label evidence, authoritative self status, any pre-existing explicit manual mapping status, and source digests. Its complete normalized-address lookup is excluded from review packets and repository-review exports.

## Evidence hierarchy

- Authoritative evidence is limited to explicit private human mapping and explicit private self-identity configuration.
- Strong mailbox evidence is exact normalized address equality and exact envelope-address observation. It identifies a mailbox only.
- Candidate-forming evidence is limited to an existing explicit private human map or multiple exact addresses explicitly co-membered in the same source Contact record.
- Contact co-membership creates only an independent review candidate; it never accepts a merge.
- Signature values, phones, fax values, Calendar co-occurrence, exact or similar display names, name-token overlap, display-name frequency or stability, timelines, folders, labels, noncanonical thread edges, and general activity are corroborating only. They cannot create a decision candidate alone or in combination with one another.
- Service, organization, legal, unsubscribe, relay, proxy, role, shared-mailbox, generic-contact, sender-mismatch, repeated-value, footer, multi-value, fax, contradictory-name, timeline, self, and parse-uncertainty signals remain visible cautions.

Signature confidence is span-detection confidence only. Signature, phone, fax, service, organization, legal, generic-contact, and footer evidence cannot independently establish ownership.

## Candidate and decision workflow

Candidates are stable pairwise proposals. The implementation never performs transitive closure, so weak bridges cannot create a giant person cluster. Same-name observations are kept in a separate bounded connected-component signal artifact and never expanded into a pairwise decision clique. Contact co-membership is candidate-forming evidence for review but remains unaccepted; compatible exact display names can strengthen its suggested disposition without accepting it.

`working/deep-context/person-resolution/person-resolution.decisions.json` is private, create-once, and bound to the mailbox index, candidate evidence, identity evidence, authoritative self configuration, Phase 5A completion, and run-state hashes. Every decision starts `pending` with `evidenceReviewed=false`. Preparation refuses to overwrite the file.

Allowed decisions are `same-person`, `distinct`, `service-or-organization`, `shared-or-role-mailbox`, `defer`, and `pending`. This phase has no application command and creates no accepted cross-address map. A separate future explicit human workflow is required before any merge.

## Self-identity delta

Explicitly confirmed additions are normalized by the existing address rules and audited in `phase5b-self-identity-delta.json`. The audit records prior, added, already-present, and final configured counts; per-addition existing derived-message occurrences; affected derived direction and identity-evidence rows; before/after configuration digests; and the immutable Phase 5A completion digest.

Phase 5A completion remains historical evidence and is not rewritten. Phase 5B reclassifies only derived direction observations affected by the new authoritative self set while building Phase 5B outputs.

## Reconciliation and rollback

Reconciliation fails closed on duplicate or unstable mailbox IDs, missing candidate references, self candidates, invisible multi-candidate conflicts, accepted candidate state, an accepted Phase 5B map, merged pending totals, a canonical conversation graph, source archive access, or attachment-binary access.

The Phase 5B.1 repair may supersede only the original template whose SHA-256 and untouched 189-row state match the recorded gate. It atomically moves that file under `working/deep-context/person-resolution/superseded/`, retains a companion proof file, and never deletes the original decisions. Any hash difference or human edit blocks supersession.

To roll back generated Phase 5B.1 evidence, close the local reports, preserve the `superseded/` directory and any human-edited current decision file, then remove only the replaceable ignored candidate audit, candidate/evidence, alias-signal, reconciliation, report, atlas, mailbox-first completion, current untouched replacement template/metadata, and matching new private packet. Restore the authoritative private self configuration only from a reviewed local backup or deliberate manual edit. Never delete or alter source archives. The preparation command has no overwrite mode.

The mailbox-first completion permits a later Phase 5C to answer mailbox-level questions while retaining fragmentation warnings. It keeps `personResolvedPhase5CReady=false`, accepts no candidate, calculates no cross-address person totals, and does not start Phase 5C automatically.
