# Deep-context extraction

Phase 5A is explicitly authorized for local-only reading of Outlook and Gmail subjects and bodies, attachment names and metadata, Outlook and Google Contacts, and Outlook and Google Calendar. Authorization does not extend to attachment binary content, external services, remote URL fetching, automatic person resolution, or interpretive relationship analysis.

The required order is: Phase 4.7 closeout, resource preflight, deterministic probes, six source extractors, segmentation validation, thread evidence, identity evidence, reconciliation, quality report, and bounded quality packet. Every stage has an independent npm command and a record in `working/deep-context/run-state.json`.

Outlook message XML is streamed one member at a time with external entities disabled. Gmail is streamed from the original ZIP MBOX member. The MBOX is never read as one buffer. Individual messages use an 8 MiB spool threshold. A boundary sanitizer preserves text MIME entities and headers but replaces non-text bodies before the general MIME parser runs; it records encoded sizes without decoding attachment payloads.

Contacts remain source-separated. Contact photos retain presence and declaration metadata only. Calendar events remain source-separated; recurrence rules, dates, exceptions, and recurrence IDs are preserved without unbounded expansion. Every real output is ignored, mode `0600`, under a mode-`0700` directory.

Phase 5A.2 stops after the bounded integrity-closeout packet and pending human decision artifact. It does not build a person map, classify friends, analyze life categories or mood, create GhostLynks deep candidates, or read attachment binaries.

To roll back generated data, first close any local report, then remove the ignored `working/deep-context/`, `working/self-identities.deep-review.json`, `working/person-resolution-preflight.json`, and the matching private packet under `working/review-packets/`. This also removes pending closeout decisions, so retain a reviewed decision artifact if it has been manually completed. Do not remove or modify `private-data/`.
