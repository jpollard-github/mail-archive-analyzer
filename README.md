# Mail Archive Analyzer

This is a local, experimental Node.js and TypeScript repository for inspecting an Outlook for Mac `.olm` archive. The initial source is a private 1.67 GB export. The current milestone inventories the archive container and turns the proven time-and-folder index into a private local activity report without extracting message content.

This repository contains code and synthetic fixtures only. Personal archives, identity configuration, generated reports, and analysis outputs are excluded and remain local.

## Status

Central-directory archive composition, counts-only folder enumeration, minimal time metadata, and time/folder activity analysis are implemented. A separate streaming envelope pass extracts private sender and recipient metadata into 8,046 reconciled Outlook rows. The Gmail Takeout bridge inventories original ZIP parts, streams bounded MBOX headers directly from a ZIP member, reuses the same configured identities, and compares sources using exact normalized Message-ID only. A source-aware correspondent bridge derives Gmail timelines and aligns only exact normalized mailbox addresses with Outlook while keeping source counts separate. The correspondence archaeology phase uses those existing ignored indexes to rank mailbox observations, describe 2016–2019, identify deterministic lost-contact candidates, and produce private GhostLynks evidence without rereading either archive. Reports mask correspondents, folders, and Gmail labels by default. Subjects, attachment names or contents, Calendar or Contacts payloads, bodies, message HTML, and excerpts are not extracted.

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

The real archive and every generated inventory, normalized record, or report remain local and ignored. No email contents, addresses, subjects, folder inventories, or attachment names belong in commits, fixtures, review ZIPs, external APIs, cloud services, or AI tools. Body extraction is out of scope.

The raw OLM is the private source of truth. The archive-family inventory uses only ZIP central-directory names and size metadata. Narrow Python adapters use `zipfile` and SAX to stream minimal timestamp/Message-ID metadata or envelope mailboxes one member at a time, with external XML entities disabled. TypeScript remains responsible for normalized analysis and local reports. Timestamps are parsed lexically as recorded calendar components; values without `Z` or a real offset remain timezone-unknown and are never silently converted through JavaScript `Date`.

Direction is classified only from addresses explicitly placed in ignored `private-data/mail-identities.json`; without that file it remains `unknown`. The private report states whether explicit identities are configured. Fictional configuration formats are provided in the committed `.example.json` files. Alias candidates are review suggestions only, and distinct addresses are never automatically merged.

Display-name Unicode is audited rather than globally replaced. Raw values are retained in the private normalized index. Automatic mojibake repair requires an exact Latin-1/UTF-8 round trip and fewer known markers; legitimate accents and a lone `Å` are left alone. NFKC is diagnostic only. Identity ownership and person/address mappings are manual decisions.

The private correspondent report encodes reveal-only JSON as UTF-8 Base64 and decodes it with a fatal UTF-8 `TextDecoder` in the browser. A prior binary-string `atob()` decode corrupted non-ASCII reveal labels at display time; the audited source values and normalized index did not require character replacement and were not mutated.

The reports remain descriptive: archive composition, time/folder activity, correspondent observations, cross-source coverage, and correspondence archaeology. Private names, addresses, domains, folder names, and Gmail labels appear only in ignored outputs and start masked. Private correspondent masks are pseudonymous local identifiers. Bounded sanitized reviews replace them with export-local opaque sequence IDs, remove detailed per-mailbox monthly histories and reveal payloads, and may renumber IDs when their input snapshot changes. Original Takeout ZIPs remain immutable source artifacts. Gmail and Outlook remain separate. Exact normalized address alignment identifies a mailbox address, not a person, and source counts are not presented as a canonical unique-message total. The adjusted message-row count subtracts only confirmed exact Message-ID pairs; unmatched rows may still overlap. The GhostLynks candidate file is private experimental evidence for future manual mapping, not an import schema or inferred relationship map. Google Calendar and Contacts payload adapters, canonical linking, subject vocabulary, attachment content, message-body analysis, sentiment or psychological interpretation, automatic person matching, and cloud/AI processing remain deferred.
