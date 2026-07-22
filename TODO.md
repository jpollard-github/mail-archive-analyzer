# TODO

## Immediate experiment

- [x] Inventory the archive and record exact size
- [x] Confirm the archive opens or lists non-destructively
- [x] Identify a reliable local OLM folder-counting strategy
- [x] Enumerate folder paths
- [x] Produce a counts-only folder summary
- [ ] Manually confirm several expected Outlook folders are present

## Next metadata phase

- [ ] Extract dates and message IDs
- [ ] Normalize records to deterministic NDJSON
- [ ] Count messages by year and folder
- [ ] Add parser fixture-based tests
- [ ] Decide redaction rules for shareable summaries

## Deferred

- [ ] Sender and domain analysis
- [ ] Correspondence timelines
- [ ] Attachment analysis
- [ ] Subject vocabulary analysis
- [ ] Message-body analysis (requires an explicit privacy decision)
- [ ] Local HTML report
- [ ] GhostLynks export experiment
- [ ] AI analysis, cloud storage, or public reporting (requires an explicit future request)

See `docs/olm-parser-spike.md` for feasibility findings and the next experiment.
