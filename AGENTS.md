# Repository instructions

## Start here

- Read `AGENTS.md`, `README.md`, and `TODO.md` before changing the repository.

## Privacy

- `jason.olm` and everything under `private-data/` are private.
- Never commit, archive, copy into fixtures, expose, upload, transmit, or print email contents.
- Everything under `working/` is private and ignored.
- Treat every generated inventory, summary, and report under `working/` as private even when it contains aggregates only.
- Use no external APIs or cloud services for mail data.
- Do no AI processing of email contents without an explicit future request.
- Keep body extraction off by default.
- Keep subject, person, address, recipient, attachment name/content, calendar content, body, message HTML, and excerpt extraction off by default.
- Keep real folder names inside ignored private outputs. The local HTML report must mask them by default on every load.
- Use only synthetic fixtures in tests.
- Never place real names, addresses, subjects, folder inventories, or message excerpts in committed tests or documentation.

## Engineering

- Make the smallest coherent change.
- Use npm and the Node version in `.nvmrc`.
- Keep dependencies minimal.
- Keep Python limited to the standard-library streaming adapter; TypeScript owns normalized analysis.
- Inventory archive families from ZIP central-directory metadata only; do not open members for composition accounting.
- Preserve offset-unknown timestamps as timezone-unknown. Never append `Z` or convert them through JavaScript `Date`.
- Keep activity reporting descriptive. Do not infer relationships, life chapters, diagnoses, work periods, or emotional states.
- Do not add a database, web app, authentication, cloud deployment, Docker, CI, or analytics without an explicit request.
- Demonstrate parsing claims against the real archive.
- Do not commit unless explicitly asked.

## Validation

- Run the smallest relevant validation.
- Report exact commands and results.
- Never claim parsing, folder enumeration, archive completeness, or privacy safety unless actually verified.
- Report uncertainty instead of inventing success.
