# Deep-context integrity closeout

Phase 5A.2 closes evidence-preservation and reviewability gaps without starting person resolution or interpretation.

## Failed representations and residue

Every previously failed message body, Outlook Contact note, and Outlook Calendar description is classified from the real local source representation. Categories distinguish empty shells, suppressed/template-only markup, image/non-text representations, nested or encoded HTML, RTF-like text, malformed recoverable markup, alternate-field recovery, converter loss, and unknown cases. Deterministic recovery retains before/after canonical-source status, lengths, digests, warnings, and bounded samples. Unresolved cases fail closed.

`failed-representation-audit.json` contains aggregates and bounded samples; `failed-representation-review.html` starts masked. `canonical-markup-residue-audit.json` scans every canonical message body, Contact note, and Calendar description and fails if active HTML-like markup remains.

## Review-class coverage

Quality samples use one opaque row identity with `selectionReasons[]`. The coverage matrix reports qualifying and selected counts, selected identities, unavailability, cap truncation, and multi-class reuse for every requested message, Contact, Calendar, and attachment class. A duplicate selection never discards another class reason.

## Identity and Contact boundaries

The authoritative ignored identity configuration is read locally. Existing confirmed ownership is preserved, while `newReviewSelection` remains false for every candidate. Signature evidence is reviewable only through bounded masked samples and aggregate distributions; it cannot accept ownership or merge decisions.

Outlook Contact field coverage records source tags and nonempty counts without exposing values. The Contact image field is treated according to observed source shape; a false boolean-like flag is not photo presence. Google PHOTO properties reconcile as preserved metadata occurrences without fetching or decoding photo content.

## Manual gate

`integrity-closeout.review.json` carries the sixteen Phase 5A.1 items plus the Phase 5A.2 checks. Every decision starts `pending`. `integrity-closeout-report.html` is read-only and masked by default. Phase 5B remains blocked until the user explicitly completes the decision artifact or supplies equivalent explicit authorization.

The `deep-context-integrity-closeout` packet is allowlisted, compressed, size-capped, and hashed. It excludes full message, Contact, Calendar, attachment, thread, and identity streams and all attachment bytes.

The generated pending artifact never stores human acceptance. `npm run deep-context:prepare-integrity-decisions` creates `integrity-closeout.decisions.json` only when it does not already exist and binds it to the pending-artifact SHA-256, packet archive SHA-256, packet root-manifest SHA-256, packet profile and counts, and run-state fingerprint. All 28 decisions, seven safety acknowledgements, and `authorizePhase5B` begin pending or false. The immutable acceptance semantics distinguish evidence-contract acceptance from candidate truth.

`npm run deep-context:apply-integrity-decisions` validates the human file and current local evidence, then writes separate `integrity-closeout.completed.json` and `integrity-closeout-completed-report.html` outputs atomically. It verifies the 28 exact item IDs, evidence-review flags, decision dates and notes, referenced paths, bound hashes and fingerprints, every packet payload hash and size, packet listing, allowlist, caps and exclusions, current integrity audits, and the absence of a person map, address merge, or canonical-conversation authorization. It never starts Phase 5B.

Read [deep-context human closeout](deep-context-human-closeout.md) before editing the private decision file.

## Reconciliation family-label correction

The former `archiveInventoryFamilyCounts` object placed seven OLM central-directory classification buckets beside eight required probe families. Those are different populations, not a reconciliation equation. The field was removed. `requiredProbeFamilyCoverage` is now computed from the existing `probes/probe-decision.json` metadata and participates in the reconciliation pass condition: computed and declared required/safe counts must agree, every required probe family must be safe, and the declared all-safe gate must be true. No source archive reread is needed.

## Packet provenance

The independently inspected pre-workflow packet was `mail-analysis-private-deep-context-integrity-closeout-20260723T234644Z.zip`, archive SHA-256 `2b593b958fc97fc01bab0e2fc81cc7d78e95ae4dd5af0b341f11f8b92d6952de`, root-manifest SHA-256 `8ad66934c5ffed188dba4cd83cac50c1bbcc62e89978bad605d3743f93a12a95`, with 34 ZIP entries, 33 hashed payload entries, and zero independently observed payload hash or size failures. The old hashes remain provenance only.

The post-correction packet is `mail-analysis-private-deep-context-integrity-closeout-20260724T030403Z.zip`, archive SHA-256 `c947011d806de6ea06921e1bc7e63fa1bea4d7551e528620a33c5e1aa12be251`, root-manifest SHA-256 `3153f2a7135469396babc9b9afcf05b5fa67c994469b64b8ada835020072368a`, with 34 ZIP entries and 33 hashed payload entries. Local revalidation reported zero payload hash and size failures. The human decision template is bound to these post-correction hashes and the current run-state fingerprint.

## Rollback

Close local reports before rollback. Preserve a manually edited `integrity-closeout.decisions.json`; preparation intentionally has no overwrite mode. Regenerate only the intended derived reconciliation, pending closeout, report, packet pointer, and packet from already verified local outputs. Do not delete or modify `private-data/`, source archives, or the authoritative identity configuration.
