# Mail Archive Analyzer

This is a local, experimental Node.js and TypeScript repository for inspecting an Outlook for Mac `.olm` archive. The initial source is a private 1.67 GB export. The current milestone inventories the archive container and turns the proven time-and-folder index into a private local activity report without extracting message content.

This repository contains code and synthetic fixtures only. Personal archives, identity configuration, generated reports, and analysis outputs are excluded and remain local.

## Status

Central-directory archive composition, counts-only folder enumeration, envelope metadata, correspondence archaeology, and the Phase 4.7 evidence closeout are implemented. Phase 5A adds explicitly authorized local-only extraction for Outlook and Gmail subjects and canonical readable bodies, attachment metadata, Outlook and Google Contacts, and Outlook and Google Calendar. Phase 5A.2 forensically classifies failed representations, audits canonical markup residue, makes quality-class coverage explicit, separates attachment count/byte dimensions, preserves authoritative self identities, and completes a human closeout gate. Phase 5B builds exact-address mailbox entities, conservative pairwise person-resolution candidates, a create-once pending decision file, masked review report, and source-separated mailbox atlas preview from existing ignored derived data only. Phase 5B.1 limits decision candidates to existing explicit human maps or exact same-record Contact co-membership, preserves display-name fragmentation as non-decision connected-component signals, audits pairwise inflation, and adds a mailbox-first Phase 5C readiness gate. Phase 5C.0 binds that exact gate, inventories existing ignored derived schemas and aggregates, records a deterministic metric specification, and reports technical question readiness using a separate Phase 5C run state. It does not calculate human-question results, create excerpts or evidence cards, accept identity candidates, or create a private packet. Content-bearing records remain compressed under ignored `working/`; local review reports start masked. No attachment binary content is decoded, persisted, hashed, inspected, or executed, and no external service processes real data.

## Setup

Use Node.js 24.16.0 and npm: `nvm use`, `npm install`, then `npm run verify`.

## Commands

