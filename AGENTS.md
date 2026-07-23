# Repository instructions

## Start here

- Read `AGENTS.md`, `README.md`, and `TODO.md` before changing the repository.

## Privacy

- `jason.olm` and everything under `private-data/` are private.
- Preserve Google Takeout archives under `private-data/` exactly. Inventory central directories only, stream approved Gmail MBOX headers directly from ZIP members, and never open Calendar or Contacts payloads in this phase.
- Never commit, archive, copy into fixtures, expose, upload, transmit, or print email contents.
- Everything under `working/` is private and ignored.
- Treat every generated inventory, summary, and report under `working/` as private even when it contains aggregates only.
- Use no external APIs or cloud services for mail data.
- Do no AI processing of email contents without an explicit future request.
- Keep body extraction off by default.
- Keep subject, attachment name/content, calendar content, body, message HTML, and excerpt extraction off by default. Correspondent envelope fields are allowed only through the narrow private adapter and ignored outputs.
- Keep real folder, correspondent, address, and domain values inside ignored private outputs. Local HTML reports must mask them by default on every load.
- Classify direction only from explicit addresses in ignored `private-data/mail-identities.json`; never infer ownership from frequency.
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
- Never merge correspondent identities automatically. Manual alias mappings and candidate reviews remain private and ignored.
- Preserve raw display names. Apply only NFC, trimming, or an exact reversible UTF-8/Latin-1 mojibake repair; never globally replace suspicious characters or mutate addresses.
- Identity ownership and person/address mappings require explicit private configuration. Frequency and display-name similarity are not proof.
- Sanitized review exports must use export-local opaque sequence IDs rather than address-derived digests, contain no reveal payload, and pass a private-value scan against an independent data-free HTML baseline before being described as shareable.
- Decode Base64-embedded private report payloads explicitly as UTF-8 with fatal error handling; `atob()` output is bytes, not decoded text.
- Keep Gmail and Outlook as separate sources. Exact normalized Message-ID is the only automatic overlap rule. The exact-overlap-adjusted row count subtracts confirmed pairs only and is not a canonical distinct-message count.
- Build correspondence archaeology only from existing ignored derived indexes. Treat “lost-contact candidate” as a deterministic mailbox observation, never a claim of friendship, relationship meaning, or person identity.
- Do not add a database, web app, authentication, cloud deployment, Docker, CI, or analytics without an explicit request.
- Demonstrate parsing claims against the real archive.
- Do not commit unless explicitly asked.

## Validation

- Run the smallest relevant validation.
- Report exact commands and results.
- Never claim parsing, folder enumeration, archive completeness, or privacy safety unless actually verified.
- Report uncertainty instead of inventing success.
