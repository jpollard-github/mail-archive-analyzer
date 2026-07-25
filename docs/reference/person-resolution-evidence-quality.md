# Person-resolution evidence quality

The evidence stream preserves source-scoped observations only. Exact envelope addresses, corrected Contact co-membership, normalized Calendar organizer/attendee addresses, and high-confidence signature candidates are separate evidence types. Display names, frequency, shared Contact records, and proxy/service labels do not prove ownership or a person merge.

Signature address and phone observations require a segmentation confidence of at least `0.85`. Signature spans end before quoted/forwarded history and automated footers, so footer/service addresses are not promoted as personal signatures. The bounded review records detector reason, confidence and length buckets, values per signature, envelope match/mismatch signals, multiple values, footer adjacency, service-like markers, repetition across distinct sender envelopes, and longest candidates. Mismatch is a review signal, not an error conclusion.

Self candidates record authoritative configuration membership and confirmed prior ownership separately from `newReviewSelection`. Existing explicit ownership is preserved; frequency and display names cannot create new ownership.

`person-resolution-evidence-quality-report.html` is private, local, masked by default, and reveals only bounded samples and distributions. It cannot accept mappings or ownership decisions. The stop boundary is deliberate: no accepted person map and no merged addresses are created in Phase 5A.2.

The human integrity closeout accepts only this evidence contract and its safeguards. It cannot promote a signature candidate into ownership truth. Future Phase 5B design must keep exact envelope evidence strongest and authoritative self configuration authoritative. A matching, low-risk signature address may corroborate other evidence but cannot independently merge a person. Sender-mismatched, service, organization, legal, unsubscribe, fax, relay, generic-contact, footer-adjacent, repeated-across-senders, multi-address, multi-phone, phone-only, and fax-like observations remain secondary or non-ownership evidence. Mobile auto-signatures without identity values add no person-identity evidence.

Ambiguous attachments remain unresolved, noncanonical thread edges remain noncanonical, Google and Outlook remain source-separated, and body-similarity threading requires a separate explicit decision.

Phase 5B implements the next evidence layer without accepting a cross-address map. Exact normalized address equality creates one mailbox entity across sources but does not assert one natural person. Candidate proposals are pairwise and retain typed reasons, evidence tiers, contradictions, cautions, source-specific counts, and timeline compatibility. Name-only equality never creates a mailbox or candidate, and transitive closure is prohibited.

Exact same-record Contact co-membership may create an independent review candidate but never accepts a merge. Exact or similar display names, name tokens, name frequency or stability, timeline compatibility, signature, phone, fax, Calendar, folder, label, noncanonical-thread, and general activity evidence are corroborating-only. They cannot create a decision row alone or in combination. Service, organization, shared, role, relay, proxy, legal, generic-contact, footer, repeated-value, multi-value, mismatch, self, contradictory-name, household/group, source-uncertainty, and timeline flags stay visible.

Same-name mailbox signals are preserved outside the decision queue as bounded connected components. This avoids the pairwise clique inflation that turned a smaller number of ambiguous same-name groups into 189 review rows. Signal groups never influence accepted mappings or merged totals.

The create-once Phase 5B decision file binds every pending candidate to the current mailbox index, candidate evidence, identity evidence, self configuration, Phase 5A completion, and run-state hashes. Pending decisions never influence merged totals. Phase 5B stops before a person-map application workflow.
