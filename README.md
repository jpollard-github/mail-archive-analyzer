# Mail Archive Analyzer

This is a local, experimental Node.js and TypeScript repository for inspecting an Outlook for Mac `.olm` archive. The initial source is a private 1.67 GB export. The current milestone proves folder counting and a minimal, metadata-only time index without extracting message content.

## Status

Archive inventory, counts-only folder enumeration, streaming minimal-metadata extraction, and year aggregation are implemented. The real OLM yielded 8,046 reconciled metadata rows. Subjects, people, addresses, recipients, attachments, bodies, HTML, and excerpts are not extracted.

## Setup

Use Node.js 24.16.0 and npm: `nvm use`, `npm install`, then `npm run verify`.

## Commands

- `npm run archive:inspect -- private-data/jason.olm` prints file metadata and a small leading-byte signature without hashing or extracting the archive.
- `npm run archive:folders -- private-data/jason.olm` writes a private, counts-only `working/folder-summary.json` from ZIP entry paths.
- `npm run archive:metadata:probe -- private-data/jason.olm` streams a deterministic sample and prints aggregate diagnostics only.
- `npm run archive:metadata -- private-data/jason.olm` streams one message XML entry at a time into private `working/message-metadata.ndjson`.
- `npm run analyze:years` streams that NDJSON into private `working/year-summary.json`.
- `npm run verify:fast` runs lint and strict TypeScript checks.
- `npm run verify` also runs synthetic-fixture tests.
- `npm run zip:repo-review` makes a privacy-checked source review ZIP under ignored `repo-reviews/`.

## Repository map

- `private-data/`: ignored local source archives; never commit or export.
- `src/cli/`: safe archive inventory and future folder-summary entry points.
- `src/lib/`: reusable archive-inspection logic.
- `src/model/`: future normalized, metadata-only mail model.
- `scripts/`: privacy-checked repository-review export plus a narrow Python standard-library OLM adapter.
- `tests/`: synthetic fixtures only.
- `working/`: ignored private generated data, created only when needed.

## Privacy boundary and data layers

The real archive and every generated inventory, normalized record, or report remain local and ignored. No email contents, addresses, subjects, folder inventories, or attachment names belong in commits, fixtures, review ZIPs, external APIs, cloud services, or AI tools. Body extraction is out of scope.

The raw OLM is the private source of truth. The narrow Python adapter uses `zipfile` and SAX to stream only sent time and Message-ID into deterministic NDJSON. TypeScript remains responsible for normalized analysis. Timestamps are preserved verbatim after trimming; values without `Z` or a real offset remain timezone-unknown and are never silently converted through JavaScript `Date`.

The current analysis is limited to message counts by year and folder. Later local work might examine correspondent and domain timelines, unusual activity periods, subject vocabulary, attachment history, recurring correspondence, dormant relationships, or a local searchable report. Those content-adjacent phases, AI analysis, public reporting, and any GhostLynks export remain deferred.
