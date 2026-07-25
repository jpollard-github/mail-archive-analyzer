# Getting started

## Setup and validation

```sh
nvm use
npm install
npm run verify
```

The repository uses Node and npm versions declared by `.nvmrc` and `package.json`. Python is limited to standard-library streaming adapters.

## Discover commands safely

```sh
npm run mail -- help
npm run mail -- help <group> <command>
```

The detailed view states required inputs, principal outputs, source-archive access, private-output writes, rerun policy, and whether a command is normal, internal, or historical.

Do not infer that a command is safe to run merely because it exists. Source-reading extraction stages and create-once decision workflows are retained for reproducibility. Review the [command reference](../reference/commands.md), [privacy contract](../reference/privacy-and-data.md), and relevant focused document first.

## Repository checks

```sh
npm run verify:fast
npm test
npm run test:python
npm run verify
npm run zip:repo-review
```

The repository-review ZIP contains tracked source and documentation only. It excludes `private-data/`, `working/`, private review packets, source archives, and generated reports.