- `npm run archive:inspect -- private-data/jason.olm` prints file metadata and a small leading-byte signature without hashing or extracting the archive.
- `npm run archive:folders -- private-data/jason.olm` writes a private, counts-only `working/folder-summary.json` from ZIP entry paths.
- `npm run archive:inventory -- private-data/jason.olm` classifies every central-directory entry and writes private size/count aggregates without opening members.
- `npm run archive:metadata:probe -- private-data/jason.olm` streams a deterministic sample and prints aggregate diagnostics only.
- `npm run archive:metadata -- private-data/jason.olm` streams one message XML entry at a time into private `working/message-metadata.ndjson`.
- `npm run analyze:years` streams that NDJSON into private `working/year-summary.json`.
- `npm run analyze:activity` writes private annual, monthly, folder-lifecycle, and activity-pulse aggregates.
- `npm run report:activity` writes a self-contained private `working/mail-activity-report.html`; folder names are masked on every load until locally revealed.
- `npm run archive:correspondents:probe -- private-data/jason.olm` samples envelope schema fields and prints aggregate diagnostics only.
- `npm run archive:correspondents -- private-data/jason.olm` streams a separate private envelope index without changing the minimal metadata index.
- `npm run analyze:correspondents` writes private correspondent timelines, deterministic indicators, and manual-review candidates.
- `npm run report:correspondents` writes a self-contained private correspondent report with correspondent and folder reveal controls off by default.
- `npm run audit:correspondent-unicode` audits names, addresses, and folders and performs a capped hash-only source comparison for suspicious display names.
- `npm run normalize:correspondent-names` preserves raw display names and applies only trimming, NFC, or exact reversible mojibake repair into a separate private index.
- `npm run identities:prepare-review` creates a private, entirely unselected identity checklist for manual editing.
- `npm run identities:apply-review` validates explicit selections and creates the ignored identity configuration; it never chooses addresses.
- `npm run analyze:direction` recomputes direction from the normalized index without rereading the OLM.
- `npm run takeout:inventory -- <zip...>` inventories Takeout central directories without opening member payloads.
- `npm run gmail:probe -- <zip...>` proves the MBOX boundary/header shape through a deterministic streaming sample.
- `npm run gmail:extract -- <zip...>` streams bounded Gmail headers directly from the ZIP member into private NDJSON.
- `npm run analyze:gmail-direction`, `analyze:gmail-overlap`, and `analyze:gmail-coverage` classify Gmail direction and compare separate-source coverage.
- `npm run analyze:gmail-closeout` derives aggregate parse, warning, unknown-direction, and exact-overlap diagnostics from the existing private indexes without rereading the MBOX.
- `npm run analyze:gmail-correspondents` derives private Gmail correspondent timelines from the existing directed index.
- `npm run analyze:correspondent-sources` aligns exact normalized mailbox addresses across the existing Gmail and Outlook directed indexes; name-only keys remain source-scoped and source counts remain separate.
- `npm run report:gmail-coverage` writes a private masked local coverage report.
- `npm run report:correspondent-sources` writes a private masked, self-contained Gmail/Outlook correspondent source report.
- `npm run export:correspondent-source-review` writes a reveal-free sanitized source review after a fail-closed private-value scan.
- `npm run analyze:correspondence-archaeology` derives source-separated rankings, era comparisons, lost-contact candidates, deterministic surprises, and a private experimental GhostLynks evidence file from existing indexes only.
- `npm run report:correspondence-archaeology` writes the private masked archaeology report.
- `npm run export:correspondence-archaeology-review` writes a bounded, opaque-ID, reveal-free sanitized review after an independent fail-closed scan.
- `npm run refresh:archaeology-evidence` derives the immutable-base enrichment, bounded review artifacts, evidence/config reviews, both masked reports, and exactly eight private early-insight documents.
- `npm run report:archaeology-evidence` regenerates both HTML reports from existing corrected artifacts without rerunning evidence derivation.
- `npm run generate:deep-context-preflight` writes private metadata-only archive composition and storage estimates from existing inventories; it does not reopen archives or payloads.
- `npm run deep-context:resource-preflight` verifies recorded source metadata and local capacity without opening payloads.
- `npm run deep-context:probe` runs the eight deterministic Phase 5A format probes and hard gate.
- `npm run outlook:extract-context` and `npm run gmail:extract-context` atomically replace source-scoped message indexes, canonical content streams, and attachment-metadata streams.
- `npm run outlook:extract-contacts`, `google:extract-contacts`, `outlook:extract-calendar`, and `google:extract-calendar` build separate private source streams without merging identities or expanding recurrence rules.
- `npm run deep-context:validate-segmentation`, `deep-context:thread-evidence`, `deep-context:identity-evidence`, and `deep-context:reconcile` validate and derive non-canonical evidence from ignored local outputs.
- `npm run deep-context:quality-report` writes the masked, stratified local quality review; `npm run deep-context:quality-packet` exports only the allowlisted `deep-extraction-quality` profile.
- `npm run deep-context:integrity-packet` exports the bounded `deep-context-integrity` corrective-review profile. It excludes full message, Contact, Calendar, attachment, thread, and identity streams.
- `npm run deep-context:integrity-audit` writes the failed-representation and canonical-markup-residue audits.
- `npm run deep-context:integrity-closeout` writes the read-only pending human decision artifact and masked report; it does not authorize Phase 5B.
- `npm run deep-context:integrity-closeout-packet` exports the bounded `deep-context-integrity-closeout` profile with hashes, caps, and full-stream exclusions.
- `npm run deep-context:prepare-integrity-decisions` creates the private 28-item human decision template once and refuses to overwrite it.
- `npm run deep-context:apply-integrity-decisions` validates human decisions, safety acknowledgements, current evidence fingerprints, and every packet payload, then writes separate masked completion outputs without starting Phase 5B.
- `npm run phase5b:entry-gate` verifies the completed Phase 5A human closeout without changing data.
- `npm run phase5b:self-identities -- --confirmed-address <address>` records explicitly confirmed self-identity additions and their derived-stream impact without reopening source archives.
- `npm run phase5b:mailbox-entities`, `phase5b:person-candidates`, `phase5b:reconcile`, `phase5b:report`, and `phase5b:atlas` build the private exact-mailbox evidence model, pairwise candidates, safety gate, masked review, and source-separated atlas preview.
- `npm run phase5b:candidate-quality -- --force` safely supersedes only the hash-verified untouched 189-row template, regenerates independently formed candidates, writes the candidate-inflation audit, and moves same-name signals into non-decision connected components.
- `npm run phase5b:prepare-decisions` creates the hash-bound private candidate decision file once; every decision starts pending.
- `npm run phase5b:mailbox-first` writes the mailbox-first Phase 5C completion gate without accepting candidates, creating person totals, or starting Phase 5C. Run it before preparing the replacement decision template so the template binds the completed run state.
- `npm run phase5b:packet` exports the bounded `phase5b-person-resolution` private packet without the complete address lookup, human decision contents, source streams, or attachment bytes.
- `npm run phase5c:entry-gate` validates the exact Phase 5B.1 completion fields, artifact hashes, aggregate counts, run-state hash, and decision binding without changing Phase 5B.
- `npm run phase5c:input-contract` inventories existing derived schemas and aggregates and writes the Phase 5C.0 metric/readiness contract. It is idempotent for matching inputs and has no `--force` mode.
- `npm run test:phase5c` runs fictional-only tests for the entry contract, separate run state, schema inventory, readiness boundaries, and metric rules.
- `npm run export:private-analysis-review -- --profile phase4` writes an explicitly private, not-sanitized, compressed and size-capped bounded review ZIP under `working/review-packets/`. Use `--allow-oversize` only as an explicit override.
- `npm run people:validate-map` validates a manual private person/address map and prepares non-binding candidates.
- `npm run analyze:people` runs only after a real person map and identity configuration validate.
- `npm run export:sanitized-review` creates a masked, reveal-free review directory after a fail-closed privacy scan.
- `npm run mail:report -- private-data/jason.olm` refreshes the inventory, activity summary, and report without rerunning message extraction.
- `npm run verify:fast` runs lint and strict TypeScript checks.
- `npm run verify` also runs synthetic-fixture tests.
- `npm run zip:repo-review` makes a privacy-checked source review ZIP under ignored `repo-reviews/`.

