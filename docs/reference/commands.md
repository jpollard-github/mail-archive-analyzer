# Command reference

Use the semantic dispatcher:

```sh
npm run mail -- help
npm run mail -- <group> <command> [arguments]
```

The catalog is orchestration metadata only. It dispatches to the existing TypeScript and Python entry points; it does not duplicate extraction or analysis logic. Commands marked **internal** or **historical** exist for reproducibility and should not be run as a normal workflow without reviewing their focused documentation.

## Canonical commands

| Command | Purpose | Required inputs | Principal outputs | Reads source archives | Writes private outputs | Rerunnable | Classification |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `npm run mail -- analysis activity` | Generate monthly, annual, lifecycle, and activity-pulse aggregates. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- analysis contract-entry` | Validate the immutable mailbox-analysis contract entry bindings. | Existing derived inputs documented by the command | Validation status and ignored contract entry artifact | no | yes | conditional | internal |
| `npm run mail -- analysis contract-generate` | Generate the contract-only input inventory and metric specification. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- analysis contract-packet` | Export the strict mailbox-analysis-contract review packet. | Existing derived inputs documented by the command | working/review-packets/mail-analysis-private-mailbox-analysis-contract-*.zip | no | yes | yes | normal |
| `npm run mail -- analysis correspondents` | Generate private correspondent timelines and indicators. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- analysis readiness` | Write the historical mailbox-analysis readiness completion. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | historical |
| `npm run mail -- analysis years` | Summarize metadata rows by year and folder. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- archaeology analyze` | Build source-separated correspondence archaeology observations. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- archaeology closeout` | Run the historical Phase 4.7 closeout check. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | historical |
| `npm run mail -- archaeology evidence` | Generate bounded archaeology evidence and review flags. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- archaeology evidence-report` | Render the masked archaeology evidence supplement. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- archaeology preflight` | Generate the historical deep-context preflight from existing inventories. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | historical |
| `npm run mail -- archaeology report` | Render the masked correspondence archaeology report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- archaeology sanitized-review` | Export the bounded reveal-free archaeology review. | Existing derived inputs documented by the command | working/sanitized-review/correspondence-archaeology/ | no | no | yes | normal |
| `npm run mail -- archive correspondents-extract` | Stream the private OLM envelope correspondent index. | OLM archive path argument | working/message-correspondents.ndjson | yes | yes | yes | internal |
| `npm run mail -- archive correspondents-probe` | Probe OLM envelope correspondent fields. | OLM archive path argument | Aggregate diagnostics on stdout | yes | no | yes | internal |
| `npm run mail -- archive folders` | Enumerate counts-only OLM folder paths. | OLM archive path argument | working/folder-summary.json | yes | yes | yes | normal |
| `npm run mail -- archive inspect` | Inspect archive metadata and its leading signature without extraction. | Archive path argument | Aggregate diagnostics on stdout | yes | no | yes | normal |
| `npm run mail -- archive inventory` | Inventory OLM central-directory families and storage sizes. | OLM archive path argument | working/archive-family-summary.json | yes | yes | yes | normal |
| `npm run mail -- archive metadata-extract` | Stream normalized OLM message metadata. | OLM archive path argument | working/message-metadata.ndjson | yes | yes | yes | internal |
| `npm run mail -- archive metadata-probe` | Probe a deterministic sample of OLM message metadata. | OLM archive path argument | Aggregate diagnostics on stdout | yes | no | yes | internal |
| `npm run mail -- contacts macos extract` | Extract all readable public macOS Contacts fields and preserve staged vCards and local assets privately. | Authorized local macOS Contacts store; Staged aggregate VCF, .abbu package, and raw AddressBook directory under private-data/contacts/macos/ | working/context/macos-contacts.ndjson.gz; working/context/macos-contacts-raw-vcard.ndjson.gz; working/context/macos-contact-handle-index.json; working/context/macos-contacts-summary.md; Private extracted vCards and images under private-data/contacts/macos/ | yes | yes | yes | normal |
| `npm run mail -- contacts macos status` | Print aggregate-only status for the completed private macOS Contacts extraction. | working/context/macos-contacts-extraction.json | Aggregate diagnostics on stdout | no | no | yes | normal |
| `npm run mail -- context interview` | Capture private human-supplied context for future interpretation without reading archive data. | Optional existing working/context/human-context.json | working/context/human-context.json; working/context/human-context-summary.md | no | yes | yes | normal |
| `npm run mail -- deep-context apply-decisions` | Validate and apply completed integrity decisions. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | historical |
| `npm run mail -- deep-context closeout-packet` | Export the integrity-closeout private packet. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | historical |
| `npm run mail -- deep-context gmail-messages` | Run the Gmail message deep-context source stage. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | conditional | internal |
| `npm run mail -- deep-context google-calendar` | Run the Google Calendar source stage. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | conditional | internal |
| `npm run mail -- deep-context google-contacts` | Run the Google Contacts source stage. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | conditional | internal |
| `npm run mail -- deep-context identity-evidence` | Build bounded identity evidence without selecting owners or people. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- deep-context integrity-audit` | Run representation and coverage integrity audits. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- deep-context integrity-closeout` | Generate the pending historical integrity-closeout review. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | historical |
| `npm run mail -- deep-context integrity-packet` | Export the deep-context-integrity private packet. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | historical |
| `npm run mail -- deep-context outlook-calendar` | Run the Outlook Calendar source stage. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | conditional | internal |
| `npm run mail -- deep-context outlook-contacts` | Run the Outlook Contacts source stage. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | conditional | internal |
| `npm run mail -- deep-context outlook-messages` | Run the Outlook message deep-context source stage. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | conditional | internal |
| `npm run mail -- deep-context prepare-decisions` | Create the historical hash-bound integrity decision template. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | create-once | historical |
| `npm run mail -- deep-context probe` | Probe authorized deep-context payload families. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | yes | internal |
| `npm run mail -- deep-context quality-packet` | Export the deep-extraction-quality private packet. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | historical |
| `npm run mail -- deep-context quality-report` | Generate the bounded masked deep-context quality report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- deep-context reconcile` | Reconcile deep-context source and derived counts. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- deep-context resource-preflight` | Validate local resources and source metadata before deep-context work. | Existing derived inputs documented by the command | Ignored local output under working/ | yes | yes | yes | internal |
| `npm run mail -- deep-context segmentation` | Validate authored-text segmentation from existing derived content. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- deep-context thread-evidence` | Build bounded noncanonical thread evidence. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | internal |
| `npm run mail -- gmail closeout` | Reconcile Gmail bridge diagnostics. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | internal |
| `npm run mail -- gmail correspondents` | Build Gmail correspondent timelines. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail coverage` | Compare Gmail and Outlook coverage. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail coverage-report` | Render the masked Gmail coverage report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail direction` | Classify Gmail directions from explicit self identities. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail extract` | Stream Gmail header metadata from authorized Takeout members. | Takeout ZIP path arguments | working/gmail-message-metadata.ndjson | yes | yes | yes | internal |
| `npm run mail -- gmail overlap` | Calculate exact normalized Message-ID overlap. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail probe` | Probe the Gmail MBOX variant with bounded diagnostics. | Takeout ZIP path arguments | Aggregate diagnostics on stdout | yes | no | yes | internal |
| `npm run mail -- gmail source-analysis` | Align only exact mailboxes across Gmail and Outlook while preserving source counts. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail source-report` | Render the masked correspondent-source report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- gmail source-review` | Export the reveal-free correspondent-source review. | Existing derived inputs documented by the command | working/sanitized-review/gmail-correspondents/ | no | no | yes | normal |
| `npm run mail -- gmail takeout-inventory` | Inventory Google Takeout central directories without opening payload members. | Takeout ZIP path arguments | working/google-takeout-inventory.json | yes | yes | yes | normal |
| `npm run mail -- identity apply-owner-review` | Apply explicit reviewed self-identity selections. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity apply-self` | Apply explicitly confirmed self identities to existing derived rows. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity atlas` | Build the source-separated mailbox atlas preview. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity candidates` | Generate conservative independent person-resolution candidates. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity direction` | Recompute Outlook direction from explicit self identities. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- identity mailbox-index` | Build exact-address mailbox entities. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity normalize-names` | Apply conservative reversible display-name normalization. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- identity packet` | Export the bounded historical person-resolution review packet. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | historical |
| `npm run mail -- identity people-summary` | Summarize explicitly mapped people and unmapped mailboxes. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- identity prepare-decisions` | Create the hash-bound private person-resolution decision template. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | create-once | normal |
| `npm run mail -- identity prepare-owner-review` | Create an unselected private self-identity checklist. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | create-once | normal |
| `npm run mail -- identity reconcile` | Reconcile mailbox and candidate safety invariants. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity report` | Render the masked person-resolution review report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | conditional | normal |
| `npm run mail -- identity unicode-audit` | Audit correspondent Unicode without globally replacing display names. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- identity validate-entry` | Validate the completed closeout before identity operations. | Existing derived inputs documented by the command | Validation status on stdout | no | no | yes | normal |
| `npm run mail -- identity validate-person-map` | Validate an explicit private person map. | Existing derived inputs documented by the command | Validation status on stdout | no | no | yes | normal |
| `npm run mail -- imessage inventory` | Create a read-only aggregate inventory of a complete local macOS Messages snapshot without selecting body columns or opening attachment contents. | private-data/imessage/Messages/chat.db; Sibling chat.db-wal and chat.db-shm when present; private-data/imessage/Messages/Attachments/ for referenced-file presence and size checks | working/context/imessage-inventory.json; working/context/imessage-inventory-summary.md | yes | yes | yes | normal |
| `npm run mail -- imessage match-contacts` | Match iMessage handles to unified macOS Contact cards using exact normalized values only. | private-data/imessage/Messages/chat.db and snapshot sidecars; working/context/imessage-inventory.json; working/context/macos-contact-handle-index.json; Optional existing private-data/imessage/handle-person-map.json | working/context/imessage-contact-matches.json; working/context/imessage-contact-match-summary.md | yes | yes | yes | normal |
| `npm run mail -- imessage review-handles` | Privately review only ambiguous, unmatched, non-contact, or manually overridden iMessage-handle exceptions by default. | private-data/imessage/Messages/chat.db; Sibling chat.db-wal and chat.db-shm when present; working/context/imessage-inventory.json; working/context/imessage-contact-matches.json; Optional existing private-data/imessage/handle-person-map.json | private-data/imessage/handle-person-map.json; working/context/imessage-handle-review-summary.md | yes | yes | yes | normal |
| `npm run mail -- mail report` | Run the legacy inventory, activity analysis, and activity-report workflow. | private-data/jason.olm and existing metadata outputs | working/archive-family-summary.json; working/activity-summary.json; working/mail-activity-report.html | yes | yes | yes | normal |
| `npm run mail -- questions corresponded-most` | Answer who the user corresponded with most; prepare or apply its bounded correction review with an explicit mode. | Bound mailbox entities, mailbox summary, alias signals, input contract, completion, and metric specification | working/questions/corresponded-most/; working/review-packets/mail-analysis-private-corresponded-most-*.zip; working/review-packets/mail-analysis-private-corresponded-most-reviewed-*.zip | no | yes | yes | normal |
| `npm run mail -- questions relationship-meaning-trial` | Run the bounded two-person relationship-meaning trial from exact private bindings and existing derived authored-message streams. | Hash-bound working/context/human-context.json and human-context-summary.md; Existing reviewed Question 1 overlay artifacts; Exact private address bindings supplied as command arguments; Existing derived Outlook and Gmail message indexes and message-content streams | working/answers/relationship-meaning-trial/; working/review-packets/mail-analysis-private-relationship-meaning-trial-*.zip | no | yes | yes | normal |
| `npm run mail -- report activity` | Render the private masked activity report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- report correspondents` | Render the private masked correspondent report. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- review private-analysis` | Export an explicitly allowlisted private analysis review profile. | Existing derived inputs documented by the command | Ignored local output under working/ | no | yes | yes | normal |
| `npm run mail -- review sanitized` | Export the legacy sanitized review bundle. | Existing derived inputs documented by the command | working/sanitized-review/ | no | no | yes | normal |

