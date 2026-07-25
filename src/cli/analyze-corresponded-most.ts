import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  calculateCorrespondenceRankings,
  CORRESPONDENCE_RANKING_NAMES,
  type CorrespondenceRankingResults,
} from '../analysis/correspondence-rankings.js';
import {
  prepareCorrespondenceHumanCorrections,
  type CorrespondenceHumanCorrections,
} from '../analysis/correspondence-review.js';
import {
  applyCorrespondenceCorrectionOverlay,
  applyQuestion1SupplementalCorrections,
  applyReviewedPrivateLabels,
  compareCorrespondenceRankings,
  type AppliedCorrespondenceOverlay,
  type AppliedSupplementalCorrection,
  type Question1SupplementalCorrections,
} from '../analysis/correspondence-overlay.js';
import type {
  DisplayNameAliasSignalGroup,
  MailboxEntity,
} from '../identity/model.js';
import {
  atomicPrivateJson,
  atomicPrivateJsonNoReplace,
  atomicPrivateText,
  pathExists,
  privateDirectory,
  readJson,
  readNdjson,
  sha256File,
} from '../identity/paths.js';
import { bestPrivateLabel } from '../reporting/person-resolution-shared.js';
import {
  correspondenceCorrectionsInstructions,
  generateFinalSupplementalAnswerHtml,
  generateFinalSupplementalAnswerMarkdown,
  generateReviewedAppendicesHtml,
  generateCorrespondedMostReport,
  generateCorrespondenceCorrectionsReview,
  type FinalSupplementalAnswerDelta,
  type ReviewedExcludedContext,
} from '../reporting/corresponded-most-report.js';

const QUESTION = 'Who did I correspond with most?';
const TOP_N = 20;
const MAX_PACKET_BYTES = 10 * 1024 * 1024;
const OUTPUT_DIRECTORY = 'working/questions/corresponded-most';
const INPUT_PATHS = {
  mailboxEntities:
    'working/deep-context/person-resolution/mailbox-entities.ndjson.gz',
  mailboxSummary:
    'working/deep-context/person-resolution/mailbox-entity-summary.json',
  aliasSignals:
    'working/deep-context/person-resolution/display-name-alias-signals.json',
  completedContract:
    'working/deep-context/human-questions/phase5c-input-contract.completed.json',
  inputContract:
    'working/deep-context/human-questions/phase5c-input-contract.json',
  metricSpecification:
    'working/deep-context/human-questions/phase5c-metric-spec.json',
} as const;
const OUTPUT_NAMES = [
  'question.json',
  'results.json',
  'report.html',
  'method.md',
  'review.json',
  'provenance.json',
] as const;
const CORRECTION_NAMES = [
  'human-corrections.json',
  'human-corrections-review.html',
  'human-corrections-instructions.md',
] as const;
const REVIEWED_OUTPUT_DIRECTORY =
  'working/questions/corresponded-most/reviewed';
const REVIEWED_OUTPUT_NAMES = [
  'corrections-applied.json',
  'results.json',
  'executive-summary.md',
  'executive-summary.html',
  'appendices.html',
  'method.md',
  'provenance.json',
] as const;
const EXPECTED_REVIEW_SHA256 =
  'dfe706be258dca1dcdb5ce6c86571b88bfa392b15c4bbbc1140c6c43aa8ba062';
const SUPPLEMENTAL_CORRECTIONS_PATH =
  `${OUTPUT_DIRECTORY}/question-1-supplemental-corrections.json`;
const EXPECTED_SUPPLEMENTAL_SHA256 =
  '2e7ca0006add7dd8fa0d9d48b19052036a3e9632422c4db0d6ab96f629aaffde';
const FRIENDLY_ANSWER_DIRECTORY =
  'working/answers/who-did-i-correspond-with-most';
const FRIENDLY_ANSWER_NAMES = [
  'README.md',
  'answer.md',
  'answer.html',
  'detailed-results.html',
  'method.md',
] as const;

type InputContractCompletion = {
  inputContractReady: boolean;
  humanQuestionAnalysisStarted: boolean;
  sourceArchiveRead: boolean;
  attachmentBinaryRead: boolean;
  privateValuesPrinted: boolean;
  currentNonprivateCounts: {
    mailboxEntities: number;
    authoritativeSelfEntities: number;
    aliasSignalGroups: number;
  };
  exactContractInputHashes: Record<string, string>;
  exactPhase5C0OutputHashes: Record<string, string>;
};
type InputInventoryRow = {
  contractId: string;
  path: string;
  sha256: string | null;
  rowCount: number | null;
  suitabilityReasonCodes: string[];
  requiredFieldPathsAbsent: string[];
};
type InputContract = {
  sourceArchiveRead: boolean;
  privateValuesPrinted: boolean;
  sourceBoundariesRemainSeparate: boolean;
  inputInventory: InputInventoryRow[];
};
type MetricSpecification = {
  sourceBoundariesRemainSeparate: boolean;
  combinedRowsAllowedOnlyForExactMailboxOrExistingExplicitMap: boolean;
  realResultsCalculated: boolean;
  question1: {
    minimumQualifyingMessages: number;
    minimumActiveMonths: number;
    minimumSent: number;
    minimumReceived: number;
    reciprocityFormula: string;
    ordering: string[];
    supportCountsDisplayedBesideReciprocity: boolean;
    opaqueCompositeScoreCreated: boolean;
  };
};
type MailboxSummary = {
  mailboxEntityCount: number;
  authoritativeSelfEntityCount: number;
  reconciliation: {
    passed: boolean;
    uniqueMailboxIds: number;
    uniqueNormalizedAddresses: number;
  };
};
type AliasSignalFile = {
  signalGroupCount: number;
  candidateDecisionRequired: boolean;
  influencesMergedPersonTotals: boolean;
  groups: DisplayNameAliasSignalGroup[];
};
type FileMetadata = {
  path: string;
  sizeBytes: number;
  sha256: string;
};

