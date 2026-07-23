# Correspondence archaeology methodology

This private analysis reads only existing ignored derived indexes:

- `working/message-correspondents-directed.ndjson`
- `working/correspondent-summary.json`
- `working/gmail-message-directed.ndjson`
- `working/gmail-correspondent-summary.json`
- `working/gmail-outlook-correspondent-coverage.json`

The OLM, Takeout ZIPs, MBOX, Calendar, and Contacts payloads are not reopened. Missing derived inputs cause a clear failure rather than triggering extraction.

## Source separation

Gmail and Outlook message appearances and directions remain separate. Exact normalized mailbox address is the only cross-source correspondent alignment. It identifies a mailbox, not a person. Name-only keys remain source-scoped. Shared-address rankings use the larger source count, never an unexplained sum, and no canonical merged message total is calculated.

Reciprocity is `min(sent, received) / max(sent, received)` within one source and is undefined when both counts are zero. It is a direction-balance measurement, not evidence of closeness.

## The 2016–2019 window

The target is January 2016 through December 2019. Gmail is described internally by year and month. Outlook is compared only with the equal-length January 2012–December 2015 and January 2020–December 2023 windows. A descriptive comparison is eligible only when both the target and adjacent window lie inside Outlook's observed range and each contains at least 36 active source months. Rates are normalized by active month.

A relative rate change is called notable at 35% or more only when the comparison window is eligible. A concentration change is called notable at 10 percentage points or more. Zero denominators are reported explicitly and never treated as significance.

## Lost-contact candidates and surprises

Lost-contact candidates are exact-address rows that are not deterministic bulk candidates and have sent and received evidence, at least five appearances in one source, at least three active months, at least a six-month observed span, and no observation during the last 24 archive months. Gmail and Outlook volume stays separate; ordering uses an explainable point score and the maximum single-source volume. “Lost contact” does not mean friend, and the final recorded direction cannot establish who ended contact or whether communication moved elsewhere.

“Surprises inside this archive” are deterministic cards selected from archive-internal metrics. There is no population baseline, and the cards make no psychological, relationship, or life-chapter claims.

## GhostLynks and sanitized review

`working/ghostlynks-correspondence-candidates.json` is private experimental evidence for later manual mapping. It contains stable private references and source-separated observations, not raw addresses, a final GhostLynks schema, an import action, person identities, or relationship labels.

The sanitized review is bounded and reveal-free. It uses export-local opaque sequence IDs, omits names, addresses, domains, folders, labels, source paths, Message-IDs, reveal data, and unbounded monthly histories, and passes a private-value scan against an independent fixed data-free HTML baseline.
