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

Ratio-only reciprocity is `min(sent, received) / max(sent, received)` within one source and is undefined when both counts are zero. It remains reproducible but can be dominated by tiny samples. The volume-aware reciprocal ranking requires at least 10 appearances, three active months, two sent, and two received, then sorts by `2 * sent * received / (sent + received)`. Both are descriptive direction measurements, not evidence of closeness.

## The 2016–2019 window

The target is January 2016 through December 2019. Gmail is described internally by year and month. Outlook is compared only with the equal-length January 2012–December 2015 and January 2020–December 2023 windows. The report distinguishes whether a window lies inside the observed range, whether it has at least 36 active months, whether that window is individually eligible, and whether a comparison is usable. A comparison requires both focus and adjacent windows to be individually eligible. Rates are normalized by active month.

A relative rate change is called notable at 35% or more only when the comparison window is eligible. A concentration change is called notable at 10 percentage points or more. Zero denominators are reported explicitly and never treated as significance.

## Lost-contact candidates and surprises

Lost-contact candidates are exact-address rows that are not bulk heuristic candidates and have sent and received evidence, at least five appearances in one source, at least three active months, at least a six-month observed span, and no observation during the last 24 archive months. Gmail and Outlook volume stays separate; ordering uses an explainable point score and the maximum single-source volume. The original candidate set remains reproducible. Existing Outlook folders and Gmail labels add deterministic review evidence, while likely historical self-identities are excluded from the default view pending manual review. “Lost contact” does not mean friend, and the final recorded direction cannot establish who ended contact or whether communication moved elsewhere.

The original bulk rule remains available as a reproducible heuristic. It is not presented as a reliable classifier because curated human mail can trigger it and organizations or services can evade it. Private review files retain both the current flag and evidence for manual decisions.

## Phase 4.5 semantic evidence

The supplement uses existing ignored directed indexes and summaries only. User-authored Outlook folders and Gmail labels are strong semantic evidence because they encode prior user organization, but folder membership does not prove relationship quality and no category folder captures every relevant message. Candidate flags identify review needs for possible self-identities, organizations or services, alias fragments, and conflicts with the bulk heuristic; they do not assign person identities or relationship labels.

Private provisional Markdown under `working/early-insights/` preserves the reviewed findings without making them sanitized or shareable. Person-level analysis now requires explicit person resolution because mailbox-level rankings visibly fragment some correspondents across addresses.

Phase 4.7 keeps `working/correspondence-archaeology-summary.json` as the immutable base artifact and writes evidence to `working/correspondence-archaeology-enriched-summary.json` with source digests. A self-identity review flag requires exact configured evidence or multiple compatible evidence types; surname-only and substring matches are insufficient. Fragmentation evidence keeps owned-address candidates separate from proxy/on-behalf-of, service-attributed, shared/organization-mailbox, display-name-only, and unresolved associations. Source-separated proxy or service appearances are never described as canonical person totals.

The Phase 4 packet uses dedicated bounded summary and context artifacts. They declare selection rules, per-section row counts, truncation, and explicit exclusions for full identity lookups and full message collections. Private HTML reveal data is render-local: only IDs actually rendered receive reveal values, and conflicting duplicate IDs fail closed.

“Surprises inside this archive” are deterministic cards selected from archive-internal metrics. There is no population baseline, and the cards make no psychological, relationship, or life-chapter claims.

## GhostLynks and sanitized review

`working/ghostlynks-correspondence-candidates.json` is private experimental evidence for later manual mapping. It contains stable private references and source-separated observations, not raw addresses, a final GhostLynks schema, an import action, person identities, or relationship labels.

The sanitized review is bounded and reveal-free. It uses export-local opaque sequence IDs, omits names, addresses, domains, folders, labels, source paths, Message-IDs, reveal data, and unbounded monthly histories, and passes a private-value scan against an independent fixed data-free HTML baseline.

The private Phase 4 review packet is deliberately different: it contains bounded real private evidence, is allowlisted, prominently marked not sanitized, and is never safe for public sharing. See [Private analysis review packets](../workflows/private-review-packets.md).
