# Deep-context quality review

`working/deep-context/deep-context-quality-report.html` is a private, self-contained local report. It starts masked, uses a no-network content-security policy, and decodes its bounded reveal payload as UTF-8 with fatal error handling.

The report and private packets include aggregate parser coverage, warnings, body-source distributions, stream sizes, reconciliation, probe summaries, and stratified anomaly examples. Limits are:

- at most 60 message samples per source;
- at most 30 Contact samples per source;
- at most 30 Calendar samples per source;
- at most 40 attachment-metadata samples per source;
- at most 2,000 Unicode characters per body excerpt;
- at most 25 MiB compressed without an explicit override.

Every selected row has one stable opaque identity and `selectionReasons[]`. `quality-selection-coverage.json` records each source/section/class, qualifying and selected counts, selected opaque identities, unavailable status, cap truncation, and whether an already-selected row satisfied another reason. Selection continues until a class is represented or all qualifying rows are exhausted. A nonzero required class without evidence or an explicit cap explanation fails closed. The manifest declares `containsAllMessages=false`, `containsFullBodies=false`, `containsAttachmentBytes=false`, `containsFullContacts=false`, and `containsFullCalendar=false`. Full source and evidence streams are excluded.

The `deep-context-integrity` profile adds only the bounded corrective audits and masked reports. Manual review should cover the checklist in [deep-context integrity repair](deep-context-integrity-repair.md).

The `deep-context-integrity-closeout` profile adds the bounded Phase 5A.2 audits, coverage matrix, signature review, Contact field audit, pending closeout decisions, and masked reports. It preserves the same row, excerpt, compressed-size, hash, allowlist, and full-stream exclusions.