function timestampName(date: Date): string {
  return date.toISOString()
    .replaceAll(':', '')
    .replaceAll('-', '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

function assertRepositoryRelative(path: string): void {
  if (
    path.startsWith('/')
    || path.includes('\\')
    || path.split('/').some((part) => part === '..')
  ) throw new Error('path-must-be-repository-relative');
}

async function metadata(path: string): Promise<FileMetadata> {
  assertRepositoryRelative(path);
  const details = await stat(path);
  return { path, sizeBytes: details.size, sha256: await sha256File(path) };
}

async function hashesForPaths(paths: string[]): Promise<Record<string, string>> {
  const entries: Array<[string, string]> = await Promise.all(
    paths.map(async (path): Promise<[string, string]> => [
      path,
      await sha256File(path),
    ]),
  );
  return Object.fromEntries(entries);
}

function assertEqual(actual: unknown, expected: unknown, reason: string): void {
  if (actual !== expected) throw new Error(`input-binding-failed:${reason}`);
}

function validateInputBinding(options: {
  inputHashes: Record<keyof typeof INPUT_PATHS, string>;
  entities: MailboxEntity[];
  summary: MailboxSummary;
  aliases: AliasSignalFile;
  completion: InputContractCompletion;
  contract: InputContract;
  metric: MetricSpecification;
}): void {
  const {
    inputHashes,
    entities,
    summary,
    aliases,
    completion,
    contract,
    metric,
  } = options;
  assertEqual(completion.inputContractReady, true, 'completion-not-ready');
  assertEqual(completion.humanQuestionAnalysisStarted, false, 'prior-analysis-started');
  assertEqual(completion.sourceArchiveRead, false, 'completion-read-source-archive');
  assertEqual(completion.attachmentBinaryRead, false, 'completion-read-attachment');
  assertEqual(completion.privateValuesPrinted, false, 'completion-printed-private-values');
  assertEqual(contract.sourceArchiveRead, false, 'contract-read-source-archive');
  assertEqual(contract.privateValuesPrinted, false, 'contract-printed-private-values');
  assertEqual(
    contract.sourceBoundariesRemainSeparate,
    true,
    'contract-combined-source-boundaries',
  );
  assertEqual(
    metric.sourceBoundariesRemainSeparate,
    true,
    'metric-combined-source-boundaries',
  );
  assertEqual(
    metric.combinedRowsAllowedOnlyForExactMailboxOrExistingExplicitMap,
    true,
    'metric-alignment-rule',
  );
  assertEqual(metric.realResultsCalculated, false, 'metric-spec-already-has-results');
  assertEqual(metric.question1.minimumQualifyingMessages, 10, 'minimum-messages');
  assertEqual(metric.question1.minimumActiveMonths, 4, 'minimum-active-months');
  assertEqual(metric.question1.minimumSent, 2, 'minimum-sent');
  assertEqual(metric.question1.minimumReceived, 2, 'minimum-received');
  assertEqual(
    metric.question1.reciprocityFormula,
    '2 * min(sentCount, receivedCount) / (sentCount + receivedCount)',
    'reciprocity-formula',
  );
  assertEqual(
    metric.question1.opaqueCompositeScoreCreated,
    false,
    'opaque-composite-score',
  );
  assertEqual(summary.reconciliation.passed, true, 'summary-reconciliation');
  assertEqual(summary.mailboxEntityCount, entities.length, 'summary-entity-count');
  assertEqual(
    summary.reconciliation.uniqueMailboxIds,
    entities.length,
    'summary-mailbox-id-count',
  );
  assertEqual(
    summary.reconciliation.uniqueNormalizedAddresses,
    entities.length,
    'summary-address-count',
  );
  const selfCount = entities.filter((entity) => entity.authoritativeSelf).length;
  assertEqual(
    summary.authoritativeSelfEntityCount,
    selfCount,
    'summary-self-count',
  );
  assertEqual(
    completion.currentNonprivateCounts.mailboxEntities,
    entities.length,
    'completion-entity-count',
  );
  assertEqual(
    completion.currentNonprivateCounts.authoritativeSelfEntities,
    selfCount,
    'completion-self-count',
  );
  assertEqual(aliases.signalGroupCount, aliases.groups.length, 'alias-group-count');
  assertEqual(
    completion.currentNonprivateCounts.aliasSignalGroups,
    aliases.groups.length,
    'completion-alias-group-count',
  );
  assertEqual(aliases.candidateDecisionRequired, false, 'alias-decisions-required');
  assertEqual(aliases.influencesMergedPersonTotals, false, 'alias-influences-totals');
  const contractBindings: Array<{
    contractId: string;
    pathKey: keyof typeof INPUT_PATHS;
    completionKey: string;
  }> = [
    {
      contractId: 'mailbox-entities',
      pathKey: 'mailboxEntities',
      completionKey: 'mailbox-entities',
    },
    {
      contractId: 'mailbox-summary',
      pathKey: 'mailboxSummary',
      completionKey: 'mailbox-summary',
    },
    {
      contractId: 'phase5b-alias-signals',
      pathKey: 'aliasSignals',
      completionKey: 'phase5b-alias-signals',
    },
  ];
  for (const binding of contractBindings) {
    const inventory = contract.inputInventory.find(
      (row) => row.contractId === binding.contractId,
    );
    if (inventory === undefined) {
      throw new Error(`input-binding-failed:inventory-missing:${binding.contractId}`);
    }
    assertEqual(
      inventory.path,
      INPUT_PATHS[binding.pathKey],
      `inventory-path:${binding.contractId}`,
    );
    assertEqual(
      inventory.sha256,
      inputHashes[binding.pathKey],
      `inventory-hash:${binding.contractId}`,
    );
    assertEqual(
      completion.exactContractInputHashes[binding.completionKey],
      inputHashes[binding.pathKey],
      `completion-hash:${binding.contractId}`,
    );
    assertEqual(
      inventory.suitabilityReasonCodes.length,
      0,
      `inventory-unsuitable:${binding.contractId}`,
    );
    assertEqual(
      inventory.requiredFieldPathsAbsent.length,
      0,
      `inventory-fields-absent:${binding.contractId}`,
    );
  }
  assertEqual(
    completion.exactPhase5C0OutputHashes.inputContract,
    inputHashes.inputContract,
    'input-contract-output-hash',
  );
  assertEqual(
    completion.exactPhase5C0OutputHashes.metricSpecification,
    inputHashes.metricSpecification,
    'metric-spec-output-hash',
  );
}

function questionArtifact(): Record<string, unknown> {
  return {
    version: 1,
    originalQuestion: QUESTION,
    meaningsOfMost: [
      'highest total directed correspondence: sent + received',
      'most messages sent by the user',
      'most messages received by the user',
      'most active calendar months',
      'longest observed correspondence span',
      'most sustained two-way correspondence under the completed metric specification',
    ],
    identityUnit:
      'One exact normalized mailbox address represented by one stable opaque mailbox ID; not a natural-person identity.',
    integratedAlignmentRule:
      'Combine Outlook and Gmail only when the normalized mailbox address is exactly equal. Union active months and use the earliest and latest source observations. Preserve both source counts.',
    exclusions: [
      'authoritativeSelf=true mailbox entities',
      'serviceOrOrganization=true from primary human-correspondent rankings',
      'sharedOrRoleMailbox=true from primary human-correspondent rankings',
      'self, mixed, and unknown directions from directed totals',
    ],
    limitations: [
      'One natural person may occupy multiple exact-mailbox rows.',
      'Unresolved alias-signal groups annotate possible fragmentation but never merge rows.',
      'Mixed and unknown counts remain visible but are not added to sent + received.',
      'Volume, duration, and reciprocity do not prove closeness, importance, or relationship quality.',
      'Source archive, message body, Contact, Calendar, and attachment-binary data are outside this calculation.',
    ],
  };
}

function reviewArtifact(generatedAt: string): Record<string, unknown> {
  return {
    version: 1,
    status: 'pending-human-review',
    generatedAt,
    instructions:
      'Complete locally. Do not add natural-person merges or reinterpret mailbox metrics as relationship meaning.',
    questions: {
      answeredOriginalQuestion: null,
      mostUsefulDefinition: null,
      expectedCorrespondentsPresent: null,
      fragmentationMadeResultMisleading: null,
      riskExclusionsSensible: null,
      nextPatternToInvestigate: null,
    },
    reviewerNotes: '',
  };
}

function methodArtifact(options: {
  generatedAt: string;
  inputs: FileMetadata[];
  results: CorrespondenceRankingResults;
}): string {
  const { generatedAt, inputs, results } = options;
  const inputLines = inputs.map((input) =>
    `- \`${input.path}\` — SHA-256 \`${input.sha256}\`; ${String(input.sizeBytes)} bytes.`);
  const counts = results.counts;
  const views = results.views;
  const fieldRows: Array<readonly [string, string]> = [
    [
      INPUT_PATHS.mailboxEntities,
      '`mailboxId`, `normalizedAddress`, `sourcePresence`, `authoritativeSelf`, `riskSignals.{serviceOrOrganization,sharedOrRoleMailbox,signals}`, and for each source: `present`, `messageAppearances`, `directionCounts.{sent,received,self,mixed,unknown}`, `activeMonths`, `firstObservedDate`, `lastObservedDate`, `displayNameVariants`.',
    ],
    [
      INPUT_PATHS.mailboxSummary,
      '`mailboxEntityCount`, `authoritativeSelfEntityCount`, `reconciliation.{passed,uniqueMailboxIds,uniqueNormalizedAddresses}`.',
    ],
    [
      INPUT_PATHS.aliasSignals,
      '`signalGroupCount`, `candidateDecisionRequired`, `influencesMergedPersonTotals`, `groups[].{signalGroupId,memberMailboxIds}`.',
    ],
    [
      INPUT_PATHS.completedContract,
      '`inputContractReady`, `humanQuestionAnalysisStarted`, `sourceArchiveRead`, `attachmentBinaryRead`, `privateValuesPrinted`, `currentNonprivateCounts`, `exactContractInputHashes`, `exactPhase5C0OutputHashes`.',
    ],
    [
      INPUT_PATHS.inputContract,
      '`sourceArchiveRead`, `privateValuesPrinted`, `sourceBoundariesRemainSeparate`, and the relevant `inputInventory[]` path, hash, row count, suitability, and missing-field values.',
    ],
    [
      INPUT_PATHS.metricSpecification,
      '`sourceBoundariesRemainSeparate`, `combinedRowsAllowedOnlyForExactMailboxOrExistingExplicitMap`, `realResultsCalculated`, and every field under `question1`.',
    ],
  ];
  const fields = fieldRows.map(
    ([path, description]) => `- \`${path}\`: ${description}`,
  );
  return `# Executed method — ${QUESTION}

Generated: ${generatedAt}

## Inputs and bindings

The command read only the six existing ignored derived artifacts below. It did not read the optional directed streams because mailbox-entity reconciliation passed and the completed contract hashes matched.

${inputLines.join('\n')}

Input binding passed: the mailbox entity, mailbox summary, and alias-signal hashes match both the immutable completion record and the relevant contract-inventory entries; the input-contract and metric-spec hashes match the completion record; all required inventory fields are present; the mailbox summary reconciles ${String(counts.inputMailboxEntities)} unique IDs and addresses.

No early-insight document was used as calculation input.

## Exact fields read

${fields.join('\n')}

## Executed filtering counts

1. Mailbox entities read: ${String(counts.inputMailboxEntities)}.
2. Authoritative self mailboxes excluded: ${String(counts.authoritativeSelfExcluded)}.
3. Mailboxes after self exclusion: ${String(counts.afterSelfExclusion)}.
4. Service/organization risk flags among non-self mailboxes: ${String(counts.serviceOrOrganizationRiskCount)}.
5. Shared/role risk flags among non-self mailboxes: ${String(counts.sharedOrRoleRiskCount)}.
6. Distinct non-self mailboxes carrying either excluded risk: ${String(counts.anyExcludedRiskCount)}.
7. Eligible integrated exact-mailbox rows: ${String(counts.eligibleIntegratedMailboxCount)}.

Source-view filtering:

- Outlook: ${String(views.outlook.mailboxCountBeforeRiskExclusion)} source-present non-self rows; ${String(views.outlook.riskExcludedMailboxCount)} risk exclusions; ${String(views.outlook.eligibleMailboxCount)} eligible.
- Gmail: ${String(views.gmail.mailboxCountBeforeRiskExclusion)} source-present non-self rows; ${String(views.gmail.riskExcludedMailboxCount)} risk exclusions; ${String(views.gmail.eligibleMailboxCount)} eligible.

The risk counts overlap when one mailbox has both risk flags. The distinct “either risk” count is the actual primary-ranking exclusion.

## Calculation

- Total directed correspondence: \`sent + received\`, descending.
- Sent: \`sent\`, descending.
- Received: \`received\`, descending.
- Active months: count of distinct \`YYYY-MM\` keys with an observation, descending.
- Inclusive observed span: month distance from the earliest observed source date through the latest, inclusive, descending.
- Sustained two-way qualification: at least 10 directed messages, 4 active months, 2 sent, and 2 received.
- Reciprocity: \`2 * min(sent, received) / (sent + received)\`.
- Sustained ordering: active months, directed messages, reciprocity, then stable mailbox ID.

No opaque composite score was created. Mixed, unknown, and self counts were not added to directed totals.

For the integrated view, each input entity was already one exact normalized mailbox. Outlook and Gmail sent/received counts were added only inside that row; active-month sets were unioned; the earliest and latest source observation dates defined the combined span. Source breakdowns were retained in every combined result row. No different addresses were merged.

For the first five rankings, deterministic secondary ordering is documented inside each result selection. All rankings retain exactly the first ${String(results.topN)} rows when available. A primary-metric tie at the boundary does not expand the result; stable mailbox ID is the final tie-break. Sustained two-way ranking includes only qualifying rows.

## Fragmentation and risk handling

All ${String(results.fragmentation.aliasSignalGroupCount)} unresolved alias-signal groups were annotation-only. Their ${String(results.fragmentation.participatingMailboxCount)} participating mailboxes were marked \`possible-fragmentation\` when ranked. They never changed counts, alignment, or merged totals.

The primary rankings exclude current service/organization and shared/role risks. A separate bounded appendix retains the top ${String(results.excludedHighRiskAppendix.topN)} risk-excluded rows by total directed correspondence in each view.

## Reconciliation

- Unique mailbox IDs: ${String(results.reconciliation.uniqueMailboxIdCount)}.
- Unique normalized addresses: ${String(results.reconciliation.uniqueNormalizedAddressCount)}.
- Outlook mailbox appearances: ${String(results.reconciliation.sourceAppearanceTotals.outlook)}.
- Gmail mailbox appearances: ${String(results.reconciliation.sourceAppearanceTotals.gmail)}.
- Source/entity rows where message appearances differed from the sum of sent, received, self, mixed, and unknown: ${String(results.reconciliation.sourceRowsWithAppearanceDirectionMismatch)}.
- Passed: ${String(results.reconciliation.passed)}.

The directed streams were not reread. Their immutable hashes and row counts remain bound through the completed input contract, while the mailbox summary and per-entity direction totals supplied the necessary reconciliation here.

## Actual flow

\`\`\`mermaid
flowchart TD
  A["mailbox-entities.ndjson.gz<br/>${String(counts.inputMailboxEntities)} rows"] --> B["Exclude ${String(counts.authoritativeSelfExcluded)} self mailboxes"]
  B --> C["Separate ${String(counts.anyExcludedRiskCount)} service/shared-risk rows"]
  C --> D["${String(counts.eligibleIntegratedMailboxCount)} eligible exact mailbox rows"]
  D --> E["Union Outlook + Gmail months by exact mailbox"]
  E --> F["Calculate six rankings"]
  F --> G["Top ${String(results.topN)} per view + ${String(results.fragmentation.aliasSignalGroupCount)} unresolved alias-group cautions"]
\`\`\`

## Known limitations

- One natural person may occupy multiple mailbox rows.
- Alias signals are unresolved cautions, not identity decisions.
- Risk flags are deterministic cautions and may include false positives or false negatives.
- Observed span can be long even when correspondence is sparse.
- Active months and dates depend on preserved derived date observations.
- Volume, duration, and reciprocity do not establish closeness, importance, motives, or relationship quality.
- The result contains no message excerpts or correspondence histories.
`;
}

function run(command: string, arguments_: string[], cwd: string): string {
  const result = spawnSync(command, arguments_, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} failed: ${result.stderr.trim() || result.stdout.trim() || 'unknown error'}`,
    );
  }
  return result.stdout;
}

async function createPrivatePacket(options: {
  generatedAt: Date;
  outputDirectory: string;
}): Promise<{
  path: string;
  sizeBytes: number;
  sha256: string;
  archiveEntryCount: number;
  crcPassed: true;
}> {
  const repositoryRoot = process.cwd();
  const packetDirectory = resolve('working/review-packets');
  await privateDirectory(packetDirectory);
  const staging = join(
    packetDirectory,
    `.corresponded-most-${String(process.pid)}.tmp`,
  );
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  const packetName =
    `mail-analysis-private-corresponded-most-${timestampName(options.generatedAt)}.zip`;
  const packetPath = join(packetDirectory, packetName);
  const packetRelativePath = `working/review-packets/${packetName}`;
  const selected = OUTPUT_NAMES.map((name) =>
    `${options.outputDirectory}/${name}`);
  try {
    const files: Array<{
      packetPath: string;
      sourceRelativePath: string;
      sizeBytes: number;
      sha256: string;
    }> = [];
    for (const sourceRelativePath of selected) {
      assertRepositoryRelative(sourceRelativePath);
      const packetEntry = `questions/corresponded-most/${basename(sourceRelativePath)}`;
      const destination = join(staging, packetEntry);
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      await copyFile(resolve(repositoryRoot, sourceRelativePath), destination);
      await chmod(destination, 0o600);
      const details = await stat(destination);
      files.push({
        packetPath: packetEntry,
        sourceRelativePath,
        sizeBytes: details.size,
        sha256: await sha256File(destination),
      });
    }
    const noticePath = join(staging, 'NOT-SANITIZED.md');
    await writeFile(
      noticePath,
      '# NOT SANITIZED — PRIVATE MAIL ANALYSIS\n\nThis bounded packet contains real private mailbox labels, addresses, and aggregate correspondence metrics. It is not safe to share publicly. It excludes source archives, message bodies, excerpts, correspondence histories, Contacts and Calendar payloads, attachment metadata, and attachment binaries.\n',
      { mode: 0o600 },
    );
    const noticeDetails = await stat(noticePath);
    files.push({
      packetPath: 'NOT-SANITIZED.md',
      sourceRelativePath: 'generated/NOT-SANITIZED.md',
      sizeBytes: noticeDetails.size,
      sha256: await sha256File(noticePath),
    });
    const manifest = {
      version: 1,
      generatedAt: options.generatedAt.toISOString(),
      profile: 'corresponded-most',
      bounded: true,
      safeToSharePublicly: false,
      containsRealPrivateData: true,
      maximumCompressedBytes: MAX_PACKET_BYTES,
      sourceArchivesIncluded: false,
      directedMessageStreamsIncluded: false,
      messageBodiesIncluded: false,
      correspondenceHistoriesIncluded: false,
      contactsPayloadsIncluded: false,
      calendarPayloadsIncluded: false,
      attachmentMetadataIncluded: false,
      attachmentBinariesIncluded: false,
      identityMergesIncluded: false,
      manifestSelfHashIncluded: false,
      files,
    };
    await writeFile(
      join(staging, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o600 },
    );
    const archiveEntries = [
      ...files.map((file) => file.packetPath),
      'manifest.json',
    ].sort((left, right) => left.localeCompare(right, 'en-US'));
    await rm(packetPath, { force: true });
    run('zip', ['-q', packetPath, '--', ...archiveEntries], staging);
    const listing = run('unzip', ['-Z1', packetPath], staging)
      .split('\n')
      .filter(Boolean)
      .sort((left, right) => left.localeCompare(right, 'en-US'));
    if (JSON.stringify(listing) !== JSON.stringify(archiveEntries)) {
      throw new Error('private-packet-listing-mismatch');
    }
    run('unzip', ['-tqq', packetPath], staging);
    for (const file of files) {
      const extracted = spawnSync(
        'unzip',
        ['-p', packetPath, file.packetPath],
        { cwd: staging, maxBuffer: 10 * 1024 * 1024 },
      );
      if (
        extracted.status !== 0
        || createHash('sha256').update(extracted.stdout).digest('hex') !== file.sha256
      ) throw new Error('private-packet-payload-hash-mismatch');
    }
    const details = await stat(packetPath);
    if (details.size > MAX_PACKET_BYTES) {
      await rm(packetPath, { force: true });
      throw new Error('private-packet-exceeds-10-mib');
    }
    await chmod(packetPath, 0o600);
    return {
      path: packetRelativePath,
      sizeBytes: details.size,
      sha256: await sha256File(packetPath),
      archiveEntryCount: archiveEntries.length,
      crcPassed: true,
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function assertOutputDirectoryPrivate(outputDirectory: string): Promise<void> {
  const absolute = resolve(outputDirectory);
  const working = resolve('working');
  const withinWorking = relative(working, absolute);
  if (
    withinWorking === '..'
    || withinWorking.startsWith(`..${sep}`)
    || withinWorking.startsWith('/')
  ) throw new Error('question-output-must-remain-under-working');
  await privateDirectory(absolute);
  const entries = await readdir(absolute);
  for (const entry of entries) {
    if (
      !OUTPUT_NAMES.includes(entry as typeof OUTPUT_NAMES[number])
      && !CORRECTION_NAMES.includes(entry as typeof CORRECTION_NAMES[number])
    ) {
      throw new Error(`unexpected-question-output-entry:${entry}`);
    }
    const details = await lstat(join(absolute, entry));
    if (!details.isFile() || details.isSymbolicLink()) {
      throw new Error(`question-output-not-regular-file:${entry}`);
    }
  }
}

async function prepareHumanCorrectionsMain(): Promise<void> {
  const correctionPath = `${OUTPUT_DIRECTORY}/human-corrections.json`;
  if (await pathExists(correctionPath)) {
    const existing = await readJson<CorrespondenceHumanCorrections>(correctionPath);
    const items = [
      ...existing.mergeGroups,
      ...existing.classifications,
      ...existing.leaveSeparate,
    ];
    console.log(JSON.stringify({
      correctionState: items.some((item) => item.decision === null)
        ? 'pending-human-review'
        : 'complete',
      reviewItemCount: items.length,
      pendingDecisionCount: items.filter((item) => item.decision === null).length,
      filesCreated: [],
      decisionsApplied: false,
      rankingsRerun: false,
      privateValuesPrinted: false,
    }));
    return;
  }
  await assertOutputDirectoryPrivate(OUTPUT_DIRECTORY);
  const baseResultsPath = `${OUTPUT_DIRECTORY}/results.json`;
  const baseProvenancePath = `${OUTPUT_DIRECTORY}/provenance.json`;
  const [
    results,
    provenance,
    entities,
    aliases,
    baseResultsSha256,
    baseProvenanceSha256,
    mailboxEntitiesSha256,
    aliasSignalsSha256,
  ] = await Promise.all([
    readJson<CorrespondenceRankingResults>(baseResultsPath),
    readJson<{
      inputBinding?: { passed?: boolean };
      repositoryRelativeInputs: FileMetadata[];
      outputs: FileMetadata[];
    }>(baseProvenancePath),
    readNdjson<MailboxEntity>(INPUT_PATHS.mailboxEntities, true),
    readJson<AliasSignalFile>(INPUT_PATHS.aliasSignals),
    sha256File(baseResultsPath),
    sha256File(baseProvenancePath),
    sha256File(INPUT_PATHS.mailboxEntities),
    sha256File(INPUT_PATHS.aliasSignals),
  ]);
  const expectedOutput = provenance.outputs.find(
    (output) => output.path === baseResultsPath,
  );
  const expectedMailboxInput = provenance.repositoryRelativeInputs.find(
    (input) => input.path === INPUT_PATHS.mailboxEntities,
  );
  const expectedAliasInput = provenance.repositoryRelativeInputs.find(
    (input) => input.path === INPUT_PATHS.aliasSignals,
  );
  if (
    expectedOutput?.sha256 !== baseResultsSha256
    || expectedMailboxInput?.sha256 !== mailboxEntitiesSha256
    || expectedAliasInput?.sha256 !== aliasSignalsSha256
  ) throw new Error('correction-review-source-binding-failed');
  const privateLabels = new Map(
    entities.map((entity) => [entity.mailboxId, bestPrivateLabel(entity)]),
  );
  const generatedAt = new Date().toISOString();
  const corrections = prepareCorrespondenceHumanCorrections({
    generatedAt,
    results,
    entities,
    aliasSignalGroups: aliases.groups,
    privateLabels,
    sourceBinding: {
      baseResultsPath,
      baseResultsSha256,
      baseProvenancePath,
      baseProvenanceSha256,
      mailboxEntitiesPath: INPUT_PATHS.mailboxEntities,
      mailboxEntitiesSha256,
      aliasSignalsPath: INPUT_PATHS.aliasSignals,
      aliasSignalsSha256,
    },
  });
  const reviewPath = `${OUTPUT_DIRECTORY}/human-corrections-review.html`;
  const instructionsPath =
    `${OUTPUT_DIRECTORY}/human-corrections-instructions.md`;
  await atomicPrivateJsonNoReplace(correctionPath, corrections);
  await atomicPrivateText(
    reviewPath,
    generateCorrespondenceCorrectionsReview({ corrections, privateLabels }),
  );
  await atomicPrivateText(
    instructionsPath,
    correspondenceCorrectionsInstructions(correctionPath),
  );
  console.log(JSON.stringify({
    correctionState: 'pending-human-review',
    reviewItemCount: corrections.selection.reviewItemCount,
    proposedMergeGroupCount: corrections.mergeGroups.length,
    proposedServiceOrOrganizationExclusionCount:
      corrections.classifications.filter((item) =>
        item.suggestedDecision === 'exclude-service-or-organization').length,
    pendingDecisionCount: corrections.selection.reviewItemCount,
    filesCreated: [correctionPath, reviewPath, instructionsPath],
    decisionsApplied: false,
    rankingsRerun: false,
    privateValuesPrinted: false,
  }));
}

function validatedDecisionCounts(
  corrections: CorrespondenceHumanCorrections,
): Record<string, number> {
  const items = [
    ...corrections.mergeGroups,
    ...corrections.classifications,
    ...corrections.leaveSeparate,
  ];
  const counts = Object.fromEntries(
    [
      'merge',
      'exclude-service-or-organization',
      'exclude-shared-or-role',
      'leave-separate',
      'uncertain',
    ].map((decision) => [
      decision,
      items.filter((item) => item.decision === decision).length,
    ]),
  );
  if (
    items.length !== 30
    || items.some((item) => item.decision === null)
    || counts.merge !== 4
    || counts['exclude-service-or-organization'] !== 16
    || counts['exclude-shared-or-role'] !== 0
    || counts['leave-separate'] !== 9
    || counts.uncertain !== 1
  ) throw new Error('completed-review-decision-count-mismatch');
  return counts;
}

function reviewedExclusionContexts(options: {
  overlay: AppliedCorrespondenceOverlay;
}): ReviewedExcludedContext[] {
  const { overlay } = options;
  const service = new Set(
    overlay.applied.reviewedServiceOrOrganizationEntityIds,
  );
  const shared = new Set(overlay.applied.reviewedSharedOrRoleEntityIds);
  return overlay.entities.filter((entity) =>
    service.has(entity.mailboxId) || shared.has(entity.mailboxId))
    .map((entity): ReviewedExcludedContext => {
      const label = overlay.privateLabelOverrides[entity.mailboxId]
        ?? bestPrivateLabel(entity);
      return {
        mailboxId: entity.mailboxId,
        privateLabel: label,
        sourcePresence: entity.sourcePresence,
        outlook: {
          sent: entity.sources.outlook.directionCounts.sent,
          received: entity.sources.outlook.directionCounts.received,
        },
        gmail: {
          sent: entity.sources.gmail.directionCounts.sent,
          received: entity.sources.gmail.directionCounts.received,
        },
        exclusion: service.has(entity.mailboxId)
          ? 'service-or-organization'
          : 'shared-or-role',
      };
    })
    .sort((left, right) => left.mailboxId.localeCompare(
      right.mailboxId,
      'en-US',
    ));
}

function finalSupplementalMethodArtifact(options: {
  generatedAt: string;
  reviewHash: string;
  supplementalHash: string;
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  overlay: AppliedCorrespondenceOverlay;
  supplemental: AppliedSupplementalCorrection;
  delta: FinalSupplementalAnswerDelta;
}): string {
  const {
    generatedAt,
    reviewHash,
    supplementalHash,
    before,
    after,
    overlay,
    supplemental,
    delta,
  } = options;
  const rankLines = CORRESPONDENCE_RANKING_NAMES.map((ranking) => {
    const beforeRank = delta.beforeRanks[ranking];
    const afterRank = delta.afterRanks[ranking];
    return `- \`${ranking}\`: ${beforeRank === null ? 'outside bounded table' : `#${String(beforeRank)}`} → ${afterRank === null ? 'outside bounded table' : `#${String(afterRank)}`}.`;
  });
  const exclusionLines = delta.supplementalExclusions.map((row) =>
    `- \`${row.mailboxId}\` (${row.privateLabel}): removed as service/organization; Outlook sent/received ${String(row.outlook.sent)}/${String(row.outlook.received)}; Gmail sent/received ${String(row.gmail.sent)}/${String(row.gmail.received)}.`);
  const eligibleDelta = delta.eligibleBefore - delta.eligibleAfter;
  const newlyExcludedServiceRows = eligibleDelta - 1;
  const alreadyRiskExcludedServiceRows =
    delta.supplementalExclusions.length - newlyExcludedServiceRows;
  return `# Final Question 1 supplemental method

Generated: ${generatedAt}

## Bound files

- Existing reviewed decisions: \`working/questions/corresponded-most/human-corrections.json\` — SHA-256 \`${reviewHash}\`.
- Supplemental decisions: \`${SUPPLEMENTAL_CORRECTIONS_PATH}\` — SHA-256 \`${supplementalHash}\`.

## Three supplemental decisions

1. Merged \`${supplemental.mergedMailboxId}\` into \`${supplemental.targetReviewedEntityId}\` (${supplemental.targetReviewedEntityLabel}).
2. Excluded \`${supplemental.excludedServiceOrOrganizationMailboxIds[0] ?? 'missing'}\` as a service/organization.
3. Excluded \`${supplemental.excludedServiceOrOrganizationMailboxIds[1] ?? 'missing'}\` as a service/organization.

No additional merge or classification was applied. The supplemental decisions affect Question 1 only.

## ${delta.targetLabel}: before and after

- Directed messages: ${String(delta.beforeRow.metrics.directed)} → ${String(delta.afterRow.metrics.directed)}.
- Sent: ${String(delta.beforeRow.metrics.sent)} → ${String(delta.afterRow.metrics.sent)}.
- Received: ${String(delta.beforeRow.metrics.received)} → ${String(delta.afterRow.metrics.received)}.
- Active months: ${String(delta.beforeRow.metrics.activeMonthCount)} → ${String(delta.afterRow.metrics.activeMonthCount)}.
- Observed span months: ${String(delta.beforeRow.metrics.observedSpanMonths)} → ${String(delta.afterRow.metrics.observedSpanMonths)}.

${rankLines.join('\n')}

## Removed service/organization rows

${exclusionLines.join('\n')}

## Reconciliation

- Eligible integrated rows: ${String(delta.eligibleBefore)} → ${String(delta.eligibleAfter)}.
- Eligible-row delta: one merged mailbox row plus ${String(newlyExcludedServiceRows)} newly excluded service/organization row; ${String(alreadyRiskExcludedServiceRows)} supplemental service decision confirmed a row already omitted by the preserved risk rules.
- Overlay entities: ${String(before.counts.inputMailboxEntities)} → ${String(after.counts.inputMailboxEntities)}.
- Source appearance totals stayed at Outlook ${String(after.reconciliation.sourceAppearanceTotals.outlook)} and Gmail ${String(after.reconciliation.sourceAppearanceTotals.gmail)}.
- Source/entity appearance-direction mismatches: ${String(after.reconciliation.sourceRowsWithAppearanceDirectionMismatch)}.
- Reconciliation passed: ${String(after.reconciliation.passed)}.

Existing exact-address integration, reviewed decisions, risk exclusions, formulas, and source breakdowns were retained.

## Remaining fragmentation cautions

- Alias-signal groups after the final overlay: ${String(overlay.applied.aliasSignalGroupCountAfter)}; resolved by all approved merges: ${String(overlay.applied.aliasSignalGroupsResolvedByApprovedMerge)}.
- Remaining alias groups: ${String(after.fragmentation.aliasSignalGroupCount)} involving ${String(after.fragmentation.participatingMailboxCount)} mailbox/entity rows; ${String(after.fragmentation.eligibleParticipatingMailboxCount)} remain eligible.
- Alias signals remain cautions and do not create additional merges.
- The global person-resolution map, mailbox entities, alias-signal artifacts, and original unreviewed Question 1 outputs were unchanged.
`;
}

