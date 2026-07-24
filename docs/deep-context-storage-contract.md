# Deep-context storage contract

Deep-context work must preserve the original OLM and Google Takeout archives unchanged. Existing ZIP central-directory inventories may be used for composition and storage planning without opening archive members.

Private source archives remain under `private-data/`. Private normalized or derived records remain under ignored `working/`; large replaceable intermediates may be regenerated, but provenance summaries and review decisions should be retained. No archive, extracted payload, private derived record, or private report may be committed, uploaded, or included in a source-review export.

Phase 5A has explicit authorization for local-only access to message bodies, Contacts, and Calendar payloads. The resource preflight remains metadata-only. Source adapters stream only their named family, keep real outputs ignored, and never send real data to an external service. Storage estimates distinguish preserved compressed archive bytes from metadata-derived upper bounds; reconciliation separately records measured derived-stream sizes.

Before any future deep extraction, record available archive size and modification metadata, confirm free space against the expanded upper bound plus working headroom, keep permissions private, and document which intermediates are durable versus reproducible. Source archives are immutable inputs; derived artifacts must identify their source inventories and whether any payload was read.

## Canonical content storage

Store a compact message metadata/index record and exactly one canonical readable body representation. Authored, quoted, signature, and footer segments must be offset ranges into that canonical text, not duplicate strings. Record the representation source as `plain`, `html-to-text`, or `empty`, plus warnings and conversion metadata. Alternate representations may retain digests and lengths, but not duplicate full text. Prefer compressed NDJSON for content-bearing streams.

## Attachment boundary

Phase 5A may stream past encoded MIME payload bytes only to find boundaries and count bytes. It must not decode attachment bodies, persist or hash attachment bytes, inspect binary contents, or execute embedded content. For OLM attachments, prefer ZIP metadata and message references without opening binary attachment entries.

## Review packet boundary

Full deep-context indexes are never part of a default review packet. Every future packet profile must enforce a row cap, byte cap, excerpt cap, explicit selection reason, and exclusion of unrelated messages. It must declare `containsAllMessages: false` and `containsFullBodies: false` unless the user explicitly requests a one-off override.
