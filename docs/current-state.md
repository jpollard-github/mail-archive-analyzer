# Current state

## What the project does now

The repository can inventory Outlook OLM and Gmail Takeout sources, build normalized source-separated metadata and correspondent observations, preserve bounded local message/Contact/Calendar evidence, model exact mailbox identities, and render private masked or explicitly sanitized reviews. The tracked implementation is organized by semantic identity, analysis, contract, and reporting responsibilities.

## Data and outputs that exist

Private ignored outputs include:

- archive-family and folder inventories;
- Outlook and Gmail metadata and directed correspondent streams;
- activity, coverage, overlap, correspondent, and archaeology summaries;
- bounded message, Contact, Calendar, thread, identity, and quality evidence;
- exact-address mailbox entities and source-separated atlas observations;
- masked HTML reports and explicitly allowlisted private review packets;
- completion, decision-binding, input-contract, and run-state artifacts;
- a read-only iMessage snapshot inventory and summary under `working/context/`.
- a private VCF-derived macOS Contacts stream, preservation cross-check, exact handle index, and iMessage match result under `working/context/`.
- historical ignored outputs from completed or removed experiments.

These outputs remain under `working/`. Source archives and private configuration remain under `private-data/`. Neither directory belongs in repository-review ZIPs.

## Identity state

- Exact normalized mailbox equality is the default cross-source alignment method.
- No accepted cross-address person map exists.
- The current independent candidate queue contains zero rows; there is nothing to review or accept.
- Ninety-one alias-signal groups remain unresolved fragmentation limitations. They do not create candidates, people, or merged totals.
- Gmail and Outlook remain separate sources.

## Project status

The project is paused/closed and has no active roadmap. The retained code supports local technical extraction, reconciliation, aggregate analysis, and privacy-checked review. Historical ignored analyses may remain on the local machine, but person-specific analytical commands and tracked documentation have been removed.

## iMessage inventory boundary

The local inventory proves before/after SHA-256 stability for the database, WAL, and SHM while producing ignored outputs under `working/context/`. It does not establish person identity, iCloud completeness, deletion, or recoverability. The inventory itself does not map handles or select message bodies. Attachment filenames are used only transiently by inventory presence checks, attachment contents are not opened, and names or paths are not persisted.

## macOS Contacts and iMessage identity

The staged all-contacts VCF is the canonical Mac Contacts source for the current iMessage closeout. The local extractor creates one semantic record per card while retaining every raw property, grouped label, private embedded image, source/card hash, and structural manifest for the overlapping `.abbu` and raw AddressBook preservation inputs. Contacts.framework is optional enrichment and is not required for matching.

Exact normalized phone or email equality automatically identifies one canonical vCard Contact card when the match is unique. Collisions and unmatched values remain exceptions; existing manual decisions take precedence. Provenance and governance make the source and matching rule explicit. This does not prove relationship meaning, current ownership, or ownership at every historical date. The workflow reads no message bodies or attachment data, performs no recovery, and makes no relationship interpretation.

## What to run

Use `npm run mail -- help` for operational commands. Normal workflows are clearly separated from `internal` and `historical` stages in the [command reference](reference/commands.md). Use `npm run verify` for repository validation.
