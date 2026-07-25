# Attachment reference model

An Outlook `logicalAttachmentReference` is message-scoped metadata. A `physicalAttachmentEntry` is ZIP central-directory metadata. Exact source-reference paths are exact matches; a unique normalized filename-and-declared-size pair may be recorded as bounded supporting evidence. Filename-only matching is never exact, and multiple candidates are `ambiguousPhysicalMatch`.

Counts distinguish `firstMatchedLogicalReferenceCount`, `duplicateLogicalReferenceCount`, `allMatchedLogicalReferenceCount`, `unmatchedLogicalReferenceCount`, `ambiguousPhysicalMatchCount`, `matchedUniquePhysicalEntryCount`, and `unreferencedPhysicalEntryCount`. The four logical classes reconcile exactly to the total logical population. Match evidence separately counts exact source references, unique normalized filename-plus-size support, ambiguous candidate sets, and unmatched references. A unique filename-plus-size result is probable/supporting evidence, never relabeled exact.

Bytes also remain separate and reconcile only within their own populations:

- all, first-matched, duplicate, unmatched, and ambiguous logical declared bytes are source-declared metadata, with a separate count of references lacking usable size;
- all physical compressed/uncompressed, matched-unique physical uncompressed, and unreferenced physical uncompressed bytes are ZIP-entry metadata;
- matched unique physical bytes count each matched physical entry once;
- duplicate and unmatched logical bytes remain logical declared-byte sums;
- Gmail attachment bytes are encoded payload bytes, not decoded sizes.

Duplicate ZIP central-directory paths are detected. Physical identities are occurrence-qualified so a path-keyed dictionary cannot collapse distinct entries; an exact path that resolves to multiple occurrences is ambiguous.

Extensions use a leading dot. `contentDisposition` and tri-state `inlineEvidence` are separate, and conflicts are warnings. Physical attachment binaries are never opened, decoded, persisted, hashed, inspected, or executed.
