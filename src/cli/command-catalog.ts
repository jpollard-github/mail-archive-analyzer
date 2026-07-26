export type RerunPolicy = 'yes' | 'conditional' | 'create-once';
export type CommandClassification = 'normal' | 'internal' | 'historical';

export type CommandStep = {
  runtime: 'node' | 'python3';
  target: string;
  fixedArguments?: readonly string[];
  acceptsUserArguments?: boolean;
};

export type MailArchiveCommand = {
  command: string;
  purpose: string;
  requiredInputs: readonly string[];
  principalOutputs: readonly string[];
  readsSourceArchives: boolean;
  writesPrivateOutputs: boolean;
  rerunnable: RerunPolicy;
  classification: CommandClassification;
  steps: readonly CommandStep[];
  legacyScripts: readonly string[];
};

const node = (
  target: string,
  fixedArguments: readonly string[] = [],
): CommandStep => ({
  runtime: 'node',
  target,
  fixedArguments,
  acceptsUserArguments: true,
});

const python = (
  target: string,
  fixedArguments: readonly string[] = [],
): CommandStep => ({
  runtime: 'python3',
  target,
  fixedArguments,
  acceptsUserArguments: true,
});

const define = (
  command: string,
  purpose: string,
  steps: readonly CommandStep[],
  legacyScripts: readonly string[],
  options: Partial<Pick<
    MailArchiveCommand,
    | 'requiredInputs'
    | 'principalOutputs'
    | 'readsSourceArchives'
    | 'writesPrivateOutputs'
    | 'rerunnable'
    | 'classification'
  >> = {},
): MailArchiveCommand => ({
  command,
  purpose,
  requiredInputs: options.requiredInputs ?? ['Existing derived inputs documented by the command'],
  principalOutputs: options.principalOutputs ?? ['Ignored local output under working/'],
  readsSourceArchives: options.readsSourceArchives ?? false,
  writesPrivateOutputs: options.writesPrivateOutputs ?? true,
  rerunnable: options.rerunnable ?? 'yes',
  classification: options.classification ?? 'normal',
  steps,
  legacyScripts,
});