async function createReviewedPrivatePacket(options: {
  generatedAt: Date;
}): Promise<{
  path: string;
  sizeBytes: number;
  sha256: string;
  archiveEntryCount: number;
  crcPassed: true;
}> {
  const packetDirectory = resolve('working/review-packets');
  await privateDirectory(packetDirectory);
  const staging = join(
    packetDirectory,
    `.corresponded-most-reviewed-${String(process.pid)}.tmp`,
  );
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  const packetName =
    `mail-analysis-private-corresponded-most-reviewed-${timestampName(options.generatedAt)}.zip`;
  const packetPath = join(packetDirectory, packetName);
  const relativePacketPath = `working/review-packets/${packetName}`;
  try {
    const files: Array<{
      packetPath: string;
      sourceRelativePath: string;
      sizeBytes: number;
      sha256: string;
    }> = [];
    for (const name of REVIEWED_OUTPUT_NAMES) {
      const sourceRelativePath = `${REVIEWED_OUTPUT_DIRECTORY}/${name}`;
      const packetEntry = `questions/corresponded-most/reviewed/${name}`;
      const destination = join(staging, packetEntry);
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      await copyFile(sourceRelativePath, destination);
      await chmod(destination, 0o600);
      const details = await stat(destination);
      files.push({
        packetPath: packetEntry,
        sourceRelativePath,
        sizeBytes: details.size,
        sha256: await sha256File(destination),
      });
    }
    for (const name of FRIENDLY_ANSWER_NAMES) {
      const sourceRelativePath = `${FRIENDLY_ANSWER_DIRECTORY}/${name}`;
      const packetEntry = `answers/who-did-i-correspond-with-most/${name}`;
      const destination = join(staging, packetEntry);
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      await copyFile(sourceRelativePath, destination);
      await chmod(destination, 0o600);
      const details = await stat(destination);
      files.push({
        packetPath: packetEntry,
        sourceRelativePath,
        sizeBytes: details.size,
        sha256: await sha256File(destination),
      });
    }
    const notice = 'NOT-SANITIZED.md';
    await writeFile(
      join(staging, notice),
      '# NOT SANITIZED — PRIVATE REVIEWED MAIL ANALYSIS\n\nThis packet contains reviewed private mailbox identities and aggregate correspondence metrics. It is not safe to share publicly. Source archives, message bodies, Contacts/Calendar payloads, attachment metadata, and attachment binaries are excluded.\n',
      { mode: 0o600 },
    );
    const noticeDetails = await stat(join(staging, notice));
    files.push({
      packetPath: notice,
      sourceRelativePath: `generated/${notice}`,
      sizeBytes: noticeDetails.size,
      sha256: await sha256File(join(staging, notice)),
    });
    const manifest = {
      version: 1,
      profile: 'corresponded-most-reviewed',
      generatedAt: options.generatedAt.toISOString(),
      maximumCompressedBytes: MAX_PACKET_BYTES,
      safeToSharePublicly: false,
      containsRealPrivateData: true,
      sourceArchivesIncluded: false,
      directedMessageStreamsIncluded: false,
      messageBodiesIncluded: false,
      contactsPayloadsIncluded: false,
      calendarPayloadsIncluded: false,
      attachmentMetadataIncluded: false,
      attachmentBinariesIncluded: false,
      globalIdentityMapIncluded: false,
      files,
    };
    await writeFile(
      join(staging, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o600 },
    );
    const entries = [
      ...files.map((file) => file.packetPath),
      'manifest.json',
    ].sort((left, right) => left.localeCompare(right, 'en-US'));
    await rm(packetPath, { force: true });
    run('zip', ['-q', packetPath, '--', ...entries], staging);
    const listing = run('unzip', ['-Z1', packetPath], staging)
      .split('\n')
      .filter(Boolean)
      .sort((left, right) => left.localeCompare(right, 'en-US'));
    if (JSON.stringify(listing) !== JSON.stringify(entries)) {
      throw new Error('reviewed-private-packet-listing-mismatch');
    }
    run('unzip', ['-tqq', packetPath], staging);
    for (const file of files) {
      const extracted = spawnSync(
        'unzip',
        ['-p', packetPath, file.packetPath],
        { cwd: staging, maxBuffer: 20 * 1024 * 1024 },
      );
      if (
        extracted.status !== 0
        || createHash('sha256').update(extracted.stdout).digest('hex')
          !== file.sha256
      ) throw new Error('reviewed-private-packet-payload-hash-mismatch');
    }
    const details = await stat(packetPath);
    if (details.size > MAX_PACKET_BYTES) {
      await rm(packetPath, { force: true });
      throw new Error('reviewed-private-packet-exceeds-10-mib');
    }
    await chmod(packetPath, 0o600);
    return {
      path: relativePacketPath,
      sizeBytes: details.size,
      sha256: await sha256File(packetPath),
      archiveEntryCount: entries.length,
      crcPassed: true,
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const outputDirectory = OUTPUT_DIRECTORY;
  await assertOutputDirectoryPrivate(outputDirectory);
  const generatedAt = new Date();
  const [
    entities,
    summary,
    aliases,
    completion,
    contract,
    metric,
  ] = await Promise.all([
    readNdjson<MailboxEntity>(INPUT_PATHS.mailboxEntities, true),
    readJson<MailboxSummary>(INPUT_PATHS.mailboxSummary),
    readJson<AliasSignalFile>(INPUT_PATHS.aliasSignals),
    readJson<InputContractCompletion>(INPUT_PATHS.completedContract),
    readJson<InputContract>(INPUT_PATHS.inputContract),
    readJson<MetricSpecification>(INPUT_PATHS.metricSpecification),
  ]);
  const inputHashes = Object.fromEntries(
    await Promise.all(Object.entries(INPUT_PATHS).map(async ([key, path]) => [
      key,
      await sha256File(path),
    ])),
  ) as Record<keyof typeof INPUT_PATHS, string>;
  validateInputBinding({
    inputHashes,
    entities,
    summary,
    aliases,
    completion,
    contract,
    metric,
  });
  const calculated = calculateCorrespondenceRankings({
    entities,
    aliasSignalGroups: aliases.groups,
    topN: TOP_N,
  });
  if (!calculated.reconciliation.passed) {
    throw new Error('correspondence-ranking-reconciliation-failed');
  }
  const inputMetadata = await Promise.all(
    Object.values(INPUT_PATHS).map(metadata),
  );
  const question = questionArtifact();
  const results = {
    generatedAt: generatedAt.toISOString(),
    inputBinding: {
      passed: true,
      completionReady: true,
      boundInputCount: inputMetadata.length,
      directedStreamsRead: false,
    },
    ...calculated,
  };
  await atomicPrivateJson(join(outputDirectory, 'question.json'), question);
  await atomicPrivateJson(join(outputDirectory, 'results.json'), results);
  await atomicPrivateText(
    join(outputDirectory, 'report.html'),
    generateCorrespondedMostReport(calculated),
  );
  await atomicPrivateText(
    join(outputDirectory, 'method.md'),
    methodArtifact({ generatedAt: generatedAt.toISOString(), inputs: inputMetadata, results: calculated }),
  );
  await atomicPrivateJson(
    join(outputDirectory, 'review.json'),
    reviewArtifact(generatedAt.toISOString()),
  );
  const hashedOutputs = await Promise.all(
    OUTPUT_NAMES.filter((name) => name !== 'provenance.json')
      .map((name) => metadata(`${outputDirectory}/${name}`)),
  );
  const provenance = {
    version: 1,
    command: 'npm run mail -- questions corresponded-most',
    generatedAt: generatedAt.toISOString(),
    repositoryRelativeInputs: inputMetadata,
    outputHashBoundary:
      'Hashes and sizes cover every sibling output except provenance.json itself; a file cannot contain its own final cryptographic hash.',
    outputs: hashedOutputs,
    privatePacket:
      'Created after provenance under working/review-packets with its own per-file hash manifest.',
    sourceArchivesRead: false,
    directedMessageStreamsRead: false,
    messageBodiesRead: false,
    contactsPayloadsRead: false,
    calendarPayloadsRead: false,
    attachmentMetadataRead: false,
    attachmentBinariesRead: false,
    identityMergesCreated: false,
  };
  await atomicPrivateJson(join(outputDirectory, 'provenance.json'), provenance);
  const packet = await createPrivatePacket({ generatedAt, outputDirectory });
  console.log(JSON.stringify({
    inputBindingPassed: true,
    mailboxCounts: calculated.counts,
    rankingCounts: Object.fromEntries(
      (['integrated', 'outlook', 'gmail'] as const).map((view) => [
        view,
        Object.fromEntries(CORRESPONDENCE_RANKING_NAMES.map((ranking) => [
          ranking,
          calculated.views[view].rankings[ranking].selectedRowCount,
        ])),
      ]),
    ),
    fragmentation: calculated.fragmentation,
    reconciliationPassed: calculated.reconciliation.passed,
    outputDirectory,
    outputFiles: OUTPUT_NAMES,
    privatePacket: packet,
    privateValuesPrinted: false,
  }));
}

async function applyReviewedCorrectionsMain(
  forcedServiceMergeReviewItemIds: ReadonlySet<string>,
  forcedServiceSeparateReviewItemIds: ReadonlySet<string>,
): Promise<void> {
  if (
    forcedServiceMergeReviewItemIds.size !== 1
    || forcedServiceSeparateReviewItemIds.size !== 1
  ) {
    throw new Error('exactly-one-special-service-group-of-each-kind-required');
  }
  const generatedAtDate = new Date();
  const generatedAt = generatedAtDate.toISOString();
  const correctionPath = `${OUTPUT_DIRECTORY}/human-corrections.json`;
  const baseResultsPath = `${OUTPUT_DIRECTORY}/results.json`;
  const baseProvenancePath = `${OUTPUT_DIRECTORY}/provenance.json`;
  const reviewHash = await sha256File(correctionPath);
  const supplementalHash = await sha256File(SUPPLEMENTAL_CORRECTIONS_PATH);
  if (reviewHash !== EXPECTED_REVIEW_SHA256) {
    throw new Error('completed-review-sha256-mismatch');
  }
  if (supplementalHash !== EXPECTED_SUPPLEMENTAL_SHA256) {
    throw new Error('supplemental-corrections-sha256-mismatch');
  }
  const [
    corrections,
    supplementalCorrections,
    unreviewed,
    priorReviewed,
    priorReviewedProvenance,
    baseProvenance,
    entities,
    aliases,
    metric,
  ] = await Promise.all([
    readJson<CorrespondenceHumanCorrections>(correctionPath),
    readJson<Question1SupplementalCorrections>(SUPPLEMENTAL_CORRECTIONS_PATH),
    readJson<CorrespondenceRankingResults>(baseResultsPath),
    readJson<CorrespondenceRankingResults & {
      supplementalBinding?: { sha256?: string };
    }>(
      `${REVIEWED_OUTPUT_DIRECTORY}/results.json`,
    ),
    readJson<{ outputs: FileMetadata[] }>(
      `${REVIEWED_OUTPUT_DIRECTORY}/provenance.json`,
    ),
    readJson<{
      repositoryRelativeInputs: FileMetadata[];
      outputs: FileMetadata[];
    }>(baseProvenancePath),
    readNdjson<MailboxEntity>(INPUT_PATHS.mailboxEntities, true),
    readJson<AliasSignalFile>(INPUT_PATHS.aliasSignals),
    readJson<MetricSpecification>(INPUT_PATHS.metricSpecification),
  ]);
  const decisions = validatedDecisionCounts(corrections);
  if (
    metric.question1.minimumQualifyingMessages !== 10
    || metric.question1.minimumActiveMonths !== 4
    || metric.question1.minimumSent !== 2
    || metric.question1.minimumReceived !== 2
    || metric.question1.opaqueCompositeScoreCreated
  ) throw new Error('reviewed-metric-specification-mismatch');
  const boundInputChecks = await Promise.all(
    baseProvenance.repositoryRelativeInputs.map(async (input) => ({
      path: input.path,
      matches: await sha256File(input.path) === input.sha256,
    })),
  );
  const boundBaseResult = baseProvenance.outputs.find(
    (output) => output.path === baseResultsPath,
  );
  if (
    boundInputChecks.some((check) => !check.matches)
    || boundBaseResult?.sha256 !== await sha256File(baseResultsPath)
    || corrections.sourceBinding.baseResultsSha256
      !== await sha256File(baseResultsPath)
    || corrections.sourceBinding.baseProvenanceSha256
      !== await sha256File(baseProvenancePath)
    || corrections.sourceBinding.mailboxEntitiesSha256
      !== await sha256File(INPUT_PATHS.mailboxEntities)
    || corrections.sourceBinding.aliasSignalsSha256
      !== await sha256File(INPUT_PATHS.aliasSignals)
  ) throw new Error('reviewed-input-binding-mismatch');
  const priorReviewedResultMetadata = priorReviewedProvenance.outputs.find(
    (output) => output.path === `${REVIEWED_OUTPUT_DIRECTORY}/results.json`,
  );
  if (
    priorReviewedResultMetadata?.sha256
      !== await sha256File(`${REVIEWED_OUTPUT_DIRECTORY}/results.json`)
  ) throw new Error('prior-reviewed-result-binding-mismatch');
  const immutablePaths = [
    ...OUTPUT_NAMES.map((name) => `${OUTPUT_DIRECTORY}/${name}`),
    ...CORRECTION_NAMES.map((name) => `${OUTPUT_DIRECTORY}/${name}`),
    SUPPLEMENTAL_CORRECTIONS_PATH,
    INPUT_PATHS.mailboxEntities,
    INPUT_PATHS.mailboxSummary,
    INPUT_PATHS.aliasSignals,
    'working/deep-context/person-resolution/person-resolution.decisions.json',
    'working/deep-context/person-resolution/person-resolution-candidates.json',
    'working/deep-context/person-resolution/person-resolution-reconciliation.json',
    'working/deep-context/person-resolution/person-resolution-candidate-evidence.ndjson.gz',
  ];
  const immutableHashesBefore = await hashesForPaths(immutablePaths);
  const reviewedOverlay = applyCorrespondenceCorrectionOverlay({
    entities,
    aliasSignalGroups: aliases.groups,
    corrections,
    reviewHash,
    forcedServiceMergeReviewItemIds,
    forcedServiceSeparateReviewItemIds,
  });
  const reviewedBefore = applyReviewedPrivateLabels(
    calculateCorrespondenceRankings({
      entities: reviewedOverlay.entities,
      aliasSignalGroups: reviewedOverlay.aliasSignalGroups,
      topN: TOP_N,
    }),
    reviewedOverlay.privateLabelOverrides,
  );
  const baseline = (results: CorrespondenceRankingResults): unknown => ({
    counts: results.counts,
    views: results.views,
    fragmentation: results.fragmentation,
    reconciliation: results.reconciliation,
    excludedHighRiskAppendix: results.excludedHighRiskAppendix,
  });
  const priorIsFinalSupplemental =
    priorReviewed.supplementalBinding?.sha256 === supplementalHash;
  if (
    !priorIsFinalSupplemental
    &&
    JSON.stringify(baseline(priorReviewed))
      !== JSON.stringify(baseline(reviewedBefore))
  ) throw new Error('prior-reviewed-results-do-not-recompute');
  const supplementalResult = applyQuestion1SupplementalCorrections({
    overlay: reviewedOverlay,
    corrections: supplementalCorrections,
    supplementalHash,
  });
  const overlay = supplementalResult.overlay;
  const reviewedEntityById = new Map(
    reviewedOverlay.entities.map((entity) => [entity.mailboxId, entity]),
  );
  const newlyExcludedServiceRowCount =
    supplementalResult.supplemental.excludedServiceOrOrganizationMailboxIds
      .filter((id) => {
        const entity = reviewedEntityById.get(id);
        if (entity === undefined) {
          throw new Error('supplemental-exclusion-baseline-entity-missing');
        }
        return !entity.riskSignals.serviceOrOrganization
          && !entity.riskSignals.sharedOrRoleMailbox;
      }).length;
  const expectedEligibleDelta = 1 + newlyExcludedServiceRowCount;
  const after = applyReviewedPrivateLabels(
    calculateCorrespondenceRankings({
      entities: overlay.entities,
      aliasSignalGroups: overlay.aliasSignalGroups,
      topN: TOP_N,
    }),
    overlay.privateLabelOverrides,
  );
  if (
    priorIsFinalSupplemental
    && JSON.stringify(baseline(priorReviewed))
      !== JSON.stringify(baseline(after))
  ) throw new Error('prior-final-results-do-not-recompute');
  if (
    !after.reconciliation.passed
    || after.reconciliation.sourceAppearanceTotals.outlook
      !== reviewedBefore.reconciliation.sourceAppearanceTotals.outlook
    || after.reconciliation.sourceAppearanceTotals.gmail
      !== reviewedBefore.reconciliation.sourceAppearanceTotals.gmail
    || after.reconciliation.sourceAppearanceTotals.outlook
      !== unreviewed.reconciliation.sourceAppearanceTotals.outlook
    || after.reconciliation.sourceAppearanceTotals.gmail
      !== unreviewed.reconciliation.sourceAppearanceTotals.gmail
    || after.counts.eligibleIntegratedMailboxCount
      !== reviewedBefore.counts.eligibleIntegratedMailboxCount
        - expectedEligibleDelta
  ) throw new Error(
    `supplemental-ranking-reconciliation-failed:${JSON.stringify({
      passed: after.reconciliation.passed,
      outlookBefore: reviewedBefore.reconciliation.sourceAppearanceTotals.outlook,
      outlookAfter: after.reconciliation.sourceAppearanceTotals.outlook,
      gmailBefore: reviewedBefore.reconciliation.sourceAppearanceTotals.gmail,
      gmailAfter: after.reconciliation.sourceAppearanceTotals.gmail,
      eligibleBefore: reviewedBefore.counts.eligibleIntegratedMailboxCount,
      eligibleAfter: after.counts.eligibleIntegratedMailboxCount,
    })}`,
  );
  const changes = compareCorrespondenceRankings({
    before: reviewedBefore,
    after,
    originalToReviewedEntityId: overlay.originalToReviewedEntityId,
  });
  const reviewedExclusions = reviewedExclusionContexts({ overlay });
  const targetId = supplementalResult.supplemental.targetReviewedEntityId;
  const targetRow = (
    results: CorrespondenceRankingResults,
  ) => results.views.integrated.rankings.highestTotalDirected.rows.find((row) =>
    row.mailboxId === targetId);
  const beforeTarget = targetRow(reviewedBefore);
  const afterTarget = targetRow(after);
  if (beforeTarget === undefined || afterTarget === undefined) {
    throw new Error('supplemental-target-not-in-bounded-volume-ranking');
  }
  const ranks = (
    results: CorrespondenceRankingResults,
  ): Record<typeof CORRESPONDENCE_RANKING_NAMES[number], number | null> =>
    Object.fromEntries(CORRESPONDENCE_RANKING_NAMES.map((ranking) => [
      ranking,
      results.views.integrated.rankings[ranking].rows.find((row) =>
        row.mailboxId === targetId)?.rank ?? null,
    ])) as Record<typeof CORRESPONDENCE_RANKING_NAMES[number], number | null>;
  const supplementalExclusionIds = new Set(
    supplementalResult.supplemental.excludedServiceOrOrganizationMailboxIds,
  );
  const supplementalExclusions = reviewedExclusions
    .filter((row) => supplementalExclusionIds.has(row.mailboxId))
    .map((row): ReviewedExcludedContext => {
      const decision =
        supplementalCorrections.excludeServiceOrOrganization.find((item) =>
          item.mailboxId === row.mailboxId);
      if (decision === undefined) {
        throw new Error('supplemental-exclusion-decision-missing');
      }
      const reasonSubject = decision.humanReason.split(' is ')[0]?.trim();
      const displaySubject =
        reasonSubject === undefined || reasonSubject.length === 0
          ? (row.privateLabel.split(' | ')[0] ?? row.mailboxId)
          : reasonSubject;
      return {
        ...row,
        privateLabel:
          `${displaySubject} | ${decision.normalizedAddress}`,
      };
    });
  if (supplementalExclusions.length !== 2) {
    throw new Error('supplemental-exclusion-context-count-mismatch');
  }
  const delta: FinalSupplementalAnswerDelta = {
    targetMailboxId: targetId,
    targetLabel: supplementalResult.supplemental.targetReviewedEntityLabel,
    beforeRow: beforeTarget,
    afterRow: afterTarget,
    beforeRanks: ranks(reviewedBefore),
    afterRanks: ranks(after),
    supplementalExclusions,
    eligibleBefore: reviewedBefore.counts.eligibleIntegratedMailboxCount,
    eligibleAfter: after.counts.eligibleIntegratedMailboxCount,
  };
  await privateDirectory(REVIEWED_OUTPUT_DIRECTORY);
  await privateDirectory(FRIENDLY_ANSWER_DIRECTORY);
  const existingReviewed = await readdir(REVIEWED_OUTPUT_DIRECTORY);
  for (const name of existingReviewed) {
    if (!REVIEWED_OUTPUT_NAMES.includes(
      name as typeof REVIEWED_OUTPUT_NAMES[number],
    )) throw new Error(`unexpected-reviewed-output-entry:${name}`);
    const details = await lstat(join(REVIEWED_OUTPUT_DIRECTORY, name));
    if (!details.isFile() || details.isSymbolicLink()) {
      throw new Error(`reviewed-output-not-regular-file:${name}`);
    }
  }
  const existingFriendly = await readdir(FRIENDLY_ANSWER_DIRECTORY);
  for (const name of existingFriendly) {
    if (!FRIENDLY_ANSWER_NAMES.includes(
      name as typeof FRIENDLY_ANSWER_NAMES[number],
    )) throw new Error(`unexpected-friendly-answer-entry:${name}`);
    const details = await lstat(join(FRIENDLY_ANSWER_DIRECTORY, name));
    if (!details.isFile() || details.isSymbolicLink()) {
      throw new Error(`friendly-answer-not-regular-file:${name}`);
    }
  }
  const correctionsApplied = {
    version: 2,
    scope: 'question-1-correction-overlay-only',
    generatedAt,
    reviewBinding: {
      path: correctionPath,
      sha256: reviewHash,
      reviewItemCount: 30,
      decisionCounts: decisions,
    },
    supplementalBinding: {
      path: SUPPLEMENTAL_CORRECTIONS_PATH,
      sha256: supplementalHash,
      bindingPassed: true,
      decisionCount: supplementalResult.supplemental.decisionCount,
    },
    supplementalDecisions: supplementalResult.supplemental,
    specialClassificationInterpretation: {
      forcedServiceMergeReviewItemIds:
        [...forcedServiceMergeReviewItemIds].sort(),
      forcedServiceSeparateReviewItemIds:
        [...forcedServiceSeparateReviewItemIds].sort(),
      mergedGroupClassifiedAfterApprovedMerge: true,
      separateGroupRemainedUnmerged: true,
    },
    ...overlay.applied,
    globalIdentityMapChanged: false,
    mailboxEntitiesChanged: false,
    aliasSignalArtifactChanged: false,
    originalQuestion1OutputsChanged: false,
  };
  const reviewedResults = {
    generatedAt,
    reviewBinding: {
      path: correctionPath,
      sha256: reviewHash,
    },
    supplementalBinding: {
      path: SUPPLEMENTAL_CORRECTIONS_PATH,
      sha256: supplementalHash,
    },
    overlay: {
      postMergeMailboxEntityCount: overlay.applied.postMergeMailboxEntityCount,
      reviewedServiceOrOrganizationEntityCount:
        overlay.applied.reviewedServiceOrOrganizationEntityIds.length,
      reviewedSharedOrRoleEntityCount:
        overlay.applied.reviewedSharedOrRoleEntityIds.length,
    },
    supplementalDelta: {
      targetReviewedEntityId: targetId,
      beforeMetrics: beforeTarget.metrics,
      afterMetrics: afterTarget.metrics,
      beforeRanks: delta.beforeRanks,
      afterRanks: delta.afterRanks,
      eligibleBefore: delta.eligibleBefore,
      eligibleAfter: delta.eligibleAfter,
      excludedServiceOrOrganizationMailboxIds:
        supplementalResult.supplemental
          .excludedServiceOrOrganizationMailboxIds,
      eligibleRowReconciliation: {
        mergeDelta: 1,
        newlyExcludedServiceRowCount,
        alreadyRiskExcludedServiceDecisionCount:
          supplementalResult.supplemental
            .excludedServiceOrOrganizationMailboxIds.length
          - newlyExcludedServiceRowCount,
        totalEligibleDelta: expectedEligibleDelta,
      },
    },
    beforeAfter: changes,
    ...after,
    reviewedIdentityUnit:
      'Explicitly reviewed Question 1 entity when merged; otherwise one exact normalized mailbox.',
    reviewedCrossSourceAlignment:
      'Exact normalized address equality automatically, plus only the five explicitly approved Question 1 merge decisions.',
  };
  const executiveMarkdown = generateFinalSupplementalAnswerMarkdown({
    before: reviewedBefore,
    after,
    changes,
    applied: overlay.applied,
    delta,
  });
  const executiveHtml = generateFinalSupplementalAnswerHtml({
    before: reviewedBefore,
    after,
    changes,
    applied: overlay.applied,
    delta,
  });
  const appendicesHtml = generateReviewedAppendicesHtml({
    results: after,
    changes,
    reviewedExclusions,
  });
  const method = finalSupplementalMethodArtifact({
    generatedAt,
    reviewHash,
    supplementalHash,
    before: reviewedBefore,
    after,
    overlay,
    supplemental: supplementalResult.supplemental,
    delta,
  });
  const friendlyReadme = `# Who did I correspond with most?

Open \`answer.html\` for the concise, locally masked answer. Full ranking tables and source details are in \`detailed-results.html\`; the final correction delta is in \`method.md\`. Remaining limitations: unresolved identity fragmentation, sparse long-span activity, and correspondence counts that do not establish relationship meaning.
`;
  await atomicPrivateJson(
    `${REVIEWED_OUTPUT_DIRECTORY}/corrections-applied.json`,
    correctionsApplied,
  );
  await atomicPrivateJson(
    `${REVIEWED_OUTPUT_DIRECTORY}/results.json`,
    reviewedResults,
  );
  await atomicPrivateText(
    `${REVIEWED_OUTPUT_DIRECTORY}/executive-summary.md`,
    executiveMarkdown,
  );
  await atomicPrivateText(
    `${REVIEWED_OUTPUT_DIRECTORY}/executive-summary.html`,
    executiveHtml,
  );
  await atomicPrivateText(
    `${REVIEWED_OUTPUT_DIRECTORY}/appendices.html`,
    appendicesHtml,
  );
  await atomicPrivateText(
    `${REVIEWED_OUTPUT_DIRECTORY}/method.md`,
    method,
  );
  await atomicPrivateText(
    `${FRIENDLY_ANSWER_DIRECTORY}/README.md`,
    friendlyReadme,
  );
  await atomicPrivateText(
    `${FRIENDLY_ANSWER_DIRECTORY}/answer.md`,
    executiveMarkdown,
  );
  await atomicPrivateText(
    `${FRIENDLY_ANSWER_DIRECTORY}/answer.html`,
    executiveHtml,
  );
  await atomicPrivateText(
    `${FRIENDLY_ANSWER_DIRECTORY}/detailed-results.html`,
    appendicesHtml,
  );
  await atomicPrivateText(
    `${FRIENDLY_ANSWER_DIRECTORY}/method.md`,
    method,
  );
  const provenanceInputs = [
    correctionPath,
    SUPPLEMENTAL_CORRECTIONS_PATH,
    baseResultsPath,
    baseProvenancePath,
    ...Object.values(INPUT_PATHS),
  ].filter((path, index, values) => values.indexOf(path) === index);
  const provenanceInputMetadata = await Promise.all(
    provenanceInputs.map(metadata),
  );
  const provenanceOutputs = await Promise.all(
    REVIEWED_OUTPUT_NAMES.filter((name) => name !== 'provenance.json')
      .map((name) => metadata(`${REVIEWED_OUTPUT_DIRECTORY}/${name}`)),
  );
  const friendlyOutputs = await Promise.all(
    FRIENDLY_ANSWER_NAMES.map((name) =>
      metadata(`${FRIENDLY_ANSWER_DIRECTORY}/${name}`)),
  );
  await atomicPrivateJson(
    `${REVIEWED_OUTPUT_DIRECTORY}/provenance.json`,
    {
      version: 2,
      command:
        'npm run mail -- questions corresponded-most --apply-review',
      generatedAt,
      repositoryRelativeInputs: provenanceInputMetadata,
      outputHashBoundary:
        'Hashes and sizes cover every sibling output except provenance.json itself.',
      outputs: provenanceOutputs,
      friendlyOutputs,
      reviewBindingPassed: true,
      supplementalBindingPassed: true,
      sourceArchivesRead: false,
      directedMessageStreamsRead: false,
      messageBodiesRead: false,
      contactsPayloadsRead: false,
      calendarPayloadsRead: false,
      attachmentMetadataRead: false,
      attachmentBinariesRead: false,
      globalIdentityMapChanged: false,
      rankingAlgorithmChanged: false,
    },
  );
  const packet = await createReviewedPrivatePacket({
    generatedAt: generatedAtDate,
  });
  const immutableHashesAfter = await hashesForPaths(immutablePaths);
  if (
    JSON.stringify(immutableHashesAfter) !== JSON.stringify(immutableHashesBefore)
  ) throw new Error('original-or-global-identity-artifact-changed');
  const executiveWordCount = executiveMarkdown.trim().split(/\s+/u).length;
  if (executiveWordCount > 1_200) {
    throw new Error('final-answer-exceeds-one-page-word-cap');
  }
  const integratedChanges = changes.filter((change) =>
    change.view === 'integrated');
  console.log(JSON.stringify({
    reviewBindingPassed: true,
    reviewSha256: reviewHash,
    supplementalBindingPassed: true,
    supplementalSha256: supplementalHash,
    supplementalDecisionCount: supplementalResult.supplemental.decisionCount,
    decisionCounts: decisions,
    targetDelta: {
      before: {
        directed: beforeTarget.metrics.directed,
        sent: beforeTarget.metrics.sent,
        received: beforeTarget.metrics.received,
        activeMonths: beforeTarget.metrics.activeMonthCount,
        observedSpanMonths: beforeTarget.metrics.observedSpanMonths,
        ranks: delta.beforeRanks,
      },
      after: {
        directed: afterTarget.metrics.directed,
        sent: afterTarget.metrics.sent,
        received: afterTarget.metrics.received,
        activeMonths: afterTarget.metrics.activeMonthCount,
        observedSpanMonths: afterTarget.metrics.observedSpanMonths,
        ranks: delta.afterRanks,
      },
    },
    overlayCounts: {
      inputMailboxEntities: overlay.applied.inputMailboxEntityCount,
      mergedMemberMailboxCount: overlay.applied.mergedMemberMailboxCount,
      postMergeMailboxEntities: overlay.applied.postMergeMailboxEntityCount,
      selfExcluded: after.counts.authoritativeSelfExcluded,
      riskExcluded: after.counts.anyExcludedRiskCount,
      eligibleBeforeSupplemental: delta.eligibleBefore,
      eligibleAfterSupplemental: delta.eligibleAfter,
      reviewedServiceOrOrganizationEntities:
        overlay.applied.reviewedServiceOrOrganizationEntityIds.length,
    },
    materialChanges: {
      integratedLeadersChanged: integratedChanges.filter((change) =>
        change.topEntityChanged).length,
      integratedTop10Additions: integratedChanges.reduce(
        (sum, change) => sum + change.top10AddedEntityIds.length,
        0,
      ),
      integratedTop10Removals: integratedChanges.reduce(
        (sum, change) => sum + change.top10RemovedEntityIds.length,
        0,
      ),
    },
    remainingFragmentation: after.fragmentation,
    executiveSummary: {
      wordCount: executiveWordCount,
      markdownBytes: Buffer.byteLength(executiveMarkdown),
      htmlBytes: Buffer.byteLength(executiveHtml),
    },
    outputDirectory: REVIEWED_OUTPUT_DIRECTORY,
    friendlyAnswerDirectory: FRIENDLY_ANSWER_DIRECTORY,
    firstFileToOpen: `${FRIENDLY_ANSWER_DIRECTORY}/answer.html`,
    packet,
    originalQuestion1OutputsUnchanged: true,
    globalIdentityArtifactsUnchanged: true,
    privateValuesPrinted: false,
  }));
}

const arguments_ = process.argv.slice(2);
if (arguments_.length === 1 && arguments_[0] === '--prepare-review') {
  await prepareHumanCorrectionsMain();
} else if (
  arguments_.length === 5
  && arguments_[0] === '--apply-review'
  && arguments_[1] === '--service-merge-group'
  && arguments_[2] !== undefined
  && arguments_[3] === '--service-separate-group'
  && arguments_[4] !== undefined
) {
  await applyReviewedCorrectionsMain(
    new Set([arguments_[2]]),
    new Set([arguments_[4]]),
  );
} else if (arguments_.length === 0) {
  await main();
} else {
  throw new Error(
    'Usage: questions corresponded-most [--prepare-review | --apply-review --service-merge-group <opaque-review-item-id> --service-separate-group <opaque-review-item-id>]',
  );
}
