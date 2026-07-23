# TODO

## Immediate experiment

- [x] Inventory the archive and record exact size
- [x] Confirm the archive opens or lists non-destructively
- [x] Identify a reliable local OLM folder-counting strategy
- [x] Enumerate folder paths
- [x] Produce a counts-only folder summary
- [ ] Manually confirm several expected Outlook folders are present

## Next metadata phase

- [x] Extract dates and message IDs
- [x] Normalize records to deterministic NDJSON
- [x] Count messages by year and folder
- [x] Add parser fixture-based tests
- [ ] Decide redaction rules for shareable summaries

## Next metadata phase 2: archive composition and activity report

- [x] Archive family inventory
- [x] Compressed/uncompressed size accounting
- [x] Calendar/contact/task/note/attachment classification
- [x] Lexical month/day/time parsing
- [x] Monthly and annual activity summary
- [x] Folder lifecycle analysis
- [x] Deterministic activity-pulse detection
- [x] Private local HTML report
- [x] Manual review of archive-family classifications
- [x] Manual review of the generated report

## Next metadata phase 3: correspondents and direction

- [x] Fixture-first correspondent field probe
- [x] Private mailbox identity configuration
- [x] Sender and recipient metadata extraction
- [x] Deterministic address normalization
- [x] Message direction classification implementation
- [x] Configured direction results
- [x] Correspondent timeline analysis
- [x] Dormant-return analysis
- [x] Long-running correspondence analysis
- [x] Bulk-source candidate indicators
- [x] Private masked correspondent report
- [x] Manual identity candidate review
- [ ] Manual alias review
- [x] Manual review of correspondent report

## Metadata phase 3.1: identity, Unicode, and person mapping

- [x] Trace suspicious Unicode to raw XML, NDJSON, or report layer
- [x] Produce private and sanitized Unicode audits
- [x] Implement conservative reversible display-name normalization
- [x] Preserve raw and normalized display names
- [x] Prepare private identity review
- [x] Manually select Jason-owned addresses
- [x] Apply and validate `mail-identities.json`
- [x] Recompute message direction without rereading the OLM
- [x] Add fictional person-email map example
- [ ] Validate private person-email map
- [x] Generate person mapping candidates without auto-merging
- [ ] Produce person-level private summary
- [x] Regenerate private reports
- [x] Produce sanitized shareable review pack
- [x] Fix UTF-8 decoding of private report reveal data
- [ ] Visually verify revealed Unicode labels
- [ ] Manually inspect unresolved Unicode cases
- [ ] Manually review identity and person mappings

## Deferred

- [ ] Sender and domain analysis
- [ ] Correspondence timelines
- [ ] Attachment analysis
- [ ] Subject vocabulary analysis
- [ ] Message-body analysis (requires an explicit privacy decision)
- [x] Local HTML report
- [ ] GhostLynks export experiment
- [x] Gmail source bridge
- [ ] Optional future canonical cross-source linking — intentionally deferred and not currently worthwhile without a specific future question
- [ ] AI analysis, cloud storage, or public reporting (requires an explicit future request)

## External source phase: Gmail Takeout bridge

- [x] Preserve original Takeout ZIP parts
- [x] Inventory both ZIP central directories
- [x] Validate safe member paths
- [x] Identify Mail MBOX members
- [x] Inventory Calendar and Contacts members without payload reads
- [x] Prove Gmail MBOX variant
- [x] Fixture-first header probe
- [x] Stream Gmail header metadata directly from ZIP
- [x] Preserve Gmail labels
- [x] Reuse configured self-identities
- [x] Classify Gmail direction
- [x] Calculate exact Message-ID overlap
- [x] Compare 2017 through 2019 coverage
- [x] Generate private Gmail coverage report
- [x] Generate sanitized Gmail review
- [x] Add bounded parse, direction, and overlap closeout diagnostics
- [x] Correct overlap-adjusted count terminology
- [x] Include private Gmail labels in the sanitized fail-closed scan
- [x] Manually review label classification
- [x] Manually review overlap and collision counts
- [x] Visually review the private Gmail coverage report
- [x] Decide whether canonical cross-source linking is worthwhile: intentionally defer it unless a specific future question justifies the work

### Deferred Google Calendar source adapter

- [ ] Define a separate privacy boundary before opening Calendar payloads

### Deferred Google Contacts source adapter

- [ ] Define a separate privacy boundary before opening Contacts payloads

## Gmail correspondent source bridge

- [x] Derive Gmail correspondent timelines from the existing directed index
- [x] Reconcile Gmail correspondent appearances and date coverage
- [x] Align only exact normalized mailbox addresses across sources
- [x] Keep name-only keys source-scoped
- [x] Keep Gmail and Outlook counts and timelines separate
- [x] Generate the private masked correspondent source report
- [x] Generate the reveal-free sanitized correspondent source review
- [x] Add fail-closed source-grounded privacy tests
- [x] Manually review masking, representative source rows, separate counts, Unicode mailbox display names, and the sanitized report (July 22, 2026)

## Phase 4: private correspondence archaeology

- [x] Rank Gmail and Outlook correspondence separately
- [x] Describe the January 2016 through December 2019 Gmail pattern
- [x] Compare eligible adjacent Outlook windows without forcing unsupported conclusions
- [x] Generate exact-address lost-contact candidates with explainable scores
- [x] Generate deterministic archive-specific surprise cards
- [x] Produce a private masked correspondence archaeology report
- [x] Produce the experimental private GhostLynks evidence artifact
- [x] Produce a bounded reveal-free sanitized review
- [ ] Manually review the private archaeology report
- [ ] Manually review the sanitized archaeology report

See `docs/olm-parser-spike.md` for feasibility findings and the next experiment.