export const MAIL_ARCHIVE_COMMANDS: readonly MailArchiveCommand[] = [
  define('archive inspect', 'Inspect archive metadata and its leading signature without extraction.', [node('src/cli/inspect-archive.ts')], ['archive:inspect'], {
    requiredInputs: ['Archive path argument'],
    principalOutputs: ['Aggregate diagnostics on stdout'],
    readsSourceArchives: true,
    writesPrivateOutputs: false,
  }),
  define('archive folders', 'Enumerate counts-only OLM folder paths.', [node('src/cli/summarize-folders.ts')], ['archive:folders'], {
    requiredInputs: ['OLM archive path argument'],
    principalOutputs: ['working/folder-summary.json'],
    readsSourceArchives: true,
  }),
  define('archive inventory', 'Inventory OLM central-directory families and storage sizes.', [python('scripts/olm_inventory.py')], ['archive:inventory'], {
    requiredInputs: ['OLM archive path argument'],
    principalOutputs: ['working/archive-family-summary.json'],
    readsSourceArchives: true,
  }),
  define('archive metadata-probe', 'Probe a deterministic sample of OLM message metadata.', [python('scripts/olm_metadata.py', ['probe'])], ['archive:metadata:probe'], {
    requiredInputs: ['OLM archive path argument'],
    principalOutputs: ['Aggregate diagnostics on stdout'],
    readsSourceArchives: true,
    writesPrivateOutputs: false,
    classification: 'internal',
  }),
  define('archive metadata-extract', 'Stream normalized OLM message metadata.', [python('scripts/olm_metadata.py', ['extract'])], ['archive:metadata'], {
    requiredInputs: ['OLM archive path argument'],
    principalOutputs: ['working/message-metadata.ndjson'],
    readsSourceArchives: true,
    classification: 'internal',
  }),
  define('archive correspondents-probe', 'Probe OLM envelope correspondent fields.', [python('scripts/olm_correspondents.py', ['probe'])], ['archive:correspondents:probe'], {
    requiredInputs: ['OLM archive path argument'],
    principalOutputs: ['Aggregate diagnostics on stdout'],
    readsSourceArchives: true,
    writesPrivateOutputs: false,
    classification: 'internal',
  }),
  define('archive correspondents-extract', 'Stream the private OLM envelope correspondent index.', [python('scripts/olm_correspondents.py', ['extract'])], ['archive:correspondents'], {
    requiredInputs: ['OLM archive path argument'],
    principalOutputs: ['working/message-correspondents.ndjson'],
    readsSourceArchives: true,
    classification: 'internal',
  }),

  define('gmail takeout-inventory', 'Inventory Google Takeout central directories without opening payload members.', [python('scripts/google_takeout.py', ['inventory'])], ['takeout:inventory'], {
    requiredInputs: ['Takeout ZIP path arguments'],
    principalOutputs: ['working/google-takeout-inventory.json'],
    readsSourceArchives: true,
  }),
  define('gmail probe', 'Probe the Gmail MBOX variant with bounded diagnostics.', [python('scripts/google_takeout.py', ['probe'])], ['gmail:probe'], {
    requiredInputs: ['Takeout ZIP path arguments'],
    principalOutputs: ['Aggregate diagnostics on stdout'],
    readsSourceArchives: true,
    writesPrivateOutputs: false,
    classification: 'internal',
  }),
  define('gmail extract', 'Stream Gmail header metadata from authorized Takeout members.', [python('scripts/google_takeout.py', ['extract'])], ['gmail:extract'], {
    requiredInputs: ['Takeout ZIP path arguments'],
    principalOutputs: ['working/gmail-message-metadata.ndjson'],
    readsSourceArchives: true,
    classification: 'internal',
  }),
  define('gmail direction', 'Classify Gmail directions from explicit self identities.', [node('src/cli/analyze-gmail-direction.ts')], ['analyze:gmail-direction']),
  define('gmail overlap', 'Calculate exact normalized Message-ID overlap.', [node('src/cli/analyze-gmail-overlap.ts')], ['analyze:gmail-overlap']),
  define('gmail coverage', 'Compare Gmail and Outlook coverage.', [node('src/cli/analyze-gmail-coverage.ts')], ['analyze:gmail-coverage']),
  define('gmail closeout', 'Reconcile Gmail bridge diagnostics.', [node('src/cli/analyze-gmail-closeout.ts')], ['analyze:gmail-closeout'], { classification: 'internal' }),
  define('gmail correspondents', 'Build Gmail correspondent timelines.', [node('src/cli/analyze-gmail-correspondents.ts')], ['analyze:gmail-correspondents']),
  define('gmail source-analysis', 'Align only exact mailboxes across Gmail and Outlook while preserving source counts.', [node('src/cli/analyze-correspondent-sources.ts')], ['analyze:correspondent-sources']),
  define('gmail coverage-report', 'Render the masked Gmail coverage report.', [node('src/cli/generate-gmail-coverage-report.ts')], ['report:gmail-coverage']),
  define('gmail source-report', 'Render the masked correspondent-source report.', [node('src/cli/generate-correspondent-source-report.ts')], ['report:correspondent-sources']),
  define('gmail source-review', 'Export the reveal-free correspondent-source review.', [node('src/cli/export-correspondent-source-review.ts')], ['export:correspondent-source-review'], {
    principalOutputs: ['working/sanitized-review/gmail-correspondents/'],
    writesPrivateOutputs: false,
  }),

  define('archaeology analyze', 'Build source-separated correspondence archaeology observations.', [node('src/cli/analyze-correspondence-archaeology.ts')], ['analyze:correspondence-archaeology']),
  define('archaeology report', 'Render the masked correspondence archaeology report.', [node('src/cli/generate-correspondence-archaeology-report.ts')], ['report:correspondence-archaeology']),
  define('archaeology sanitized-review', 'Export the bounded reveal-free archaeology review.', [node('src/cli/export-correspondence-archaeology-review.ts')], ['export:correspondence-archaeology-review'], {
    principalOutputs: ['working/sanitized-review/correspondence-archaeology/'],
    writesPrivateOutputs: false,
  }),
  define('archaeology evidence', 'Generate bounded archaeology evidence and review flags.', [node('src/cli/generate-archaeology-evidence.ts')], ['generate:archaeology-evidence', 'refresh:archaeology-evidence']),
  define('archaeology evidence-report', 'Render the masked archaeology evidence supplement.', [node('src/cli/report-archaeology-evidence.ts')], ['report:archaeology-evidence']),
  define('archaeology preflight', 'Generate the historical deep-context preflight from existing inventories.', [node('src/cli/generate-deep-context-preflight.ts')], ['generate:deep-context-preflight'], {
    classification: 'historical',
  }),
  define('archaeology closeout', 'Run the historical Phase 4.7 closeout check.', [node('src/cli/closeout-phase47.ts')], ['closeout:phase47'], {
    classification: 'historical',
  }),

  define('context interview', 'Capture private human-supplied context for future interpretation without reading archive data.', [python('scripts/human_context_interview.py')], [], {
    requiredInputs: ['Optional existing working/context/human-context.json'],
    principalOutputs: [
      'working/context/human-context.json',
      'working/context/human-context-summary.md',
    ],
    readsSourceArchives: false,
    writesPrivateOutputs: true,
    rerunnable: 'yes',
  }),

  define('contacts macos extract', 'Extract all readable public macOS Contacts fields and preserve staged vCards and local assets privately.', [python('scripts/macos_contacts_extract.py', ['extract'])], [], {
    requiredInputs: [
      'Authorized local macOS Contacts store',
      'Staged aggregate VCF, .abbu package, and raw AddressBook directory under private-data/contacts/macos/',
    ],
    principalOutputs: [
      'working/context/macos-contacts.ndjson.gz',
      'working/context/macos-contacts-raw-vcard.ndjson.gz',
      'working/context/macos-contact-handle-index.json',
      'working/context/macos-contacts-summary.md',
      'Private extracted vCards and images under private-data/contacts/macos/',
    ],
    readsSourceArchives: true,
    writesPrivateOutputs: true,
    rerunnable: 'yes',
  }),

  define('contacts macos status', 'Print aggregate-only status for the completed private macOS Contacts extraction.', [python('scripts/macos_contacts_extract.py', ['status'])], [], {
    requiredInputs: ['working/context/macos-contacts-extraction.json'],
    principalOutputs: ['Aggregate diagnostics on stdout'],
    readsSourceArchives: false,
    writesPrivateOutputs: false,
    rerunnable: 'yes',
  }),

  define('imessage inventory', 'Create a read-only aggregate inventory of a complete local macOS Messages snapshot without selecting body columns or opening attachment contents.', [python('scripts/imessage_inventory.py')], [], {
    requiredInputs: [
      'private-data/imessage/Messages/chat.db',
      'Sibling chat.db-wal and chat.db-shm when present',
      'private-data/imessage/Messages/Attachments/ for referenced-file presence and size checks',
    ],
    principalOutputs: [
      'working/context/imessage-inventory.json',
      'working/context/imessage-inventory-summary.md',
    ],
    readsSourceArchives: true,
    writesPrivateOutputs: true,
    rerunnable: 'yes',
  }),

  define('imessage match-contacts', 'Match iMessage handles to unified macOS Contact cards using exact normalized values only.', [python('scripts/imessage_contact_match.py')], [], {
    requiredInputs: [
      'private-data/imessage/Messages/chat.db and snapshot sidecars',
      'working/context/imessage-inventory.json',
      'working/context/macos-contact-handle-index.json',
      'Optional existing private-data/imessage/handle-person-map.json',
    ],
    principalOutputs: [
      'working/context/imessage-contact-matches.json',
      'working/context/imessage-contact-match-summary.md',
    ],
    readsSourceArchives: true,
    writesPrivateOutputs: true,
    rerunnable: 'yes',
  }),

  define('imessage review-handles', 'Privately review only ambiguous, unmatched, non-contact, or manually overridden iMessage-handle exceptions by default.', [python('scripts/imessage_handle_review.py')], [], {
    requiredInputs: [
      'private-data/imessage/Messages/chat.db',
      'Sibling chat.db-wal and chat.db-shm when present',
      'working/context/imessage-inventory.json',
      'working/context/imessage-contact-matches.json',
      'Optional existing private-data/imessage/handle-person-map.json',
    ],
    principalOutputs: [
      'private-data/imessage/handle-person-map.json',
      'working/context/imessage-handle-review-summary.md',
    ],
    readsSourceArchives: true,
    writesPrivateOutputs: true,
    rerunnable: 'yes',
  }),

  define('deep-context resource-preflight', 'Validate local resources and source metadata before deep-context work.', [node('src/cli/deep-context-resource-preflight.ts')], ['deep-context:resource-preflight'], {
    readsSourceArchives: true,
    classification: 'internal',
  }),
  define('deep-context probe', 'Probe authorized deep-context payload families.', [node('src/cli/deep-context-probe.ts')], ['deep-context:probe'], {
    readsSourceArchives: true,
    classification: 'internal',
  }),
  define('deep-context outlook-messages', 'Run the Outlook message deep-context source stage.', [node('src/cli/deep-context-source-stage.ts', ['outlook-messages'])], ['outlook:extract-context'], {
    readsSourceArchives: true,
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context gmail-messages', 'Run the Gmail message deep-context source stage.', [node('src/cli/deep-context-source-stage.ts', ['gmail-messages'])], ['gmail:extract-context'], {
    readsSourceArchives: true,
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context outlook-contacts', 'Run the Outlook Contacts source stage.', [node('src/cli/deep-context-source-stage.ts', ['outlook-contacts'])], ['outlook:extract-contacts'], {
    readsSourceArchives: true,
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context google-contacts', 'Run the Google Contacts source stage.', [node('src/cli/deep-context-source-stage.ts', ['google-contacts'])], ['google:extract-contacts'], {
    readsSourceArchives: true,
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context outlook-calendar', 'Run the Outlook Calendar source stage.', [node('src/cli/deep-context-source-stage.ts', ['outlook-calendar'])], ['outlook:extract-calendar'], {
    readsSourceArchives: true,
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context google-calendar', 'Run the Google Calendar source stage.', [node('src/cli/deep-context-source-stage.ts', ['google-calendar'])], ['google:extract-calendar'], {
    readsSourceArchives: true,
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context segmentation', 'Validate authored-text segmentation from existing derived content.', [node('src/cli/deep-context-derived-stage.ts', ['segmentation'])], ['deep-context:validate-segmentation'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context thread-evidence', 'Build bounded noncanonical thread evidence.', [node('src/cli/deep-context-derived-stage.ts', ['thread-evidence'])], ['deep-context:thread-evidence'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context identity-evidence', 'Build bounded identity evidence without selecting owners or people.', [node('src/cli/deep-context-derived-stage.ts', ['identity-evidence'])], ['deep-context:identity-evidence'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context reconcile', 'Reconcile deep-context source and derived counts.', [node('src/cli/deep-context-derived-stage.ts', ['reconciliation'])], ['deep-context:reconcile'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context integrity-audit', 'Run representation and coverage integrity audits.', [node('src/cli/deep-context-derived-stage.ts', ['integrity-audit'])], ['deep-context:integrity-audit'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context quality-report', 'Generate the bounded masked deep-context quality report.', [node('src/cli/deep-context-derived-stage.ts', ['quality'])], ['deep-context:quality-report'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('deep-context integrity-closeout', 'Generate the pending historical integrity-closeout review.', [node('src/cli/deep-context-derived-stage.ts', ['closeout'])], ['deep-context:integrity-closeout'], {
    rerunnable: 'conditional',
    classification: 'historical',
  }),
  define('deep-context quality-packet', 'Export the deep-extraction-quality private packet.', [node('src/cli/deep-context-quality-packet.ts')], ['deep-context:quality-packet'], {
    classification: 'historical',
  }),
  define('deep-context integrity-packet', 'Export the deep-context-integrity private packet.', [node('src/cli/deep-context-integrity-packet.ts')], ['deep-context:integrity-packet'], {
    classification: 'historical',
  }),
  define('deep-context closeout-packet', 'Export the integrity-closeout private packet.', [node('src/cli/deep-context-integrity-closeout-packet.ts')], ['deep-context:integrity-closeout-packet'], {
    classification: 'historical',
  }),
  define('deep-context prepare-decisions', 'Create the historical hash-bound integrity decision template.', [node('src/cli/deep-context-prepare-integrity-decisions.ts')], ['deep-context:prepare-integrity-decisions'], {
    rerunnable: 'create-once',
    classification: 'historical',
  }),
  define('deep-context apply-decisions', 'Validate and apply completed integrity decisions.', [node('src/cli/deep-context-apply-integrity-decisions.ts')], ['deep-context:apply-integrity-decisions'], {
    rerunnable: 'conditional',
    classification: 'historical',
  }),

  define('identity unicode-audit', 'Audit correspondent Unicode without globally replacing display names.', [node('src/cli/audit-correspondent-unicode.ts')], ['audit:correspondent-unicode']),
  define('identity normalize-names', 'Apply conservative reversible display-name normalization.', [node('src/cli/normalize-correspondent-names.ts')], ['normalize:correspondent-names']),
  define('identity prepare-owner-review', 'Create an unselected private self-identity checklist.', [node('src/cli/prepare-identity-review.ts')], ['identities:prepare-review'], {
    rerunnable: 'create-once',
  }),
  define('identity apply-owner-review', 'Apply explicit reviewed self-identity selections.', [node('src/cli/apply-identity-review.ts')], ['identities:apply-review'], {
    rerunnable: 'conditional',
  }),
  define('identity direction', 'Recompute Outlook direction from explicit self identities.', [node('src/cli/recompute-direction.ts')], ['analyze:direction']),
  define('identity validate-entry', 'Validate the completed closeout before identity operations.', [node('src/cli/person-resolution.ts', ['entry-gate'])], ['identity:entry-gate', 'phase5b:entry-gate'], {
    principalOutputs: ['Validation status on stdout'],
    writesPrivateOutputs: false,
  }),
  define('identity apply-self', 'Apply explicitly confirmed self identities to existing derived rows.', [node('src/cli/person-resolution.ts', ['self-identities'])], ['identity:self-identities', 'phase5b:self-identities'], {
    rerunnable: 'conditional',
  }),
  define('identity mailbox-index', 'Build exact-address mailbox entities.', [node('src/cli/person-resolution.ts', ['mailbox-entities'])], ['identity:mailbox-index', 'phase5b:mailbox-entities'], {
    rerunnable: 'conditional',
  }),
  define('identity candidates', 'Generate conservative independent person-resolution candidates.', [node('src/cli/person-resolution.ts', ['person-candidates'])], ['identity:candidates', 'phase5b:candidate-quality', 'phase5b:person-candidates'], {
    rerunnable: 'conditional',
  }),
  define('identity reconcile', 'Reconcile mailbox and candidate safety invariants.', [node('src/cli/person-resolution.ts', ['reconcile'])], ['identity:reconcile', 'phase5b:reconcile'], {
    rerunnable: 'conditional',
  }),
  define('identity report', 'Render the masked person-resolution review report.', [node('src/cli/person-resolution.ts', ['report'])], ['identity:report', 'phase5b:report'], {
    rerunnable: 'conditional',
  }),
  define('identity atlas', 'Build the source-separated mailbox atlas preview.', [node('src/cli/person-resolution.ts', ['atlas'])], ['identity:atlas', 'phase5b:atlas'], {
    rerunnable: 'conditional',
  }),
  define('identity prepare-decisions', 'Create the hash-bound private person-resolution decision template.', [node('src/cli/person-resolution.ts', ['prepare-decisions'])], ['identity:prepare-decisions', 'phase5b:prepare-decisions'], {
    rerunnable: 'create-once',
  }),
  define('identity packet', 'Export the bounded historical person-resolution review packet.', [node('src/cli/person-resolution.ts', ['packet'])], ['identity:packet', 'phase5b:packet'], {
    classification: 'historical',
  }),
  define('identity validate-person-map', 'Validate an explicit private person map.', [node('src/cli/validate-person-map.ts')], ['people:validate-map'], {
    principalOutputs: ['Validation status on stdout'],
    writesPrivateOutputs: false,
  }),
  define('identity people-summary', 'Summarize explicitly mapped people and unmapped mailboxes.', [node('src/cli/summarize-people.ts')], ['analyze:people']),

  define('analysis readiness', 'Write the historical mailbox-analysis readiness completion.', [node('src/cli/person-resolution.ts', ['mailbox-first'])], ['mailbox-analysis:readiness', 'phase5b:mailbox-first'], {
    rerunnable: 'conditional',
    classification: 'historical',
  }),
  define('analysis contract-entry', 'Validate the immutable mailbox-analysis contract entry bindings.', [node('src/cli/mailbox-analysis-contract.ts', ['entry-gate'])], ['mailbox-analysis:contract:entry', 'phase5c:entry-gate'], {
    principalOutputs: ['Validation status and ignored contract entry artifact'],
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('analysis contract-generate', 'Generate the contract-only input inventory and metric specification.', [node('src/cli/mailbox-analysis-contract.ts', ['input-contract'])], ['mailbox-analysis:contract:generate', 'phase5c:input-contract'], {
    rerunnable: 'conditional',
    classification: 'internal',
  }),
  define('analysis contract-packet', 'Export the strict mailbox-analysis-contract review packet.', [node('src/cli/export-private-analysis-review.ts', ['--profile', 'mailbox-analysis-contract'])], ['mailbox-analysis:contract:packet'], {
    principalOutputs: ['working/review-packets/mail-analysis-private-mailbox-analysis-contract-*.zip'],
  }),
  define('analysis years', 'Summarize metadata rows by year and folder.', [node('src/cli/summarize-years.ts')], ['analyze:years']),
  define('analysis activity', 'Generate monthly, annual, lifecycle, and activity-pulse aggregates.', [node('src/cli/summarize-activity.ts')], ['analyze:activity']),
  define('analysis correspondents', 'Generate private correspondent timelines and indicators.', [node('src/cli/summarize-correspondents.ts')], ['analyze:correspondents']),

  define('questions corresponded-most', 'Answer who the user corresponded with most; prepare or apply its bounded correction review with an explicit mode.', [node('src/cli/analyze-corresponded-most.ts')], [], {
    requiredInputs: [
      'Bound mailbox entities, mailbox summary, alias signals, input contract, completion, and metric specification',
    ],
    principalOutputs: [
      'working/questions/corresponded-most/',
      'working/review-packets/mail-analysis-private-corresponded-most-*.zip',
      'working/review-packets/mail-analysis-private-corresponded-most-reviewed-*.zip',
    ],
  }),
  define('questions relationship-meaning-trial', 'Run the bounded two-person relationship-meaning trial from exact private bindings and existing derived authored-message streams.', [node('src/cli/analyze-relationship-meaning-trial.ts')], [], {
    requiredInputs: [
      'Hash-bound working/context/human-context.json and human-context-summary.md',
      'Existing reviewed Question 1 overlay artifacts',
      'Exact private address bindings supplied as command arguments',
      'Existing derived Outlook and Gmail message indexes and message-content streams',
    ],
    principalOutputs: [
      'working/answers/relationship-meaning-trial/',
      'working/review-packets/mail-analysis-private-relationship-meaning-trial-*.zip',
    ],
    readsSourceArchives: false,
    writesPrivateOutputs: true,
    rerunnable: 'yes',
  }),

  define('report activity', 'Render the private masked activity report.', [node('src/cli/generate-activity-report.ts')], ['report:activity']),
  define('report correspondents', 'Render the private masked correspondent report.', [node('src/cli/generate-correspondent-report.ts')], ['report:correspondents']),
  define('review sanitized', 'Export the legacy sanitized review bundle.', [node('src/cli/export-sanitized-review.ts')], ['export:sanitized-review'], {
    principalOutputs: ['working/sanitized-review/'],
    writesPrivateOutputs: false,
  }),
  define('review private-analysis', 'Export an explicitly allowlisted private analysis review profile.', [node('src/cli/export-private-analysis-review.ts')], ['export:private-analysis-review']),

  define('mail report', 'Run the legacy inventory, activity analysis, and activity-report workflow.', [
    {
      runtime: 'python3',
      target: 'scripts/olm_inventory.py',
      fixedArguments: ['private-data/jason.olm'],
      acceptsUserArguments: false,
    },
    {
      runtime: 'node',
      target: 'src/cli/summarize-activity.ts',
      acceptsUserArguments: false,
    },
    {
      runtime: 'node',
      target: 'src/cli/generate-activity-report.ts',
      acceptsUserArguments: false,
    },
  ], ['mail:report'], {
    requiredInputs: ['private-data/jason.olm and existing metadata outputs'],
    principalOutputs: ['working/archive-family-summary.json', 'working/activity-summary.json', 'working/mail-activity-report.html'],
    readsSourceArchives: true,
  }),
];

const RETAINED_SCRIPT_MIGRATIONS: Readonly<Record<string, string>> = {
  lint: 'npm run lint',
  typecheck: 'npm run typecheck',
  test: 'npm test',
  'test:identity': 'npm run test:identity',
  'test:mailbox-analysis-contract': 'npm run test:mailbox-analysis-contract',
  'test:phase5b': 'npm run test:identity',
  'test:phase5c': 'npm run test:mailbox-analysis-contract',
  'test:python': 'npm run test:python',
  'zip:repo-review': 'npm run zip:repo-review',
  'verify:fast': 'npm run verify:fast',
  verify: 'npm run verify',
};

export const LEGACY_SCRIPT_MIGRATIONS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(MAIL_ARCHIVE_COMMANDS.flatMap((entry) =>
    entry.legacyScripts.map((legacy) => [legacy, `npm run mail -- ${entry.command}`]))),
  ...RETAINED_SCRIPT_MIGRATIONS,
};

const yesNo = (value: boolean): string => value ? 'yes' : 'no';

export function renderMailArchiveHelp(): string {
  const compact = MAIL_ARCHIVE_COMMANDS.map((entry) =>
    [
      entry.command,
      entry.purpose,
      `inputs:${entry.requiredInputs.join('; ')}`,
      `outputs:${entry.principalOutputs.join('; ')}`,
      `source:${yesNo(entry.readsSourceArchives)}`,
      `private:${yesNo(entry.writesPrivateOutputs)}`,
      `rerun:${entry.rerunnable}`,
      entry.classification,
    ].join(' | '));
  return [
    'Mail Archive Analyzer command catalog',
    '',
    'Usage: npm run mail -- <group> <command> [arguments]',
    'Detail: npm run mail -- help <group> <command>',
    '',
    ...compact,
    '',
    'Commands marked internal or historical are retained for reproducibility, not normal daily use.',
  ].join('\n');
}

export function renderCommandDetail(entry: MailArchiveCommand): string {
  return [
    `Command: npm run mail -- ${entry.command}`,
    `Purpose: ${entry.purpose}`,
    `Required inputs: ${entry.requiredInputs.join('; ')}`,
    `Principal outputs: ${entry.principalOutputs.join('; ')}`,
    `Reads source archives: ${yesNo(entry.readsSourceArchives)}`,
    `Writes private outputs: ${yesNo(entry.writesPrivateOutputs)}`,
    `Normally rerunnable: ${entry.rerunnable}`,
    `Classification: ${entry.classification}`,
    `Former npm scripts: ${entry.legacyScripts.join(', ')}`,
  ].join('\n');
}

export function renderCommandReference(): string {
  const commands = [...MAIL_ARCHIVE_COMMANDS].sort((left, right) =>
    left.command.localeCompare(right.command, 'en-US'));
  const migrations = Object.entries(LEGACY_SCRIPT_MIGRATIONS)
    .sort(([left], [right]) => left.localeCompare(right, 'en-US'));
  return `# Command reference

Use the semantic dispatcher:

\`\`\`sh
npm run mail -- help
npm run mail -- <group> <command> [arguments]
\`\`\`

The catalog is orchestration metadata only. It dispatches to the existing TypeScript and Python entry points; it does not duplicate extraction or analysis logic. Commands marked **internal** or **historical** exist for reproducibility and should not be run as a normal workflow without reviewing their focused documentation.

## Canonical commands

| Command | Purpose | Required inputs | Principal outputs | Reads source archives | Writes private outputs | Rerunnable | Classification |
| --- | --- | --- | --- | --- | --- | --- | --- |
${commands.map((entry) => `| \`npm run mail -- ${entry.command}\` | ${entry.purpose} | ${entry.requiredInputs.join('; ')} | ${entry.principalOutputs.join('; ')} | ${yesNo(entry.readsSourceArchives)} | ${yesNo(entry.writesPrivateOutputs)} | ${entry.rerunnable} | ${entry.classification} |`).join('\n')}

## Former npm script migration

| Former script | Current command |
| --- | --- |
${migrations.map(([legacy, current]) => `| \`npm run ${legacy}\` | \`${current}\` |`).join('\n')}
`;
}
