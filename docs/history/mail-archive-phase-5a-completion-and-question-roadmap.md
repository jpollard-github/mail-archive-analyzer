# Mail Archive Analyzer: Phase 5A Completion and Human-Question Roadmap

## Current status

Phase 5A is complete and human-authorized for the next controlled phase.

The completed artifact reports:

- 28 of 28 decisions accepted
- 28 of 28 evidence contracts reviewed
- 7 of 7 safety acknowledgements
- current evidence, packet, and integrity audits passed
- `phase5BReady=true`
- `phase5BStartedAutomatically=false`
- no bounded reason codes

No further extraction or integrity-repair phase is recommended.

## Why person resolution comes next

The archive can already rank exact mailbox addresses and show source-separated histories. It still cannot safely answer person-level questions when one human used multiple addresses or when an address represents a service, organization, role account, proxy, or shared mailbox.

The narrow bridge to the interesting questions is therefore:

1. exact-address mailbox entities
2. conservative cross-address person candidates
3. explicit human review
4. accepted person map
5. human-question analysis

This should use existing derived data only. It does not require reopening the OLM, MBOX, Takeout ZIPs, Contacts, Calendar, or attachment binaries.

## Explicit self-identity additions

The user has confirmed these illustrative private self-identity additions:

- `primary-user@example.invalid`
- `secondary-user@example.test`

Equivalent real values belong only in the private authoritative self configuration in Phase 5B and should be audited against existing derived streams. The completed Phase 5A closeout remains a historical baseline rather than being rewritten.

## What Phase 5B should deliver

- one entity per exact normalized mailbox
- source-separated appearance and direction histories
- Contact, Calendar, signature, folder, and label evidence
- service, organization, shared, proxy, legal, footer, fax, and sender-mismatch risk flags
- conservative multi-address person candidates
- a create-once pending human decision file
- a masked local review report
- a mailbox-level correspondent-atlas preview
- no accepted new cross-address merges

## What Phase 5C can finally answer

After person resolution is accepted:

- sustained reciprocal correspondents
- fading, cliffs, gaps, and revivals
- the Friends-folder cliff
- people spanning multiple life chapters
- the 2016–2019 Gmail transition
- observable curiosity, follow-up, invitations, and practical support
- correspondence initiation and follow-up asymmetry
- historical reconnection candidates for human review
- archive-internal surprises
- questions the archive cannot answer

The analysis should distinguish facts, metrics, bounded evidence, cautious interpretation, and unresolved uncertainty.

## Recommended sequence

1. Run `codex-phase-5b-conservative-person-resolution-and-correspondent-atlas.md` on High.
2. Review its candidate packet and pending decision file.
3. Build a separate apply-and-verify prompt using the resulting hashes and candidate counts.
4. Stop after person-resolution completion.
5. Run `codex-phase-5c-first-human-questions.md` only after its authorization guard is changed and the Phase 5B completion gate passes.

No NASA mail server is required.
