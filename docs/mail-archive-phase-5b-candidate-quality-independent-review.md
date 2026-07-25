# Independent Review: Phase 5B Candidate Quality and Phase 5C Readiness

## Verdict

Phase 5B successfully created a trustworthy exact-mailbox index and a useful mailbox-level atlas preview.

It is **not ready for the attached person-resolved Phase 5C prompt** because:

- no Phase 5B completion artifact exists;
- no accepted cross-address person map exists;
- all 189 candidate decisions remain pending;
- the attached prompt explicitly requires reviewed person resolution.

More importantly, the 189-row queue is inflated by the candidate rule itself.

## Independently verified packet

Current private packet:

- archive SHA-256:
  - `6b8f16f518443c9b27fbb434730f2e6ec24a13adbe6382fcb27d9d6da1b2ad50`
- manifest SHA-256:
  - `1d542d287e0797b80535d69b597056db8450821ee4e1d9231293927f1ef99fc6`
- size: `87,021` bytes
- entries: `11`
- hashed payloads: `10`
- hash failures: `0`
- size failures: `0`

The packet excludes source archives, full mailbox lookup, full message streams, full bodies, full Contacts, full Calendar, and attachment bytes.

## Independently verified repository review

- archive SHA-256:
  - `5aee7e32516181e876d1b714cde48d4324fe06fbaf98d3fb21972d1279dbf5d0`
- size: `384,904` bytes
- entries: `149`
- no working outputs, source archives, private packets, nested ZIPs, local user paths, `.git`, or dependencies
- all detected email-like tracked fixture values use `example.invalid`

## Candidate inflation findings

All 189 candidates contain:

- `exact-compatible-display-name`
- `timeline-compatible`

148 also contain:

- `folder-or-label-context`

No candidate contains authoritative evidence, and none is suggested as likely same person.

Dispositions:

- 95 service or organization
- 1 shared or role mailbox
- 93 insufficient evidence

Cautions:

- 128 pair rows involve a mailbox appearing in multiple candidates
- 96 have overlapping active timelines
- 96 have service or organization risk
- 9 have signature-risk evidence

Support:

- median combined message appearances per pair: 6
- 91 pairs have five or fewer combined appearances
- 128 pairs have ten or fewer

Graph structure:

- 189 pair rows
- 88 connected groups
- 61 groups of size 2
- 19 groups of size 3
- 4 groups of size 4
- 2 groups of size 5
- 2 groups of size 6

Most multi-mailbox groups are complete pairwise cliques. This is a combinatorial expansion of same-display-name signals, not 189 independent identity questions.

## Concrete semantic defect

The tracked selection rule says name similarity alone never creates a candidate.

The implementation promotes an exact compatible display name to candidate-forming evidence. Timeline and folder or label context are only corroborating. Therefore the current queue is effectively created from name evidence plus weak compatibility signals.

That is stricter than a fuzzy name match, but it still violates the intended evidence hierarchy.

## Recommended repair

1. Downgrade exact display-name compatibility to corroborating-only.
2. Require independent candidate-forming evidence:
   - explicit private human map; or
   - exact addresses co-membered in one source Contact record.
3. Move same-name groups into a non-decision signal report.
4. Safely supersede the untouched 189-row template after exact-hash and zero-human-edit validation.
5. Regenerate corrected candidates and the private packet.
6. Create a mailbox-first Phase 5C gate that permits analysis without accepting any unresolved merge.

## Phase 5C strategy

Do not run the attached person-resolved prompt as written.

A mailbox-first analysis can still answer most interesting questions using:

- exact normalized mailbox entities
- authoritative self identities
- existing explicit mappings
- source-separated timelines
- user-created folders and Gmail labels
- bounded authored-text evidence

Every unresolved cross-address signal must remain separate and carry a possible-fragmentation warning.

This provides useful human findings now without reviewing 189 inflated pair rows or pretending one mailbox always equals one person.
