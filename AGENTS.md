# Repository instructions

## Start here

- Read `AGENTS.md`, `README.md`, and `TODO.md` before changing the repository.
- Use `docs/index.md` to distinguish current guidance from historical records.
- Treat `docs/reference/privacy-and-data.md` as the detailed data-handling contract.

## Non-negotiable privacy

- `jason.olm`, everything under `private-data/`, and everything under `working/` are private.
- Never commit, archive into source-review ZIPs, copy into fixtures, expose, upload, transmit, or print real mail content or private identifiers.
- Use no external APIs, cloud services, or remote AI processing for mail data.
- Use only fictional synthetic fixtures in tracked tests and documentation.
- Do not read source archives, message-content streams, Contacts, Calendar records, or attachment metadata unless the current user request explicitly authorizes that exact operation.
- Never open, decode, persist separately, hash, inspect, execute, or transmit attachment binary content.
- Keep private HTML reports masked by default on every load.
- Direction and ownership come only from explicit ignored configuration; never infer them from frequency or display-name similarity.

## Identity and interpretation

- Exact normalized address equality identifies one mailbox across sources, not a natural person.
- Never merge correspondents automatically. Cross-address ownership or person mappings require explicit private human configuration.
- Candidate and alias evidence never becomes an accepted mapping by itself. Keep service, organization, shared, role, relay, proxy, legal, unsubscribe, generic-contact, sender-mismatch, repeated-value, footer, multi-value, contradictory-name, timeline, and self cautions visible.
- Preserve raw display names. Apply only NFC, trimming, or exact reversible UTF-8/Latin-1 mojibake repair; never globally replace suspicious characters or mutate addresses.
- Keep Gmail and Outlook source observations separate. Exact normalized Message-ID is the only automatic overlap rule.
- Keep reporting descriptive. Do not infer friendship, relationship meaning, motives, diagnoses, treatment, work periods, life chapters, or emotional states from mailbox evidence alone.

## Engineering and artifacts

- Make the smallest coherent change and keep dependencies minimal.
- Use npm and the Node version in `.nvmrc`; keep Python limited to the standard-library streaming adapters.
- Inventory archive families from ZIP central-directory metadata only.
- Preserve offset-unknown timestamps as timezone-unknown; never append `Z` or convert them through JavaScript `Date`.
- Keep structural source-parse status separate from readable-representation status.
- Preserve logical attachment references and physical ZIP entries as separate populations.
- Never rewrite immutable ignored completion artifacts, historical wire fields, stage IDs, create-once human decisions, or hash bindings merely to modernize vocabulary.
- Future persisted run-state and packet paths must be repository-relative.
- Do not add a database, web application, authentication, cloud deployment, Docker, CI, analytics, or external integration without an explicit request.
- Do not commit unless explicitly asked.

Focused technical contracts live in:

- `docs/reference/privacy-and-data.md`
- `docs/reference/storage-contract.md`
- `docs/reference/message-content.md`
- `docs/reference/contacts-calendar.md`
- `docs/reference/attachments.md`
- `docs/reference/run-state.md`
- `docs/concepts/domain-language.md`

## Validation

- Run the smallest relevant validation, then the full required checks for the task.
- Report exact commands and results.
- Never claim parsing, completeness, privacy safety, or archive coverage unless actually verified.
- Report uncertainty instead of inventing success.
