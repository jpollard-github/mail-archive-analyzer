# Independent Review Notes: Phase 5A.1

## Overall assessment

Phase 5A.1 is a substantial improvement. The Outlook body-classification repair, grouped vCard extraction, Calendar anomaly accounting, thread-evidence tightening, source-ID correction, and bounded packet workflow are real corrections rather than cosmetic report changes.

The repository-review ZIP and private integrity packet were independently inspected. The private packet contained 29 entries, 28 hashed payloads, and 101,066 bytes. Every listed payload hash and size matched. The repository-review ZIP contained 134 files and did not include generated working data, source archives, private packets, non-example email addresses, or user-specific local paths.

Phase 5B should remain blocked until one more integrity closeout pass.

## Remaining blockers

### 1. Failed readable representations are not yet proven harmless

Current failed populations:

- Outlook message bodies: 107
- Gmail message bodies: 30
- Outlook Contact notes: 33 of 35
- Outlook Calendar descriptions: 276 of 555

The summaries show conversion-empty outcomes, but the packet does not establish that each source was merely an empty markup shell. Failed Contact notes and Calendar descriptions are not properly represented in the bounded quality samples.

### 2. Stratified review selection can silently lose required classes

The selector deduplicates a row, keeps only one `selectionReason`, and callers stop after the first qualifying row even when that row was already selected. Several requested classes are therefore absent from the current packet with no proof whether they were unavailable or accidentally skipped.

The repair should use `selectionReasons[]` plus a class-coverage matrix with qualifying, selected, unavailable, and truncated counts.

### 3. Attachment match counts have an ambiguous label

The JSON reports 3,422 as `matchedPhysicalEntryLogicalReferenceCount`, while the final prose reports 3,425 matched logical references by including three duplicates. Both can be valid, but the schema needs explicit first-match and all-match fields.

Logical declared-byte classes should also reconcile independently from physical ZIP-entry byte classes.

### 4. Authoritative self identities are not carried into deep review

The archive direction results already rely on explicitly configured self identities, yet the deep-review file marks all seven candidates unselected and does not record that they were previously approved in authoritative private configuration.

The next pass should preserve prior explicit ownership without inferring any new ownership.

### 5. Signature evidence growth needs bounded evidence review

Signature evidence increased sharply:

- addresses: 115 to 1,705
- phones: 93 to 1,872

The corrected span boundary is encouraging, but the current person-resolution report contains totals only. It needs bounded samples and distributions by detector reason, confidence, length, envelope match or mismatch, multiple values, footer adjacency, and service-like markers.

### 6. Outlook Contact semantics need one more audit

The extractor reports photo presence for all 35 Outlook contacts while organization and title are hardcoded empty. Before person resolution, the source field semantics and available identity-relevant fields should be audited and extracted conservatively.

Google PHOTO reconciliation should also explicitly count four preserved photo-metadata occurrences instead of relying on a special subtraction that produces zero unresolved fields.

### 7. Parse status and representation status should be separate

Structurally valid Outlook Contacts and Calendar events remain parse-complete even when note or description conversion fails. This is not necessarily wrong, but the two dimensions should be explicit and separately counted.

## Recommended sequence

1. Run Phase 5A.2 Evidence Recovery and Integrity Closeout on High.
2. Review its bounded closeout packet and manually resolve the pending checklist.
3. Only then design and run Phase 5B person resolution and correspondence recovery.

Do not pre-authorize Phase 5B based only on aggregate test success. The remaining questions concern semantic preservation and review evidence, not whether the code compiles.
