# Mail Archive Analyzer

This is a local, experimental Node.js and TypeScript repository for inspecting an Outlook for Mac `.olm` archive. The initial source is a private 1.67 GB export. The current milestone inventories the archive container and turns the proven time-and-folder index into a private local activity report without extracting message content.

## Status

Central-directory archive composition, counts-only folder enumeration, streaming minimal-metadata extraction, and time/folder activity analysis are implemented. The real OLM yielded 8,046 reconciled metadata rows. A self-contained private HTML report is generated locally with folder names masked by default. Subjects, people, addresses, recipients, attachment names or contents, calendar contents, bodies, message HTML, and excerpts are not extracted.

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

The raw OLM is the private source of truth. The archive-family inventory uses only ZIP central-directory names and size metadata; it does not open or decompress members. The narrow Python metadata adapter uses `zipfile` and SAX to stream only sent time and Message-ID into deterministic NDJSON. TypeScript remains responsible for normalized analysis and the local report. Timestamps are parsed lexically as recorded calendar components; values without `Z` or a real offset remain timezone-unknown and are never silently converted through JavaScript `Date`.

The current report is limited to descriptive time and folder activity plus archive-family counts and sizes. Folder names appear only in ignored private outputs and are masked by default in the HTML. Sender/domain analysis, subjects, people, addresses, attachment metadata or contents, calendar contents, bodies, message HTML, AI analysis, public reporting, and any GhostLynks export remain deferred.
