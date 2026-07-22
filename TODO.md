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
- [ ] Gmail/MBOX merge
- [ ] AI analysis, cloud storage, or public reporting (requires an explicit future request)

See `docs/olm-parser-spike.md` for feasibility findings and the next experiment.
