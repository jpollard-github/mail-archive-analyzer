# Final Independent Review: Phase 5A.2

## Scope

Reviewed both current Phase 5A.2 deliverables:

1. Repository review:
   - `mail-archive-analyzer-repo-review-20260723T215617Z.zip`
   - SHA-256: `c01b5f171bec53d6e63855297c51cddaf06a7525c325bf869db7b00ba121e93f`
   - 137 entries
   - 328,453 bytes

2. Private integrity-closeout packet:
   - `mail-analysis-private-deep-context-integrity-closeout-20260723T234644Z.zip`
   - SHA-256: `2b593b958fc97fc01bab0e2fc81cc7d78e95ae4dd5af0b341f11f8b92d6952de`
   - root manifest SHA-256: `8ad66934c5ffed188dba4cd83cac50c1bbcc62e89978bad605d3743f93a12a95`
   - 34 entries
   - 33 hashed payload entries
   - 153,525 compressed bytes
   - 816,097 total uncompressed ZIP-entry bytes

## Independent checks completed

### Repository review

- No `working/`, source archive, private packet, report, or nested ZIP entry was present.
- No forbidden listing entry was found.
- All 250 email-like fixture values used `example.invalid`.
- No absolute local user path was found.
- Python tests passed independently: `44/44`.
- The Node suite could not be independently reproduced in the review container because dependencies were intentionally absent and the available Node version differed from the repository requirement. The original repository reported 68 Node plus 44 Python tests passing.

### Private packet

- The actual ZIP entry count matches the manifest: `34`.
- The payload count matches the manifest: `33`.
- Every payload size matches.
- Every payload SHA-256 matches.
- Archive bytes match the manifest: `153,525`.
- Uncompressed hashed payload bytes match: `800,861`.
- The packet is correctly labeled private and not safe to share publicly.
- The packet excludes source archives, full directed indexes, all messages, full bodies, attachment bytes, full Contacts, full Calendar, complete mailbox identities, and a full private lookup.
- The packet retains the documented 2,000-character excerpt cap and 25 MiB compressed cap.

## Representation recovery assessment

The previously failed families now reconcile as:

- Outlook messages: `107 -> 0`
- Gmail messages: `30 -> 0`
- Outlook Contact notes: `33 -> 0`
- Outlook Calendar descriptions: `276 -> 0`

All 446 prior failures are classified as legitimate empty:

- 48 empty HTML shells
- 13 image-only or non-text representations
- 385 style, script, comment, or template-only representations

The aggregate diagnostic visible-text count is zero for every affected family. Bounded category samples have empty canonical excerpts and are consistent with the classification. No unresolved conversion or active-markup residue remains in the audited families.

This materially removes the caveat from the previous review, which could not inspect the private packet.

## Quality-selection assessment

The coverage matrix reconciles:

- 92 total classes
- 67 available and represented
- 25 unavailable because no qualifying row exists
- 57 bounded by documented caps
- 0 nonzero unsatisfied classes without a cap explanation

The bounded sample file retains multiple selection reasons per row. Section counts and reasons reconcile to the coverage matrix.

## Attachment assessment

The corrected attachment model reconciles exactly:

- logical: `3,419 first matched + 0 duplicate + 877 unmatched + 6 ambiguous = 4,302`
- physical: `3,419 matched unique + 170 unreferenced = 3,589`

All matches use exact source-reference evidence. No filename-plus-size heuristic was promoted to exact. Six ambiguous references remain unresolved. Three duplicate ZIP central-directory paths use occurrence-qualified physical identities. Attachment binary contents were not opened or hashed.

## Self, thread, and identity assessment

- Seven authoritative configured addresses correspond to seven ownership-confirmed self candidates.
- All seven remain selected because of the authoritative configuration; there are zero new review selections.
- Thread evidence remains 19,659 noncanonical rows with no body-similarity threading and no canonical conversation construction.
- Identity evidence reconciles to 47,531 observations.
- No person map or address merge exists.

## Signature-evidence assessment

The packet includes 2,214 signature candidates and 44 bounded samples. The samples confirm that the candidate layer includes:

- ordinary human signatures
- mobile auto-signatures
- organization contact blocks
- service-generated messages
- legal and confidentiality footers
- generic contact details
- fax-like values

The risk-marker totals are substantial:

- 457 sender-envelope mismatches
- 484 footer-adjacent candidates
- 503 service, legal, unsubscribe, fax, relay, or generic markers
- 233 multi-address candidates
- 412 multi-phone candidates
- values repeated across distinct sender envelopes

This does not invalidate the candidate stream. It confirms that signature confidence is span-detection confidence, not ownership or person-merge confidence. Future Phase 5B logic must keep risky signature evidence secondary, corroborative, and incapable of independently merging a person.

## Minor semantic issue found

`deep-context-reconciliation.json` currently reports:

```json
"archiveInventoryFamilyCounts": {
  "outlookFamilies": 7,
  "requiredProbeFamilies": 8
}
```

The reviewed implementation writes these as constants and does not include them in the reconciliation pass condition. This does not undermine the verified source-message row totals, but it is unexplained closeout semantics. The human-closeout prompt should compute and gate the intended populations, rename them clearly, or remove the field. No source extraction rerun is required.

## Final assessment

Phase 5A.2 successfully closes the extraction and integrity-repair work. There is no evidence-based reason to start another message, Contact, Calendar, attachment, segmentation, thread, or identity extraction pass.

The remaining work is governance rather than archaeology:

1. clean up the one stale reconciliation-label field;
2. create a separate private human decision file;
3. bind it to the pending artifact, packet archive, root manifest, payload hashes, and run-state fingerprint;
4. review and deliberately decide all 28 closeout items;
5. require explicit Phase 5B authorization and explicit safety acknowledgements;
6. never start Phase 5B automatically.

Accepting a closeout item should mean the evidence contract and documented limitations are adequate. It must not convert heuristic candidates into accepted identity facts.

## Recommendation

Call Phase 5A.2 complete, subject to the explicit human closeout gate. Do not run another real-data repair prompt. Implement the bounded gate, review the packet locally, and design Phase 5B only after a completed closeout reports `phase5BReady=true`.
