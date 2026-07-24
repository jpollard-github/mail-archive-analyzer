# Person-resolution evidence quality

The evidence stream preserves source-scoped observations only. Exact envelope addresses, corrected Contact co-membership, normalized Calendar organizer/attendee addresses, and high-confidence signature candidates are separate evidence types. Display names, frequency, shared Contact records, and proxy/service labels do not prove ownership or a person merge.

Signature address and phone observations require a segmentation confidence of at least `0.85`. Signature spans end before quoted/forwarded history and automated footers, so footer/service addresses are not promoted as personal signatures. The bounded review records detector reason, confidence and length buckets, values per signature, envelope match/mismatch signals, multiple values, footer adjacency, service-like markers, repetition across distinct sender envelopes, and longest candidates. Mismatch is a review signal, not an error conclusion.

Self candidates record authoritative configuration membership and confirmed prior ownership separately from `newReviewSelection`. Existing explicit ownership is preserved; frequency and display names cannot create new ownership.

`person-resolution-evidence-quality-report.html` is private, local, masked by default, and reveals only bounded samples and distributions. It cannot accept mappings or ownership decisions. The stop boundary is deliberate: no accepted person map and no merged addresses are created in Phase 5A.2.
