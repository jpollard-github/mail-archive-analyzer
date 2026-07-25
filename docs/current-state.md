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
- completion, decision-binding, input-contract, and run-state artifacts.

These outputs remain under `working/`. Source archives and private configuration remain under `private-data/`. Neither directory belongs in repository-review ZIPs.

## Identity state

- Exact normalized mailbox equality is the default cross-source alignment method.
- No accepted cross-address person map exists.
- The current independent candidate queue contains zero rows; there is nothing to review or accept.
- Ninety-one alias-signal groups remain unresolved fragmentation limitations. They do not create candidates, people, or merged totals.
- Gmail and Outlook remain separate sources.

## Analysis readiness

The mailbox-analysis input contract is complete. Exact-mailbox analysis is ready for the first deterministic questions:

1. correspondence volume and sustained reciprocity;
2. observable fades, gaps, cliffs, and revivals, with archive-boundary cautions;
3. Gmail changes from 2016 through 2019 using available mailbox, year, label, and direction evidence.

Real human-question analysis has not started. Questions involving causal “why,” authored-text interpretation, canonical conversations, mood, health, relationships, or life events remain limited and require explicit safeguards. See the [questions charter](questions.md).

## What to run

Use `npm run mail -- help` for operational commands. Normal workflows are clearly separated from `internal` and `historical` stages in the [command reference](reference/commands.md). Use `npm run verify` for repository validation.
