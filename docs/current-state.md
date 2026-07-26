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
- a private complete public-field macOS Contacts export, preservation cross-check, exact handle index, and iMessage match result under `working/context/`.

These outputs remain under `working/`. Source archives and private configuration remain under `private-data/`. Neither directory belongs in repository-review ZIPs.

## Identity state

- Exact normalized mailbox equality is the default cross-source alignment method.
- No accepted cross-address person map exists.
- The current independent candidate queue contains zero rows; there is nothing to review or accept.
- Ninety-one alias-signal groups remain unresolved fragmentation limitations. They do not create candidates, people, or merged totals.
- Gmail and Outlook remain separate sources.

## Analysis readiness

The mailbox-analysis input contract is complete. Question 1 now has six rankings in integrated, Outlook-only, and Gmail-only views, plus a concise reviewed answer, masked appendices, and bounded private packet under `working/`. Four explicit human-reviewed merges apply only inside this answer; no global person map or mailbox-entity artifact was changed.

The next deterministic questions are:

1. observable fades, gaps, cliffs, and revivals, with archive-boundary cautions;
2. Gmail changes from 2016 through 2019 using available mailbox, year, label, and direction evidence.

Questions involving causal “why,” authored-text interpretation, canonical conversations, mood, health, relationships, or life events remain limited and require explicit safeguards. See the [questions charter](questions.md).

## iMessage inventory boundary

The local inventory exists and the current snapshot’s observed message dates span 2018–2026. It proves before/after SHA-256 stability for the database, WAL, and SHM while producing ignored outputs under `working/context/`. It does not establish person identity, iCloud completeness, deletion, or recoverability. The inventory itself does not map handles, and message-body import has not begun; attachment filenames are used only transiently for local presence and size checks, attachment contents are not opened, and names or paths are not persisted.

## macOS Contacts and iMessage identity

Mac Contacts is now the primary iMessage identity source. The local extractor preserves every readable public Contacts.framework field, unified and raw views, containers/groups, private images and vCards, plus structural manifests for the staged VCF, `.abbu`, and raw AddressBook preservation inputs. The preservation views are not double-counted.

Exact normalized phone or email equality automatically identifies one unified Mac Contact card when the match is unique. Collisions and unmatched values remain exceptions; existing manual decisions take precedence. This does not prove relationship meaning, current ownership, or ownership at every historical date. Outlook/Gmail Contact matching is deliberately deferred. The workflow reads no message bodies or attachment data, performs no recovery, and makes no relationship interpretation.

## What to run

Use `npm run mail -- help` for operational commands. Normal workflows are clearly separated from `internal` and `historical` stages in the [command reference](reference/commands.md). Use `npm run verify` for repository validation.
