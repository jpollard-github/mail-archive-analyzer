# Phase 5C.0 mailbox-first input contract

Phase 5C.0 is a contract and readiness pass only. It binds the exact completed Phase 5B.1 mailbox-first state, inventories existing ignored derived inputs, defines deterministic metric rules, and records whether each later question section is technically supportable. It does not calculate real correspondent results, select mailboxes, extract excerpts, create evidence cards, produce a final human-question report, or build a private packet.

## Entry and privacy boundary

`npm run mail -- analysis contract-entry` requires the exact current Phase 5B.1 completion field names and values, ten fixed artifact hashes, the expected nonprivate aggregate counts, and a current decision-template binding. Missing artifacts, changed hashes, changed counts, obsolete gate fields, or a stale decision binding fail closed. The command neither repairs nor regenerates prior phases.

Only existing ignored derived outputs under `working/` and the two explicit private identity-configuration paths may be inventoried. Source archives and attachment-binary paths are rejected. Inventory streams may be parsed for row counts and schema discovery, but the output retains only paths, file metadata, hashes, counts, field paths, source scope, classification, and reason codes. It never retains sample values.

## Identity units

- `exact-mailbox`: one exact normalized address represented by a stable opaque mailbox ID across sources. This is not a natural-person claim.
- `explicit-mapped-person`: one existing explicit private human mapping created before Phase 5C. Phase 5C.0 creates and changes no map.
- `unresolved-fragmentation-signal`: a non-decision alias signal or other unresolved indication that multiple mailboxes could represent one person. It may add a limitation flag only and cannot merge rows or totals.

Primary results remain source-separated. A later bounded combined row is permitted only by exact-mailbox equality or an already-existing explicit private mapping.

## Metric specification v1

Calendar months use preserved `YYYY-MM` source date parts. An active month has at least one qualifying observation. Inclusive observed span is the month distance from first through last observation, inclusive. Active-month density is `activeMonthCount / inclusiveObservedSpanMonths`. An empty whole-month gap counts complete calendar months strictly between two active months.

Question 1 requires at least 10 qualifying messages, 4 active months, 2 sent messages, and 2 received messages. Reciprocity is `2 * min(sentCount, receivedCount) / (sentCount + receivedCount)`. Eligible rows sort by active months descending, qualifying messages descending, reciprocity descending, then stable opaque ID ascending; support counts remain visible and there is no composite score.

Question 2 defines a long gap as at least 12 empty whole months and a revival as resumed activity after at least 6 empty whole months. A cliff requires a six-month pre-window with at least 8 messages, a following six-month window no greater than 25% of the pre-window, and at least 6 later observable months. A fade requires three consecutive non-overlapping six-month windows with strictly decreasing counts, at least 8 in the first, no more than 50% of the first in the third, and no cliff boundary. Archive boundaries create cautions and cannot independently create a cliff or revival claim.

Question 3 applies NFC, trimming, case folding, and exact comparison of the terminal folder component to `Friends`. Substring, fuzzy, display-name, and semantic matching are prohibited.

Question 4 requires at least two distinct exact user-created folder or Gmail label values. Raw context values stay in ignored private outputs, and no fixed life-context ontology is invented.

Question 5 keeps 2016, 2017, 2018, and 2019 separate. Gmail totals, exact-label evidence, direction, exact-mailbox participation, explicit-map participation, and fragmentation warnings stay distinct. Human-risk-filtered submetrics require an existing deterministic service, organization, shared, role, or generic-contact risk model with explicit provenance; no “human-looking” classifier is invented.

## Later bounded-text limits

The contract records, but does not exercise, caps of 800 stored excerpt characters, 400 rendered excerpt characters, 3 evidence cards per result row, 30 result rows per question section, 400 evidence cards across a final packet, and 25 MiB compressed packet size. Complete message bodies, complete correspondence histories, and active HTML are prohibited.

Questions 6, 7, and 8 fail closed. Existing segmentation must exclude quoted and forwarded history, signatures, footers, legal blocks, and service prose with provenance before authored-text questions can be ready. Initiation and unanswered-sequence analysis additionally requires explicitly bounded confidence and visible noncanonical-thread limitations. Historical reconnection analysis remains partial when explicit no-contact-boundary evidence or the complete required service/organization/role/shared/relay/proxy/generic-contact risk taxonomy is unavailable.

## Commands and outputs

Run the two commands in order:

```text
npm run mail -- analysis contract-entry
npm run mail -- analysis contract-generate
```

The CLI supports only `entry-gate` and `input-contract`; `--force` is unsupported. Outputs are private, ignored, mode `0600`, and stored under `working/deep-context/human-questions/`. The separate `phase5c-run-state.json` contains only the two Phase 5C.0 stages. It never mutates the Phase 5A/5B run state or the create-once Phase 5B decision files.

In the corrected future readiness model, the explicit person map is optional enrichment. Question 4 is ready at exact-mailbox level when folder/label inputs exist. Question 5 is partial only because deterministic generic-contact risk provenance is incomplete, not because the person map is absent. Optional mapped-person subdimensions remain explicitly unavailable. Thread capability separately records availability, noncanonical status, and bounded-secondary permitted use. The immutable completed artifacts retain their historical readiness shape.