## Repository map

- `private-data/`: ignored local source archives; never commit or export.
- `src/cli/`: safe archive inspection, activity analysis, and report entry points.
- `src/lib/`: reusable archive-inspection, lexical date, analysis, and report logic.
- `src/model/`: future normalized, metadata-only mail model.
- `scripts/`: privacy-checked repository-review export plus a narrow Python standard-library OLM adapter.
- `tests/`: synthetic fixtures only.
- `working/`: ignored private generated data, created only when needed.

## Privacy boundary and data layers

The real archive and every generated inventory, normalized record, or report remain local and ignored. Real email contents, addresses, subjects, folder inventories, attachment names, Contacts, and Calendar values never belong in commits, synthetic fixtures, repository-review ZIPs, external APIs, cloud services, or remote AI tools. Phase 5A body access is explicitly local and limited to the deep-context commands.

The raw OLM is the private source of truth. The archive-family inventory uses only ZIP central-directory names and size metadata. Narrow Python adapters use `zipfile` and SAX to stream minimal timestamp/Message-ID metadata or envelope mailboxes one member at a time, with external XML entities disabled. TypeScript remains responsible for normalized analysis and local reports. Timestamps are parsed lexically as recorded calendar components; values without `Z` or a real offset remain timezone-unknown and are never silently converted through JavaScript `Date`.

Direction is classified only from addresses explicitly placed in ignored `private-data/mail-identities.json`; without that file it remains `unknown`. The private report states whether explicit identities are configured. Fictional configuration formats are provided in the committed `.example.json` files. Alias candidates are review suggestions only, and distinct addresses are never automatically merged.

Display-name Unicode is audited rather than globally replaced. Raw values are retained in the private normalized index. Automatic mojibake repair requires an exact Latin-1/UTF-8 round trip and fewer known markers; legitimate accents and a lone `Å` are left alone. NFKC is diagnostic only. Identity ownership and person/address mappings are manual decisions.

The private correspondent report encodes reveal-only JSON as UTF-8 Base64 and decodes it with a fatal UTF-8 `TextDecoder` in the browser. A prior binary-string `atob()` decode corrupted non-ASCII reveal labels at display time; the audited source values and normalized index did not require character replacement and were not mutated.

The reports remain descriptive. Private names, addresses, domains, folders, labels, subjects, bodies, Contacts, Calendar values, and attachment metadata appear only in ignored outputs and start masked where rendered. Original source archives remain immutable. Gmail and Outlook remain separate; exact normalized Message-ID is the only automatic cross-source overlap rule. Phase 5A.1 corrects body representation, grouped vCards, Calendar anomaly accounting, attachment references, segmentation, and weak thread evidence, but still creates only evidence and unselected self candidates—not canonical conversations or people. Person mapping, friend classification, life-category analysis, sentiment or psychological interpretation, attachment-content extraction, and cloud/AI processing remain deferred to an explicitly authorized later phase.

User-authored folders and Gmail labels are strong semantic evidence, but neither proves relationship quality nor guarantees complete category coverage. The reproducible bulk heuristic is a review indicator, not a human-versus-automated classifier. Mailbox fragments require explicit person mapping before person-level conclusions. Private review packets retain real private data and are fundamentally different from reveal-free sanitized exports.

Phase 5B preserves the distinction between a mailbox and a natural person. Exact normalized address equality may align the same mailbox across sources, but cross-address person candidates remain pairwise, unaccepted, and visibly qualified by contradictions and service/shared-mailbox risks. The atlas preview ranks mailbox observations only; it never uses pending candidates as accepted people or calculates merged person totals.

Exact compatible display names, timeline compatibility, shared folders or labels, name frequency or stability, signature, phone, fax, Calendar, thread, and general activity evidence are corroborating-only. Same-name observations are preserved as bounded connected-component alias signals rather than pairwise decision cliques. Mailbox-first readiness permits a later mailbox-level analysis with explicit fragmentation warnings; person-resolved readiness remains false until a separate human decision-application workflow exists.