## Former npm script migration

| Former script | Current command |
| --- | --- |
| `npm run analyze:activity` | `npm run mail -- analysis activity` |
| `npm run analyze:correspondence-archaeology` | `npm run mail -- archaeology analyze` |
| `npm run analyze:correspondent-sources` | `npm run mail -- gmail source-analysis` |
| `npm run analyze:correspondents` | `npm run mail -- analysis correspondents` |
| `npm run analyze:direction` | `npm run mail -- identity direction` |
| `npm run analyze:gmail-closeout` | `npm run mail -- gmail closeout` |
| `npm run analyze:gmail-correspondents` | `npm run mail -- gmail correspondents` |
| `npm run analyze:gmail-coverage` | `npm run mail -- gmail coverage` |
| `npm run analyze:gmail-direction` | `npm run mail -- gmail direction` |
| `npm run analyze:gmail-overlap` | `npm run mail -- gmail overlap` |
| `npm run analyze:people` | `npm run mail -- identity people-summary` |
| `npm run analyze:years` | `npm run mail -- analysis years` |
| `npm run archive:correspondents` | `npm run mail -- archive correspondents-extract` |
| `npm run archive:correspondents:probe` | `npm run mail -- archive correspondents-probe` |
| `npm run archive:folders` | `npm run mail -- archive folders` |
| `npm run archive:inspect` | `npm run mail -- archive inspect` |
| `npm run archive:inventory` | `npm run mail -- archive inventory` |
| `npm run archive:metadata` | `npm run mail -- archive metadata-extract` |
| `npm run archive:metadata:probe` | `npm run mail -- archive metadata-probe` |
| `npm run audit:correspondent-unicode` | `npm run mail -- identity unicode-audit` |
| `npm run closeout:phase47` | `npm run mail -- archaeology closeout` |
| `npm run deep-context:apply-integrity-decisions` | `npm run mail -- deep-context apply-decisions` |
| `npm run deep-context:identity-evidence` | `npm run mail -- deep-context identity-evidence` |
| `npm run deep-context:integrity-audit` | `npm run mail -- deep-context integrity-audit` |
| `npm run deep-context:integrity-closeout` | `npm run mail -- deep-context integrity-closeout` |
| `npm run deep-context:integrity-closeout-packet` | `npm run mail -- deep-context closeout-packet` |
| `npm run deep-context:integrity-packet` | `npm run mail -- deep-context integrity-packet` |
| `npm run deep-context:prepare-integrity-decisions` | `npm run mail -- deep-context prepare-decisions` |
| `npm run deep-context:probe` | `npm run mail -- deep-context probe` |
| `npm run deep-context:quality-packet` | `npm run mail -- deep-context quality-packet` |
| `npm run deep-context:quality-report` | `npm run mail -- deep-context quality-report` |
| `npm run deep-context:reconcile` | `npm run mail -- deep-context reconcile` |
| `npm run deep-context:resource-preflight` | `npm run mail -- deep-context resource-preflight` |
| `npm run deep-context:thread-evidence` | `npm run mail -- deep-context thread-evidence` |
| `npm run deep-context:validate-segmentation` | `npm run mail -- deep-context segmentation` |
| `npm run export:correspondence-archaeology-review` | `npm run mail -- archaeology sanitized-review` |
| `npm run export:correspondent-source-review` | `npm run mail -- gmail source-review` |
| `npm run export:private-analysis-review` | `npm run mail -- review private-analysis` |
| `npm run export:sanitized-review` | `npm run mail -- review sanitized` |
| `npm run generate:archaeology-evidence` | `npm run mail -- archaeology evidence` |
| `npm run generate:deep-context-preflight` | `npm run mail -- archaeology preflight` |
| `npm run gmail:extract` | `npm run mail -- gmail extract` |
| `npm run gmail:extract-context` | `npm run mail -- deep-context gmail-messages` |
| `npm run gmail:probe` | `npm run mail -- gmail probe` |
| `npm run google:extract-calendar` | `npm run mail -- deep-context google-calendar` |
| `npm run google:extract-contacts` | `npm run mail -- deep-context google-contacts` |
| `npm run identities:apply-review` | `npm run mail -- identity apply-owner-review` |
| `npm run identities:prepare-review` | `npm run mail -- identity prepare-owner-review` |
| `npm run identity:atlas` | `npm run mail -- identity atlas` |
| `npm run identity:candidates` | `npm run mail -- identity candidates` |
| `npm run identity:entry-gate` | `npm run mail -- identity validate-entry` |
| `npm run identity:mailbox-index` | `npm run mail -- identity mailbox-index` |
| `npm run identity:packet` | `npm run mail -- identity packet` |
| `npm run identity:prepare-decisions` | `npm run mail -- identity prepare-decisions` |
| `npm run identity:reconcile` | `npm run mail -- identity reconcile` |
| `npm run identity:report` | `npm run mail -- identity report` |
| `npm run identity:self-identities` | `npm run mail -- identity apply-self` |
| `npm run lint` | `npm run lint` |
| `npm run mail:report` | `npm run mail -- mail report` |
| `npm run mailbox-analysis:contract:entry` | `npm run mail -- analysis contract-entry` |
| `npm run mailbox-analysis:contract:generate` | `npm run mail -- analysis contract-generate` |
| `npm run mailbox-analysis:contract:packet` | `npm run mail -- analysis contract-packet` |
| `npm run mailbox-analysis:readiness` | `npm run mail -- analysis readiness` |
| `npm run normalize:correspondent-names` | `npm run mail -- identity normalize-names` |
| `npm run outlook:extract-calendar` | `npm run mail -- deep-context outlook-calendar` |
| `npm run outlook:extract-contacts` | `npm run mail -- deep-context outlook-contacts` |
| `npm run outlook:extract-context` | `npm run mail -- deep-context outlook-messages` |
| `npm run people:validate-map` | `npm run mail -- identity validate-person-map` |
| `npm run phase5b:atlas` | `npm run mail -- identity atlas` |
| `npm run phase5b:candidate-quality` | `npm run mail -- identity candidates` |
| `npm run phase5b:entry-gate` | `npm run mail -- identity validate-entry` |
| `npm run phase5b:mailbox-entities` | `npm run mail -- identity mailbox-index` |
| `npm run phase5b:mailbox-first` | `npm run mail -- analysis readiness` |
| `npm run phase5b:packet` | `npm run mail -- identity packet` |
| `npm run phase5b:person-candidates` | `npm run mail -- identity candidates` |
| `npm run phase5b:prepare-decisions` | `npm run mail -- identity prepare-decisions` |
| `npm run phase5b:reconcile` | `npm run mail -- identity reconcile` |
| `npm run phase5b:report` | `npm run mail -- identity report` |
| `npm run phase5b:self-identities` | `npm run mail -- identity apply-self` |
| `npm run phase5c:entry-gate` | `npm run mail -- analysis contract-entry` |
| `npm run phase5c:input-contract` | `npm run mail -- analysis contract-generate` |
| `npm run refresh:archaeology-evidence` | `npm run mail -- archaeology evidence` |
| `npm run report:activity` | `npm run mail -- report activity` |
| `npm run report:archaeology-evidence` | `npm run mail -- archaeology evidence-report` |
| `npm run report:correspondence-archaeology` | `npm run mail -- archaeology report` |
| `npm run report:correspondent-sources` | `npm run mail -- gmail source-report` |
| `npm run report:correspondents` | `npm run mail -- report correspondents` |
| `npm run report:gmail-coverage` | `npm run mail -- gmail coverage-report` |
| `npm run takeout:inventory` | `npm run mail -- gmail takeout-inventory` |
| `npm run test` | `npm test` |
| `npm run test:identity` | `npm run test:identity` |
| `npm run test:mailbox-analysis-contract` | `npm run test:mailbox-analysis-contract` |
| `npm run test:phase5b` | `npm run test:identity` |
| `npm run test:phase5c` | `npm run test:mailbox-analysis-contract` |
| `npm run test:python` | `npm run test:python` |
| `npm run typecheck` | `npm run typecheck` |
| `npm run verify` | `npm run verify` |
| `npm run verify:fast` | `npm run verify:fast` |
| `npm run zip:repo-review` | `npm run zip:repo-review` |
