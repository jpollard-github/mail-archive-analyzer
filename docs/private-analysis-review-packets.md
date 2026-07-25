# Private analysis review packets

Private analysis review packets make a bounded set of existing derived evidence easier to review without copying the entire ignored `working/` directory. They are intentionally **not sanitized** and may contain real identities plus user-authored folder and label names.

Generate the Phase 4 profile only after its derived artifacts exist:

```sh
npm run export:private-analysis-review -- --profile phase4
```

The ZIP is written under ignored `working/review-packets/`. Its directory is private (`0700`) and the ZIP is private (`0600`). Payload entries use normal ZIP compression; only the manifest is stored so its archive-size self-reference can converge exactly. A 15 MiB default cap fails closed after ZIP creation. `--allow-oversize` is the explicit override, and `--max-bytes N` can set a different positive cap.

The profile uses an explicit allowlist. It includes the dedicated bounded summary and bounded context, private masked reports, exactly eight provisional insight documents, and focused review files. It excludes the full enriched summary, full private lookup tables, source archives, `private-data/`, full directed NDJSON indexes, Calendar and Contacts payloads, and binary attachments. The exporter validates explicit boundedness and selection/truncation metadata before writing the warning. Every packet contains `NOT-SANITIZED.md` and a manifest with per-payload SHA-256 values, source-relative paths, sizes, and privacy classification.

Manifest semantics are explicit: `archiveEntryCount` includes `manifest.json`; `hashedPayloadEntryCount` excludes it; `manifestSelfHashIncluded` is false; `uncompressedPayloadBytes` excludes the manifest; and `archiveBytes` is the exact final ZIP size. These fields must not be collapsed into one ambiguous file or byte count.

The general private profiles do not run a private-value removal scan because private values are intentional. The contract-only profile below is narrower and does run a token/pattern absence check. A sanitized review uses a different fail-closed export path, opaque export-local identifiers, no reveal payload, and no private folder or label names. Never describe a private packet as sanitized or safe to share publicly.

The `phase5b-person-resolution` profile has a 25 MiB compressed cap. It includes the self-identity delta audit, mailbox summary without the normalized-address lookup, candidate-inflation audit, corrected bounded candidates and evidence, bounded display-name alias signals and masked report, replacement decision-template metadata without human notes, corrected reconciliation, mailbox-first completion and report, masked person-resolution report, and bounded mailbox atlas preview and report.

It excludes the complete mailbox entity index, authoritative self configuration, current and superseded person-resolution decision contents, human notes, accepted maps, source archives, full message, Contact, Calendar, signature, identity, and thread streams, bodies, attachment metadata streams, and attachment bytes. Its report and atlas reveal lookups are limited to bounded rendered rows. Packet metadata states that every candidate remains unaccepted, alias groups require no decision and influence no merged total, mailbox-first readiness is not person-resolved readiness, and the packet is private and not sanitized.

The semantic `mailbox-analysis-contract` profile has a fixed 2 MiB compressed cap and no oversize override:

```sh
npm run mailbox-analysis:contract:packet
```

It copies only the five completed contract artifacts plus `diagnostic-privacy-review.json`, generates a repository-relative run-state summary, and adds the warning and manifest. It never copies the historical run state because that immutable file contains absolute paths. The exporter verifies the explicit nine-entry listing, payload hashes, manifest counts, CRC, and absence of absolute user paths, email-address patterns, and known private identity tokens. It excludes source archives, attachments, directed and content streams, Contacts and Calendar streams, full mailbox lookups, bodies, excerpts, evidence cards, person decisions, and private self configuration. Packet creation reads derived state only and mutates neither run state.
