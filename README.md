# Mail Archive Analyzer

This is a local, experimental Node.js and TypeScript repository for inspecting an Outlook for Mac `.olm` archive. The initial source is a private 1.67 GB export. The current milestone is to inventory that file, determine whether it can be inspected locally, and prove reliable folder and message counting before doing any content analysis.

## Status

Archive inventory and counts-only folder enumeration are implemented. The real OLM was proven to be a ZIP container whose central-directory paths reliably encode account/folder hierarchy and one `message_NNNNN.xml` entry per message. Message XML and attachments are not opened by the folder command.

## Setup

Use Node.js 24.16.0 and npm: `nvm use`, `npm install`, then `npm run verify`.

## Commands

- `npm run archive:inspect -- private-data/jason.olm` prints file metadata and a small leading-byte signature without hashing or extracting the archive.
- `npm run archive:folders -- private-data/jason.olm` writes a private, counts-only `working/folder-summary.json` from ZIP entry paths.
- `npm run verify:fast` runs lint and strict TypeScript checks.
- `npm run verify` also runs synthetic-fixture tests.
- `npm run zip:repo-review` makes a privacy-checked source review ZIP under ignored `repo-reviews/`.

## Repository map

- `private-data/`: ignored local source archives; never commit or export.
- `src/cli/`: safe archive inventory and future folder-summary entry points.
- `src/lib/`: reusable archive-inspection logic.
- `src/model/`: future normalized, metadata-only mail model.
- `scripts/`: privacy-checked repository-review export.
- `tests/`: synthetic fixtures only.
- `working/`: ignored private generated data, created only when needed.

## Privacy boundary and data layers

The real archive and every generated inventory, normalized record, or report remain local and ignored. No email contents, addresses, subjects, folder inventories, or attachment names belong in commits, fixtures, review ZIPs, external APIs, cloud services, or AI tools. Body extraction is out of scope.

The raw OLM is the private source of truth. A future proven parser may expose parser-specific records, which can then be mapped into the format-neutral `MailRecord` model. Only after that boundary is reliable should deterministic JSON or NDJSON feed derived counts and reports. This separation will insulate later analyses from Outlook's archive format.

The first goal is counts and folder enumeration, not content analysis. Later local work might examine volume by time or folder, correspondent and domain timelines, unusual activity periods, subject vocabulary, attachment history, recurring correspondence, dormant relationships, or a local searchable report. A privacy-safe timeline might eventually feed GhostLynks, but none of that is part of this milestone.
