# Mail Archive Analyzer

Mail Archive Analyzer is a local TypeScript and standard-library Python toolkit for turning private Outlook OLM and Gmail Takeout exports into reproducible, source-separated metadata, identity evidence, and masked reports. Real archives and generated analysis stay on the local machine; the repository contains code, documentation, and synthetic tests only.

> **Project status: paused/closed.** This private local archive-analysis project successfully built extraction and reconciliation tooling for Outlook, Gmail, Contacts, and iMessage data, but deeper personal-analysis work did not produce enough practical value to justify further development. The repository is retained as a private technical archive. No active roadmap is maintained.

## Current state

The retained repository contains local extraction, normalization, source reconciliation, identity evidence, aggregate analysis, masked reporting, and privacy-checked review tooling. Historical private outputs remain ignored and local. The removed personal-analysis branch is not an active or supported workflow.

See [current state](docs/current-state.md).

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

# Inventory a complete local Messages snapshot without selecting body columns
npm run mail -- imessage inventory

# Project the staged Mac Contacts VCF, match exact handles, then review exceptions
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

Start with the [documentation map](docs/index.md), then use [current state](docs/current-state.md), [commands](docs/reference/commands.md), [architecture](docs/reference/architecture.md), or [project history](docs/history/index.md).
