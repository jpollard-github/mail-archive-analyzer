# Historical project ledger

This completed chronological checklist is preserved for project history. It is not the current work list; use `TODO.md` for current tasks.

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

- [x] Define and implement the Phase 5A local-only Calendar privacy boundary

### Deferred Google Contacts source adapter

- [x] Define and implement the Phase 5A local-only Contacts privacy boundary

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
- [x] Manually review the private archaeology report (July 22, 2026)
- [x] Manually review the sanitized archaeology report (July 22, 2026)

## Phase 4.5: evidence lock-in and review packets

- [x] Preserve private provisional early insights
- [x] Separate individual Outlook-window eligibility from comparison usability
- [x] Render years as plain four-digit strings
- [x] Add ratio-only and volume-aware reciprocity rankings
- [x] Enrich candidates with existing folder and Gmail-label evidence
- [x] Add deterministic self, organization/service, alias-fragmentation, and bulk-conflict review flags
- [x] Produce private lost-contact and bulk-heuristic review files
- [x] Produce the private masked archaeology supplement
- [x] Add an allowlisted private Phase 4 review-packet workflow
- [ ] Manually review the corrected private archaeology report
- [ ] Manually review the private Phase 4.5 supplement
- [ ] Manually review candidate flags and decisions
- [ ] Manually inspect the private review-packet manifest and listing

## Phase 4.7: evidence semantics and true packet bounds

- [x] Keep the base archaeology summary immutable and write a provenance-linked enriched summary
- [x] Replace weak self-name substring matching with explicit or corroborated evidence
- [x] Separate owned-address candidates from proxy, service, shared-mailbox, and display-name-only associations
- [x] Restrict HTML reveal payloads to private labels actually rendered
- [x] Add semantic navigation, readable metric names, metric-aware formatting, table headers, report findings, and corrected numbering
- [x] Produce explicit bounded-summary and bounded-context artifacts with selection and truncation metadata
- [x] Require exactly eight private early-insight documents, including the Phase 4.7 correction record
- [x] Compress the private packet, clarify manifest counts and self-reference, and enforce a default size cap
- [x] Add metadata-only deep-context preflight and a tracked storage contract
- [ ] Manually review the Phase 4.7 private outputs and packet

## Phase 5A: deep-context extraction foundation

- [x] Complete and record the Phase 4.7 closeout gate
- [x] Add interruption-safe run state and resource/source-integrity preflight
- [x] Probe all eight required payload and attachment-reference families
- [x] Reconcile full Outlook and Gmail message context streams
- [x] Extract source-separated Outlook and Google Contacts
- [x] Extract source-separated Outlook and Google Calendar without recurrence expansion
- [x] Validate reversible canonical-text spans
- [x] Build thread-header evidence without canonical conversation merging
- [x] Build identity evidence and leave all self candidates unselected
- [x] Reconcile source rows and compressed/uncompressed stream sizes
- [x] Generate the masked bounded quality report
- [x] Generate the allowlisted `deep-extraction-quality` private packet
- [x] Manually review the Phase 5A checklist and decide whether Phase 5B is authorized

## Phase 5A.1: deep-context integrity repair

- [x] Correct Outlook nominal-plain HTML classification and audit body sources
- [x] Normalize Outlook Contact notes and Calendar descriptions
- [x] Parse and reconcile grouped Google vCard properties
- [x] Classify all Google Calendar physical-line anomalies
- [x] Separate Outlook Calendar parse and recurrence counters
- [x] Normalize Calendar organizer and attendee evidence
- [x] Reconcile logical Outlook references with physical ZIP entries without opening binaries
- [x] Add stratified anomaly-focused quality samples and message-coverage exceptions
- [x] Tighten signature, history, and weak thread evidence
- [x] Regenerate identity evidence without creating a person map or address merge
- [x] Add the bounded `deep-context-integrity` packet
- [x] Complete the sixteen-item manual integrity-review checklist before Phase 5B

## Phase 5A.2: evidence recovery and integrity closeout

