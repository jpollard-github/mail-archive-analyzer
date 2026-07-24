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

## Rollback

Close local reports, then delete the ignored Phase 5A.2 audits, reports, packet pointer, and matching packet under `working/review-packets/`. Rerun affected stages with the run-state commands. Do not delete or modify `private-data/`, source archives, or the authoritative identity configuration.
