# Mail Archive Analyzer

Mail Archive Analyzer is a local TypeScript and standard-library Python toolkit for turning private Outlook OLM and Gmail Takeout exports into reproducible, source-separated metadata, identity evidence, and masked reports. Real archives and generated analysis stay on the local machine; the repository contains code, documentation, and synthetic tests only.

## Current state

The extraction and evidence foundation is complete, semantic identity and mailbox-analysis modules are in place, and the mailbox-analysis input contract is complete. The first deterministic question, “Who did I correspond with most?”, now has a reviewed Question 1-only correction overlay, concise integrated answer, and detailed source-specific appendices under ignored private output. No global cross-address person map has been accepted, and unresolved alias signals remain limitations rather than automatic decisions. Questions 2–3 remain the next intended analyses.

See [current state](docs/current-state.md) and the [human questions charter](docs/questions.md).

## Privacy boundary

- `private-data/` and `working/` are ignored and private.
- Real names, addresses, subjects, folders, labels, message text, Contacts, Calendar values, and attachment metadata never belong in tracked files or synthetic fixtures.
- Source archives and attachment binaries are never uploaded or sent to external services. Attachment binaries are never opened.
- Commands that read source archives or write private outputs are labeled in the [command reference](docs/reference/commands.md).

The full non-negotiable rules are in [privacy and data handling](docs/reference/privacy-and-data.md).

## Setup

```sh
nvm use
npm install
npm run verify
```

## Primary workflows

```sh
# Discover commands and inspect one command’s safety metadata
npm run mail -- help
npm run mail -- help archive inventory

# Inspect or inventory a local archive
npm run mail -- archive inspect <archive-path>
npm run mail -- archive inventory <archive-path>

# Build reports from their documented existing inputs
npm run mail -- report activity
npm run mail -- report correspondents

# Answer the completed first deterministic mailbox question
npm run mail -- questions corresponded-most

# Record private human context without reading archive data
npm run mail -- context interview

# Inventory a complete local Messages snapshot without selecting body columns
npm run mail -- imessage inventory

# Extract Mac Contacts, match exact iMessage handles, then review exceptions
npm run mail -- contacts macos extract
npm run mail -- imessage match-contacts
npm run mail -- imessage review-handles

# Export an explicitly selected private review profile
npm run mail -- review private-analysis --profile <profile>

# Validate code or create a privacy-checked source-review ZIP
npm run verify
npm run zip:repo-review
```

Commands marked `internal` or `historical` are retained for reproducibility, not normal daily use. Review their detailed inputs before running them.

## Repository map

- `src/identity/`: mailbox identity, candidates, reconciliation, and decisions.
- `src/analysis/`: correspondent-atlas and mailbox-analysis contract logic.
- `src/reporting/`: masked private report rendering.
- `src/cli/`: the command catalog, dispatcher, and existing focused entry points.
- `scripts/`: narrow standard-library Python adapters, the human-context interview, and repository-review tooling.
- `tests/`: synthetic fixtures and privacy/contract tests only.
- `docs/`: current guidance, workflows, references, and clearly separated history.
- `private-data/`: ignored private source archives and configuration.
- `working/`: ignored private derived data and reports.

Start with the [documentation map](docs/index.md), then use [current state](docs/current-state.md), [questions](docs/questions.md), [commands](docs/reference/commands.md), [architecture](docs/reference/architecture.md), or [project history](docs/history/index.md).
