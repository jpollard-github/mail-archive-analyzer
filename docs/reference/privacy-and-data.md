# Privacy and data-handling contract

This is the detailed reference behind the immediate rules in `AGENTS.md`.

## Data locations

- `private-data/` contains immutable source archives and explicit private identity/person configuration.
- `working/` contains ignored private inventories, normalized streams, reports, run state, decisions, and review packets.
- Tracked source, tests, fixtures, and documentation contain fictional values only.
- Generated aggregates remain private even when they contain no obvious row values.

## Source access

- Archive-family composition uses ZIP central-directory metadata only and does not open members.
- Only explicitly selected source-stage commands may stream authorized message, Contact, or Calendar payload families.
- Body extraction stays off outside those explicitly authorized local source stages.
- Source archives are never rewritten.
- Attachment binaries are never opened, decoded, persisted separately, hashed, inspected, or executed.
- Logical attachment references and physical ZIP entries remain separate populations; duplicate physical paths use occurrence-qualified identities.

## Readable representations

- Structural source parsing and readable-representation status remain separate.
- Nominal plain text, Contact notes, and Calendar descriptions are classified before use.
- HTML-like values pass through the safe converter; unresolved meaningful text and active canonical markup fail closed.
- Offset-unknown timestamps remain timezone-unknown and are never converted through JavaScript `Date`.
- Bounded samples use one opaque row identity with `selectionReasons[]` and explicit qualifying, selected, unavailable, and truncation counts.
- Grouped vCard properties are parsed by base property with group/label evidence preserved.
- Calendar `mailto:` values become source-scoped address evidence and never assert ownership.
- Signature identity evidence requires confidence of at least `0.85` and remains bounded before quoted history and automated footers.

## Identities and sources

- Ownership comes only from explicit ignored self-identity configuration.
- Exact normalized address equality aligns one mailbox across sources; it does not identify a natural person.
- Cross-address mappings require explicit private human configuration.
- Display names, frequency, folders, labels, signatures, phones, Calendar evidence, threads, and activity do not independently prove identity.
- Candidate-forming and corroborating evidence remain separate. Pending candidates and alias signals never influence merged totals.
- Contact co-membership, Calendar observations, signatures, phones, fax values, folders, labels, frequency, noncanonical threads, and general activity cannot independently accept a cross-address merge.
- Gmail and Outlook stay source-separated. Exact normalized Message-ID is the only automatic overlap rule, and adjusted row counts are not canonical distinct-message counts.
- Raw display names are preserved. Only NFC, trimming, or exact reversible UTF-8/Latin-1 mojibake repair is allowed.

## Reports and exports

- Local private reports start masked on every load.
- Base64 report payloads are decoded explicitly as UTF-8 with fatal error handling.
- Sanitized exports use export-local opaque IDs, omit reveal payloads, and pass a private-value scan against an independent data-free baseline.
- Private analysis packets are intentionally not sanitized. They require explicit profile allowlists, warnings, hashes, size caps, and exclusions for source archives, full directed/content streams, full Contact/Calendar streams, private lookups, and attachment bytes.
- The mailbox-analysis contract packet is exactly allowlisted, capped at 2 MiB, and excludes the historical absolute-path run state.
- Repository-review ZIPs exclude private and generated data.

## Interpretation

- Activity reporting is descriptive.
- Mailbox evidence does not establish friendship, closeness, motives, relationship endings, diagnoses, treatment, work periods, moves, mood, or psychological meaning.
- “Lost-contact candidate” and similar labels are deterministic archive observations, not claims about a person or relationship.
- Thread evidence remains noncanonical unless an explicit future contract proves otherwise.

## Artifact integrity

- Human decision files are create-once, hash-bound private input.
- Generated pending artifacts, human decisions, completion artifacts, and run state remain separate.
- Logical attachment counts and declared bytes reconcile independently from physical ZIP counts and storage bytes.
- Historical filenames, serialized fields, stage IDs, decisions, and completion hashes are wire contracts and are not rewritten for naming consistency.
- Future persisted paths are repository-relative and reject traversal or symbolic links.
