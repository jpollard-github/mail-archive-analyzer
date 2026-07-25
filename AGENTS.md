# Repository instructions

## Start here

- Read `AGENTS.md`, `README.md`, and `TODO.md` before changing the repository.

## Privacy

- `jason.olm` and everything under `private-data/` are private.
- Preserve Google Takeout archives under `private-data/` exactly. Phase 5A commands may stream the explicitly authorized Gmail message, Contacts, and Calendar payload families directly from original ZIP members; other commands remain metadata-only unless their contract says otherwise.
- Never commit, archive, copy into fixtures, expose, upload, transmit, or print email contents.
- Everything under `working/` is private and ignored.
- Treat every generated inventory, summary, and report under `working/` as private even when it contains aggregates only.
- Use no external APIs or cloud services for mail data.
- Do no AI processing of email contents without an explicit future request.
- Keep body extraction off outside the explicit Phase 5A deep-context commands.
- Phase 5A may locally extract subjects, canonical readable bodies, safe HTML-to-text, bounded excerpts, attachment names/metadata, Contacts, and Calendar records into ignored private outputs. Attachment binary content remains prohibited.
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
- Private analysis review packets are intentionally not sanitized. Build them only from an explicit profile allowlist under `working/`, include a prominent warning and per-file hashes, and never include source archives, full directed indexes, full Calendar or Contacts streams, or binary attachments.
- Classify a nominal plain body, Contact note, or Calendar description before treating it as readable text. HTML-like source values must pass through the safe converter; retain only alternate-representation lengths and digests.
- Forensically classify every failed readable representation, preserve before/after source status, and fail closed on unresolved meaningful text or active HTML-like canonical residue.
- Keep structural source parse status separate from readable-representation status for messages, Contacts, and Calendar records.
- Bounded quality samples use one opaque row identity with `selectionReasons[]`; every requested class must report qualifying, selected, unavailable, and cap-truncation accounting.
- Parse grouped vCard properties by base property and preserve group/label evidence. Normalize Calendar `mailto:` values into source-scoped address evidence without asserting ownership.
- Keep logical attachment references and physical ZIP entries as separate populations. Physical attachment entries may be inventoried from central-directory metadata but never opened, decoded, persisted separately, hashed, inspected, or executed.
- Reconcile attachment logical counts and declared bytes independently from physical ZIP counts and storage bytes; duplicate central-directory paths require occurrence-qualified physical identities.
- Signature identity evidence requires a confidence of at least `0.85` and must be bounded before quoted history and automated footers.
- Decode Base64-embedded private report payloads explicitly as UTF-8 with fatal error handling; `atob()` output is bytes, not decoded text.
- Keep Gmail and Outlook as separate sources. Exact normalized Message-ID is the only automatic overlap rule. The exact-overlap-adjusted row count subtracts confirmed pairs only and is not a canonical distinct-message count.
- Build correspondence archaeology only from existing ignored derived indexes. Treat “lost-contact candidate” as a deterministic mailbox observation, never a claim of friendship, relationship meaning, or person identity.
- Keep the generated integrity-closeout pending artifact, the create-once human decision file, and completed validation outputs separate. Never overwrite human decisions or start Phase 5B from the closeout application command.
- In Phase 5B, exact normalized address equality creates one cross-source mailbox entity, not a natural-person identity. Name-only observations remain source-scoped.
- In Phase 5B.1, only an existing explicit private human map or exact same-record Contact co-membership may form a cross-address decision candidate. Display names, name tokens, name frequency or stability, timelines, folders, labels, signatures, phones, fax values, Calendar, threads, and general activity remain corroborating-only and must stay outside the decision queue unless independent candidate-forming evidence exists.
- Treat Contact co-membership, Calendar evidence, signatures, phones, fax values, folders, labels, frequency, and noncanonical thread edges as candidate or corroborating evidence only. They cannot independently accept a cross-address person merge.
- Keep service, organization, shared, role, relay, proxy, legal, unsubscribe, generic-contact, sender-mismatch, repeated-value, footer, multi-value, contradictory-name, timeline, and self conflicts visible. Never create a transitive person cluster through weak or caution evidence.
- Phase 5B person-resolution decisions are create-once, hash-bound, private human input. Pending candidates never influence merged totals, and no accepted cross-address map exists until a later explicit human application workflow.
- Keep the correspondent atlas preview mailbox-level and source-separated. Do not infer friendship, closeness, motives, relationship endings, current contactability, or psychological meaning.
- Phase 5C.0 inventories only existing ignored derived inputs, records schema paths and aggregates without row values, and defines deterministic metrics without calculating human-question results. Keep its run state separate under `working/deep-context/human-questions/`; never add Phase 5C stages to the Phase 5A/5B run state or weaken the Phase 5B decision binding.
- In Phase 5C, exact mailboxes remain the default identity unit, existing explicit private person maps remain authoritative, and unresolved fragmentation signals can add limitations only. Source archives, attachment binaries, excerpts, evidence cards, correspondent rankings, outreach, and final human-question reports remain outside the Phase 5C.0 contract pass.
- Organize enduring tracked identity and mailbox-analysis code by semantic responsibility, not historical phase. Historical names belong only at artifact, serialized-stage, compatibility-command, or historical-document boundaries.
- Future mailbox-analysis run state and review packets must store repository-relative paths. The mailbox-analysis contract packet remains an explicit nine-entry allowlist with a fixed 2 MiB cap and must exclude the original absolute-path historical run state.
- Do not add a database, web app, authentication, cloud deployment, Docker, CI, or analytics without an explicit request.
- Demonstrate parsing claims against the real archive.
- Do not commit unless explicitly asked.

## Validation

- Run the smallest relevant validation.
- Report exact commands and results.
- Never claim parsing, folder enumeration, archive completeness, or privacy safety unless actually verified.
- Report uncertainty instead of inventing success.
