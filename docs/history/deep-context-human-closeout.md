# Deep-context human closeout

This is a local, private, human-controlled completion workflow for the 28 Phase 5A.1 and Phase 5A.2 integrity items. It does not perform person resolution, accept identity candidates, merge addresses, construct canonical conversations, interpret correspondence, or start Phase 5B.

An `accepted` item means that the item was reviewed, its evidence and documented limitations are understood, the artifact is adequate for the next controlled phase, and every candidate, heuristic, ambiguity, or warning remains subject to its documented constraints. It does not mean that every signature belongs to the sender, every address or phone belongs to a person, every weak thread edge is a real conversation, every ambiguous attachment is resolved, or any person merge or ownership decision has been made.

In particular, accepting the signature review item accepts the candidate-evidence contract and its safeguards. It does not accept every signature candidate as fact. Signature `confidence` is span-detection confidence only.

## Local manual sequence

1. Open `working/deep-context/integrity-closeout-report.html` locally. It starts masked.
2. Reveal and inspect only the bounded evidence needed for each item.
3. Review the quality-class coverage matrix.
4. Review the 446 legitimate-empty classifications. Confirm that the bounded samples are consistent with empty HTML shells, image or non-text representations, or style, script, comment, and template-only material.
5. Review the six ambiguous attachment references. Confirm that they remain unresolved instead of being force-matched.
6. Review the bounded signature samples and risk markers.
7. Confirm that organization blocks, service messages, legal footers, generic contact information, fax values, and mobile auto-signatures can be valid detected spans without being person-ownership evidence.
8. Confirm that signature `confidence` is span-detection confidence only.
9. Confirm the seven authoritative self identities and zero new ownership selections.
10. Confirm Calendar anomaly accounting and the separation between source parse status and readable-representation status.
11. Inspect the packet archive hash, root-manifest hash, all payload hashes and sizes, the 25 MiB compressed cap, the 2,000-character excerpt cap, the allowlist, and the full-stream and attachment-byte exclusions.
12. Run `npm run deep-context:prepare-integrity-decisions` once, then edit `working/deep-context/integrity-closeout.decisions.json` manually. Preparation refuses to replace an existing decision file.
13. Set every reviewed item deliberately. Non-pending items require `evidenceReviewed=true`; rejected and deferred items also require a reviewer note.
14. Set each safety acknowledgement to `true` only after understanding it.
15. Set `authorizePhase5B=true` only after all 28 decisions are accepted and reviewed.
16. Run `npm run deep-context:apply-integrity-decisions`.
17. Inspect the masked `working/deep-context/integrity-closeout-completed-report.html`.

The apply command writes separate completed outputs. It never edits the generated pending artifact or the human decision file. Stale hashes, missing evidence, malformed decisions, packet-validation failures, audit failures, incomplete acknowledgements, or missing explicit authorization keep `phase5BReady=false` with bounded reason codes. Even `phase5BReady=true` does not start Phase 5B.

## Future Phase 5B safety design

- Exact envelope evidence remains strongest, and authoritative self configuration remains authoritative.
- Signature confidence remains span-detection confidence only.
- A signature address that matches the sender envelope and has no service, legal, generic-contact, footer-adjacent, repeated-value, or multi-value risk may corroborate other evidence, but cannot independently create a person merge.
- Sender-mismatched signature addresses cannot establish ownership.
- Service, organization, legal, unsubscribe, fax, relay, generic-contact, and footer-adjacent signature evidence cannot independently merge a person.
- Phone-only or fax-like evidence cannot establish person identity.
- Mobile auto-signatures without identity values contribute no person identity evidence.
- Values repeated across distinct sender envelopes require corroboration.
- Multi-address and multi-phone candidates require separation instead of forced ownership.
- Ambiguous attachment references stay ambiguous.
- Noncanonical thread edges remain noncanonical.
- Google and Outlook source boundaries remain preserved.
- Body-similarity threading requires a separate explicit decision.

Stop after the completed closeout review. Do not run person resolution, correspondence interpretation, lost-contact ranking, life-category analysis, sentiment analysis, relationship-arc analysis, or GhostLynks analysis from this workflow.