- [x] Classify and reconcile every previously failed readable representation
- [x] Audit all canonical message, Contact-note, and Calendar-description text for active markup residue
- [x] Replace single-reason sample selection with multi-reason rows and a class-coverage matrix
- [x] Separate attachment first/all matches, logical declared bytes, physical ZIP bytes, and match evidence
- [x] Detect duplicate ZIP paths and use occurrence-qualified physical identities
- [x] Preserve authoritative configured self ownership without selecting new addresses
- [x] Add bounded signature-evidence distributions, warnings, and masked review samples
- [x] Audit Outlook Contact fields and correct photo-flag semantics
- [x] Reconcile Google PHOTO occurrences as preserved metadata
- [x] Separate source parse status from readable-representation status
- [x] Preserve and reconcile noncanonical thread evidence
- [x] Add the pending human integrity-closeout artifact and bounded closeout packet
- [x] Replace the incomparable inventory/probe family labels with a computed required-probe integrity gate
- [x] Add a create-once private 28-item human decision template bound to current packet and run-state hashes
- [x] Add deterministic decision application, packet revalidation, safety acknowledgements, and a masked completed report
- [x] Document the local human closeout sequence and future Phase 5B evidence boundaries
- [x] Manually complete every Phase 5A.1 and Phase 5A.2 closeout decision before Phase 5B

## Phase 5B: conservative person resolution and mailbox atlas

- [x] Validate the completed Phase 5A human closeout gate
- [x] Audit explicitly confirmed self-identity additions against existing derived streams
- [x] Build exact-address cross-source mailbox entities without natural-person claims
- [x] Preserve source-separated counts, names, dates, Contact, Calendar, signature, folder, and label evidence
- [x] Create only pairwise person-resolution candidates without transitive merging
- [x] Keep service, organization, shared, role, self, signature, phone, fax, name, and timeline cautions visible
- [x] Reconcile mailbox IDs, candidate references, source totals, and the no-accepted-map boundary
- [x] Create the hash-bound private candidate decision template once with every item pending
- [x] Generate the masked private person-resolution report
- [x] Generate the source-separated mailbox-level correspondent atlas preview
- [x] Add the bounded `phase5b-person-resolution` private packet profile
- [x] Add synthetic safety, packet, and repository-review exclusion tests
- [x] Superseded: the repaired independent candidate queue contains zero rows, so no candidate review is pending

## Phase 5B.1: candidate-quality repair and mailbox-first analysis gate

- [x] Make display name, timeline, folder, label, frequency, signature, phone, fax, Calendar, thread, and activity evidence corroborating-only
- [x] Restrict candidate formation to existing explicit private maps and exact same-record Contact co-membership
- [x] Replace same-name pairwise cliques with bounded connected-component alias signals
- [x] Add the before/after candidate-inflation audit
- [x] Add exact-hash, zero-human-edit decision-template supersession
- [x] Reconcile independent candidates, alias-signal exclusions, source boundaries, and the no-accepted-map boundary
- [x] Separate decision candidates, alias signals, service risks, and mailbox-first limitations in masked reports and atlas
- [x] Add mailbox-first Phase 5C readiness while keeping person-resolved readiness false
- [x] Update the bounded private packet and repository-review exclusions

## Phase 5C.0: input contract and metric specification

- [x] Bind the exact Phase 5B.1 completion fields, packet hashes, nonprivate counts, run-state hash, and decision metadata
- [x] Inventory existing ignored derived inputs by hash, bytes, rows, source scope, and schema paths without retaining sample values
- [x] Define exact-mailbox, existing explicit-map, and unresolved-fragmentation identity units
- [x] Record deterministic metric specification v1 and bounded later-text caps without calculating real results
- [x] Record ready, partial, and blocked status for all ten proposed question sections with Questions 6–8 failing closed
- [x] Add a separate atomic, private, stale-refusing Phase 5C run state without mutating the Phase 5A/5B run state
- [x] Generate the ignored Phase 5C.0 contract JSON, metric JSON, HTML feasibility report, and completion artifact
- [x] Keep human-question analysis, excerpts, evidence cards, final report/checklist, and private packet out of Phase 5C.0
- [x] Refactor the tracked identity and mailbox-analysis foundation into semantic modules and commands
- [x] Correct future readiness semantics for optional person-map enrichment and noncanonical thread evidence
- [x] Add relative future run-state paths, a diagnostic privacy truth record, and the bounded mailbox-analysis contract review packet
- [x] Add fictional tests for corroborating-only names, Contact candidates, supersession, empty queues, and readiness
- [x] Superseded: the corrected independent candidate queue contains zero rows, so no candidate review is pending

See [OLM parser spike](olm-parser-spike.md) for the historical feasibility findings.
