# Phase 5B.1 candidate quality

Phase 5B.1 repairs only ignored derived data. It reads the existing mailbox index, candidate artifacts, alias review, completed Phase 5A gate, explicit private configurations, and other existing derived evidence. It does not reopen an OLM, MBOX, Takeout payload, source Contact or Calendar archive, message-body archive, or attachment binary.

## Why the prior queue inflated

The prior rule treated an exact compatible display name as candidate-forming. Timeline compatibility and shared folder or label context then corroborated that name. A same-name group of `n` mailboxes could therefore expand into as many as `n * (n - 1) / 2` pair rows. Those pairwise cliques overstated the human workload even though none contained authoritative evidence.

The corrected rule has two candidate-forming paths:

1. an existing explicit private human map; or
2. multiple exact addresses explicitly co-membered in the same source Contact record.

Contact co-membership justifies a pending review row; it does not accept a merge. Exact display names, name-token overlap, display-name frequency or stability, timelines, folders, labels, signatures, phones, fax values, Calendar, noncanonical threads, and general activity are corroborating-only. No combination of corroborating-only signals may enter the decision queue.

## Alias signal groups

`display-name-alias-signals.json` preserves same-name observations as bounded connected components with stable opaque IDs. Each group reports mailbox count, source-presence distribution, total appearances, aggregate timeline overlap, shared user-created context count, risk flags, Contact co-membership presence, and one bounded signal status. Every group has `candidateDecisionRequired=false` and influences no person total.

The masked HTML companion is for local review only. The packet contains no complete address lookup, and its bounded group rows remain private and not sanitized.

## Inflation audit

`candidate-inflation-audit.json` records before/after pair counts, graph components, size distributions, complete cliques, mailbox membership multiplicity, evidence/disposition/caution counts, low-appearance rows, and name-derived-only rows. It fails if any corrected candidate lacks an independent candidate-forming reason or if a corroborating-only reason has been promoted.

## Untouched-template supersession

The repair accepts the old decision template only when its exact expected SHA-256 matches and all 189 rows are pending, unreviewed, blank-note, and null-timestamp, with no accepted map. It atomically moves the original under `person-resolution/superseded/` and writes companion metadata recording the reason, original hash/count, replacement path, and proof that no human decision was lost. Any human edit or hash difference stops the repair.

The replacement template is create-once and may validly contain zero decisions. Every corrected row starts pending. Superseded decision contents and human notes are excluded from the private packet.

## Rollback

Close the local reports and preserve `person-resolution/superseded/`. Preserve any human-edited current decision file. Delete only replaceable ignored Phase 5B.1 outputs and the matching new packet, then rerun the corrected derived stages. Never delete or modify source archives, attachment binaries, authoritative self configuration, or explicit private mappings.
