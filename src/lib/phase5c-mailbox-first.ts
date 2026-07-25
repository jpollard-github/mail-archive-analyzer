import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { TextDecoder } from 'node:util';
import { createGunzip } from 'node:zlib';
import {
  validatePersonResolutionDecisionBindings,
} from './phase5b-person-resolution.js';
import type {
  Phase5CInputDefinition,
  Phase5CInputInventoryRow,
  Phase5CMetricSpecification,
  Phase5CNonprivateCounts,
  Phase5CQuestionFeasibility,
  Phase5CRunState,
  Phase5CStageRecord,
} from '../model/phase5c-mailbox-first.js';

const PHASE5C_STAGE_IDS = new Set(['phase5c-entry-gate', 'phase5c-input-contract']);
const SOURCE_ARCHIVE_EXTENSIONS = new Set([
  '.olm', '.mbox', '.pst', '.ost', '.zip', '.ics', '.vcf', '.vcard', '.bin',
]);
export const PHASE5C_EXPECTED_GATE_VALUES: Record<string, unknown> = {
  mailboxFirstPhase5CReady: true,
  personResolvedPhase5CReady: false,
  correctedCandidateCount: 0,
  pendingCandidateCount: 0,
  acceptedNewMergeCount: 0,
  phase5CStartedAutomatically: false,
  phase5ACloseoutRemainsComplete: true,
  mailboxIndexReconciles: true,
  candidateQualityAuditPasses: true,
  decisionCandidatesUseIndependentCandidateFormingEvidence: true,
  pendingCandidatesExcludedFromMergedTotals: true,
  aliasSignalGroupsExcludedFromMergedTotals: true,
  acceptedNewCrossAddressMapCreated: false,
  exactMailboxEqualityOnlyDefaultCrossSourceAlignment: true,
  authoritativeSelfIdentitiesRemainCurrent: true,
  existingExplicitPrivateMappingsRemainAuthoritative: true,
  sourceBoundariesRemainPreserved: true,
  sourceArchiveRead: false,
  attachmentBinaryRead: false,
  reasonCodes: [],
};
const OBSOLETE_GATE_FIELDS = [
  'phase5CReady',
  'mailboxFirstReady',
  'personResolvedReady',
  'sourceArchivesReopened',
  'attachmentBinaryAccessed',
];
export const PHASE5C_EXPECTED_PHASE5B_HASHES: Record<string, string> = {
  'deep-context/person-resolution/phase5b-mailbox-first.completed.json':
    'f012402587ce383536df0097a838b04f0345820b4602ea71989a4f1c5083a295',
  'deep-context/person-resolution/mailbox-entity-summary.json':
    'fea4eca434523896b127742e61bf30e00e177c49923c172c66121baf0f016858',
  'deep-context/person-resolution/person-resolution-candidates.json':
    'ae25fe67b10594d3bae5cf88564dac46641962d92d5bbfa5654cc4cf030541d7',
  'deep-context/person-resolution/candidate-inflation-audit.json':
    '5898555e80f5caa6c5895434a186633c09961d70181d3def58238bb30f0eaa09',
  'deep-context/person-resolution/display-name-alias-signals.json':
    '789a050e8a89cc41cbe02d1871daad775ce53da3e57f73653334d344b598a15d',
  'deep-context/person-resolution/person-resolution-reconciliation.json':
    'ca4226f8e82cf863c2c92a024055455cbbd3b786d8f90d12b8ebb0e4faed0abc',
  'deep-context/person-resolution/person-resolution-decision-template-metadata.json':
    '31f85529377590632a4627f78b756169099c3240cdf60324fd005fcf987402d5',
  'deep-context/person-resolution/display-name-alias-signals-report.html':
    'b00bbf1448c4f83ecb79b12a289a0f4e5d65af2c8a29e09da05ccab625b05a9b',
  'deep-context/phase5b-self-identity-delta.json':
    '60de3529cb1cab1f2ee193603babfeff85914e9bd0c15686164275643549ab34',
  'deep-context/correspondent-atlas-preview.json':
    '4ebd082dd51b1e4f46a2eec366e3b5989e11ff368f6b3c3f30431f01a85895a9',
};
export const PHASE5C_EXPECTED_COUNTS: Phase5CNonprivateCounts = {
  mailboxEntities: 2476,
  gmailOnlyMailboxEntities: 1022,
  outlookOnlyMailboxEntities: 1258,
  sharedMailboxEntities: 196,
  authoritativeSelfEntities: 9,
  authoritativeManualMapMailboxEntities: 0,
  outlookDirectedRows: 8046,
  gmailDirectedRows: 12427,
  candidateRows: 0,
  candidateEvidenceRows: 0,
  aliasSignalGroups: 91,
};

export type Phase5CPaths = {
  repositoryRoot: string;
  workingRoot: string;
  deepRoot: string;
  phase5CRoot: string;
  phase5BRunState: string;
  phase5BDecisionMetadata: string;
  phase5BDecisionTemplate: string;
  phase5BMailboxCompletion: string;
  phase5BMailboxSummary: string;
  phase5BCandidates: string;
  phase5BCandidateEvidence: string;
  phase5BAliasSignals: string;
  entryGate: string;
  inputContract: string;
  metricSpec: string;
  report: string;
  completed: string;
  runState: string;
};

export const defaultPhase5CPaths = (repositoryRoot = resolve('.')): Phase5CPaths => {
  const workingRoot = join(repositoryRoot, 'working');
  const deepRoot = join(workingRoot, 'deep-context');
  const phase5CRoot = join(deepRoot, 'human-questions');
  const personResolutionRoot = join(deepRoot, 'person-resolution');
  return {
    repositoryRoot,
    workingRoot,
    deepRoot,
    phase5CRoot,
    phase5BRunState: join(deepRoot, 'run-state.json'),
    phase5BDecisionMetadata: join(
      personResolutionRoot,
      'person-resolution-decision-template-metadata.json',
    ),
    phase5BDecisionTemplate: join(personResolutionRoot, 'person-resolution.decisions.json'),
    phase5BMailboxCompletion: join(
      personResolutionRoot,
      'phase5b-mailbox-first.completed.json',
    ),
    phase5BMailboxSummary: join(personResolutionRoot, 'mailbox-entity-summary.json'),
    phase5BCandidates: join(personResolutionRoot, 'person-resolution-candidates.json'),
    phase5BCandidateEvidence: join(
      personResolutionRoot,
      'person-resolution-candidate-evidence.ndjson.gz',
    ),
    phase5BAliasSignals: join(personResolutionRoot, 'display-name-alias-signals.json'),
    entryGate: join(phase5CRoot, 'phase5c-entry-gate.json'),
    inputContract: join(phase5CRoot, 'phase5c-input-contract.json'),
    metricSpec: join(phase5CRoot, 'phase5c-metric-spec.json'),
    report: join(phase5CRoot, 'phase5c-input-contract-report.html'),
    completed: join(phase5CRoot, 'phase5c-input-contract.completed.json'),
    runState: join(phase5CRoot, 'phase5c-run-state.json'),
  };
};

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;
const sortedUnique = (values: string[]): string[] => [...new Set(values)].sort(compareText);
const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
export async function phase5CSha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
async function readJson<T>(path: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    throw new Error(`phase5c-json-read-failed:${basename(path)}`);
  }
}
async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}
export async function writePhase5CPrivateJson(path: string, value: unknown): Promise<void> {
  await privateDirectory(resolve(path, '..'));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}
async function writePhase5CPrivateText(path: string, value: string): Promise<void> {
  await privateDirectory(resolve(path, '..'));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, value, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

async function* strictLfLines(
  path: string,
  compressed: boolean,
): AsyncGenerator<string> {
  const raw = createReadStream(path);
  const input = compressed ? raw.pipe(createGunzip()) : raw;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  try {
    for await (const chunk of input) {
      pending += decoder.decode(chunk as Buffer, { stream: true });
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const line = pending.slice(0, newline).replace(/\r$/u, '');
        pending = pending.slice(newline + 1);
        yield line;
        newline = pending.indexOf('\n');
      }
    }
    pending += decoder.decode();
  } catch {
    throw new Error(`phase5c-input-stream-decode-failed:${basename(path)}`);
  }
  if (pending.length > 0) yield pending.replace(/\r$/u, '');
}

async function countNdjsonRows(path: string, compressed: boolean): Promise<number> {
  let count = 0;
  for await (const line of strictLfLines(path, compressed)) if (line.trim()) count += 1;
  return count;
}

function collectSchemaFieldPaths(
  value: unknown,
  prefix: string,
  paths: Set<string>,
): void {
  if (Array.isArray(value)) {
    const arrayPath = `${prefix}[]`;
    if (prefix) paths.add(arrayPath);
    for (const item of value) collectSchemaFieldPaths(item, arrayPath, paths);
    return;
  }
  if (typeof value !== 'object' || value === null) {
    if (prefix) paths.add(prefix);
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    paths.add(path);
    collectSchemaFieldPaths(nested, path, paths);
  }
}

function valueAtFieldPath(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null || !(part in current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function assertPhase5CInputPathAllowed(
  path: string,
  repositoryRoot = resolve('.'),
): void {
  const absolute = resolve(path);
  const relativePath = relative(repositoryRoot, absolute);
  if (
    relativePath === '..'
    || relativePath.startsWith(`..${sep}`)
    || resolve(repositoryRoot, relativePath) !== absolute
  ) throw new Error('phase5c-input-path-escapes-repository');
  const normalized = relativePath.split(sep).join('/');
  const allowedPrivateConfig = normalized === 'private-data/mail-identities.json'
    || normalized === 'private-data/person-email-map.json';
  if (!normalized.startsWith('working/') && !allowedPrivateConfig) {
    throw new Error('phase5c-input-path-outside-derived-allowlist');
  }
  const lower = normalized.toLocaleLowerCase('en-US');
  if (
    SOURCE_ARCHIVE_EXTENSIONS.has(extname(lower))
    || /(?:^|\/)attachments?(?:[./-]|$)/u.test(lower)
    || lower.includes('physical-attachment')
  ) throw new Error('phase5c-input-path-source-archive-or-attachment-binary');
}

const definition = (
  paths: Phase5CPaths,
  contractId: string,
  relativePath: string,
  containerType: Phase5CInputDefinition['containerType'],
  sourceScope: Phase5CInputDefinition['sourceScope'],
  requiredFieldPaths: string[],
  options: { required?: boolean; jsonRowCountFieldPath?: string } = {},
): Phase5CInputDefinition => ({
  contractId,
  path: join(paths.repositoryRoot, relativePath),
  required: options.required ?? true,
  containerType,
  sourceScope,
  requiredFieldPaths,
  privateContentClassification: 'private-existing-derived-input',
  ...(options.jsonRowCountFieldPath === undefined
    ? {}
    : { jsonRowCountFieldPath: options.jsonRowCountFieldPath }),
});

export async function buildPhase5CInputDefinitions(
  paths: Phase5CPaths = defaultPhase5CPaths(),
): Promise<Phase5CInputDefinition[]> {
  const rows: Phase5CInputDefinition[] = [
    definition(paths, 'mailbox-entities', 'working/deep-context/person-resolution/mailbox-entities.ndjson.gz', 'gzip-ndjson', 'cross-source-exact-mailbox', [
      'mailboxId', 'sourcePresence', 'sources.gmail.messageAppearances',
      'sources.gmail.directionCounts.sent', 'sources.gmail.directionCounts.received',
      'sources.gmail.activeMonths[]', 'sources.gmail.folderOrLabelEvidence[].value',
      'sources.outlook.messageAppearances', 'sources.outlook.directionCounts.sent',
      'sources.outlook.directionCounts.received', 'sources.outlook.activeMonths[]',
      'sources.outlook.folderOrLabelEvidence[].value',
      'riskSignals.serviceOrOrganization', 'riskSignals.sharedOrRoleMailbox',
      'authoritativeSelf', 'authoritativeManualPersonMap',
    ]),
    definition(paths, 'mailbox-summary', 'working/deep-context/person-resolution/mailbox-entity-summary.json', 'json', 'phase5b', [
      'mailboxEntityCount', 'sourcePresenceDistribution.gmail-only',
      'sourcePresenceDistribution.outlook-only', 'sourcePresenceDistribution.shared',
      'authoritativeSelfEntityCount', 'authoritativeManualMapEntityCount',
      'messageRowsBySource.gmail', 'messageRowsBySource.outlook',
    ]),
    definition(paths, 'outlook-directed-messages', 'working/message-correspondents-directed.ndjson', 'ndjson', 'outlook', [
      'recordedAt.value', 'recordedAt.year', 'direction', 'correspondentKeys[]',
      'folderPath', 'parseStatus',
    ]),
    definition(paths, 'gmail-directed-messages', 'working/gmail-message-directed.ndjson', 'ndjson', 'gmail', [
      'recordedAt.year', 'recordedAt.month', 'direction', 'correspondentKeys[]',
      'gmailLabels[]', 'parseStatus',
    ]),
    definition(paths, 'outlook-message-index', 'working/deep-context/outlook/message-index.ndjson', 'ndjson', 'outlook', [
      'stableSourceIdentity', 'contentRecordId', 'recordedAt.value', 'direction',
      'inReplyTo', 'references[]', 'sourceParseStatus', 'representationStatus',
    ]),
    definition(paths, 'gmail-message-index', 'working/deep-context/gmail/message-index.ndjson', 'ndjson', 'gmail', [
      'stableSourceIdentity', 'contentRecordId', 'recordedAt.year', 'recordedAt.month',
      'direction', 'gmailLabels[]', 'inReplyTo', 'references[]', 'sourceParseStatus',
      'representationStatus',
    ]),
    definition(paths, 'outlook-message-content', 'working/deep-context/outlook/message-content.ndjson.gz', 'gzip-ndjson', 'outlook', [
      'contentRecordId', 'canonicalText', 'canonicalTextSource', 'segmentation.spans[]',
      'segmentation.spans[].kind', 'segmentation.spans[].start',
      'segmentation.spans[].end', 'segmentation.spans[].reasonCode',
      'segmentation.spans[].confidence', 'sourceParseStatus', 'representationStatus',
    ]),
    definition(paths, 'gmail-message-content', 'working/deep-context/gmail/message-content.ndjson.gz', 'gzip-ndjson', 'gmail', [
      'contentRecordId', 'canonicalText', 'canonicalTextSource', 'segmentation.spans[]',
      'segmentation.spans[].kind', 'segmentation.spans[].start',
      'segmentation.spans[].end', 'segmentation.spans[].reasonCode',
      'segmentation.spans[].confidence', 'sourceParseStatus', 'representationStatus',
    ]),
    definition(paths, 'segmentation-validation', 'working/deep-context/segmentation-validation.json', 'json', 'phase5a', [
      'messageRowsValidated', 'spanCount', 'invalidSpanCount', 'allSpansValid',
    ]),
    definition(paths, 'thread-header-evidence', 'working/deep-context/thread-header-evidence.ndjson.gz', 'gzip-ndjson', 'phase5a', [
      'source', 'from', 'to', 'evidenceType', 'strength',
      'canonicalConversationAsserted',
    ]),
    definition(paths, 'thread-header-summary', 'working/deep-context/thread-header-evidence-summary.json', 'json', 'phase5a', [
      'edgeRows', 'evidenceTypeCounts', 'crossSourceRule', 'bodySimilarityUsed',
      'canonicalConversationsConstructed',
    ]),
    definition(paths, 'thread-evidence-before-after', 'working/deep-context/thread-evidence-before-after.json', 'json', 'phase5a', [
      'beforeEdgeRows', 'afterEdgeRows', 'beforeEvidenceTypeCounts',
      'afterEvidenceTypeCounts',
    ]),
    definition(paths, 'identity-evidence', 'working/deep-context/identity-evidence.ndjson.gz', 'gzip-ndjson', 'phase5a', [
      'evidenceType', 'source', 'personMergeAsserted',
    ]),
    definition(paths, 'identity-evidence-review', 'working/deep-context/identity-evidence-review.json', 'json', 'phase5a', [
      'samples[]',
    ]),
    definition(paths, 'outlook-contacts', 'working/deep-context/outlook/contacts.ndjson.gz', 'gzip-ndjson', 'outlook', [
      'stableSourceIdentity', 'emailAddresses[]', 'sourceParseStatus',
    ]),
    definition(paths, 'google-contacts', 'working/deep-context/gmail/contacts.ndjson.gz', 'gzip-ndjson', 'gmail', [
      'stableSourceIdentity', 'emailAddresses[]', 'sourceParseStatus',
    ]),
    definition(paths, 'outlook-calendar', 'working/deep-context/outlook/calendar-events.ndjson.gz', 'gzip-ndjson', 'outlook', [
      'stableSourceIdentity', 'sourceParseStatus',
    ]),
    definition(paths, 'google-calendar', 'working/deep-context/gmail/calendar-events.ndjson.gz', 'gzip-ndjson', 'gmail', [
      'stableSourceIdentity', 'sourceParseStatus',
    ]),
    definition(paths, 'correspondence-archaeology', 'working/correspondence-archaeology-enriched-summary.json', 'json', 'cross-source-exact-mailbox', [
      'lostContactCandidates[]',
    ]),
    definition(paths, 'correspondent-atlas-preview', 'working/deep-context/correspondent-atlas-preview.json', 'json', 'phase5b', [
      'sections', 'sourceSeparationRule', 'mailboxEntityIsNaturalPerson',
      'pendingCandidatesUsedAsAcceptedPeople',
    ]),
    definition(paths, 'self-identity-configuration', 'private-data/mail-identities.json', 'json', 'private-configuration', [
      'version', 'identities[]',
    ]),
    definition(paths, 'explicit-private-person-map', 'private-data/person-email-map.json', 'json', 'private-configuration', [
      'version', 'people[]',
    ], { required: false }),
    definition(paths, 'phase5b-candidates', 'working/deep-context/person-resolution/person-resolution-candidates.json', 'json', 'phase5b', [
      'candidateCount', 'candidateFormingRuleVersion', 'candidates[]',
    ], { jsonRowCountFieldPath: 'candidateCount' }),
    definition(paths, 'phase5b-candidate-evidence', 'working/deep-context/person-resolution/person-resolution-candidate-evidence.ndjson.gz', 'gzip-ndjson', 'phase5b', [
    ]),
    definition(paths, 'phase5b-alias-signals', 'working/deep-context/person-resolution/display-name-alias-signals.json', 'json', 'phase5b', [
      'signalGroupCount', 'candidateDecisionRequired', 'influencesMergedPersonTotals',
      'groups[]', 'groups[].signalGroupId', 'groups[].candidateDecisionRequired',
    ], { jsonRowCountFieldPath: 'signalGroupCount' }),
    definition(paths, 'phase5b-candidate-inflation-audit', 'working/deep-context/person-resolution/candidate-inflation-audit.json', 'json', 'phase5b', [
      'passed', 'after.pairRowCount',
      'explicitlyConfirmsNoAfterCandidateFormedOnlyByNameTimelineContextFrequencySignaturePhoneFaxCalendarOrThread',
    ]),
    definition(paths, 'phase5b-reconciliation', 'working/deep-context/person-resolution/person-resolution-reconciliation.json', 'json', 'phase5b', [
      'passed', 'candidateCount', 'acceptedCrossAddressPersonMapCreated',
      'pendingCandidatesInfluenceMergedPersonTotals',
      'displayNameAliasSignalsInfluenceMergedPersonTotals',
      'sourceSpecificTotalsRemainSeparate',
    ]),
    definition(paths, 'phase5b-decision-metadata', 'working/deep-context/person-resolution/person-resolution-decision-template-metadata.json', 'json', 'phase5b', [
      'candidateCount', 'pendingDecisionCount', 'acceptedCrossAddressMapCreated',
      'sourceBindings',
    ]),
    definition(paths, 'phase5b-mailbox-first-completion', 'working/deep-context/person-resolution/phase5b-mailbox-first.completed.json', 'json', 'phase5b', Object.keys(PHASE5C_EXPECTED_GATE_VALUES)),
    definition(paths, 'phase5b-self-identity-delta', 'working/deep-context/phase5b-self-identity-delta.json', 'json', 'phase5b', [
      'sourceArchivesReopened', 'attachmentBinaryAccessed',
    ]),
  ];
  const earlyDirectory = join(paths.workingRoot, 'early-insights');
  if (await exists(earlyDirectory)) {
    const names = (await readdir(earlyDirectory))
      .filter((name) => /^0\d-[a-z0-9-]+\.md$/u.test(name))
      .sort(compareText);
    for (const [index, name] of names.entries()) {
      rows.push(definition(
        paths,
        `early-insight-${String(index).padStart(2, '0')}`,
        `working/early-insights/${name}`,
        'markdown',
        'documentation',
        [],
        { required: false },
      ));
    }
  }
  for (const row of rows) assertPhase5CInputPathAllowed(row.path, paths.repositoryRoot);
  return rows.sort((left, right) => compareText(left.contractId, right.contractId));
}

export async function inventoryPhase5CInput(
  input: Phase5CInputDefinition,
  repositoryRoot = resolve('.'),
): Promise<Phase5CInputInventoryRow> {
  assertPhase5CInputPathAllowed(input.path, repositoryRoot);
  const reasons: string[] = [];
  let metadata: Awaited<ReturnType<typeof lstat>> | undefined;
  try {
    metadata = await lstat(input.path);
  } catch {
    reasons.push(input.required ? 'required-input-missing' : 'optional-input-missing');
  }
  if (metadata === undefined) {
    return {
      contractId: input.contractId,
      path: relative(repositoryRoot, input.path).split(sep).join('/'),
      exists: false,
      regularFile: false,
      symbolicLink: false,
      byteSize: null,
      sha256: null,
      compressionContainerType: input.containerType,
      rowCount: null,
      sourceScope: input.sourceScope,
      schemaFieldPathsObserved: [],
      requiredFieldPathsPresent: [],
      requiredFieldPathsAbsent: [...input.requiredFieldPaths].sort(compareText),
      privateContentClassification: input.privateContentClassification,
      sourceArchivePath: false,
      attachmentBinaryPath: false,
      suitabilityReasonCodes: reasons,
    };
  }
  if (metadata.isSymbolicLink()) reasons.push('symbolic-link-forbidden');
  if (!metadata.isFile()) reasons.push('input-not-regular-file');
  const schemaPaths = new Set<string>();
  let rowCount: number | null = null;
  if (metadata.isFile() && !metadata.isSymbolicLink()) {
    try {
      if (input.containerType === 'json') {
        const value = await readJson<unknown>(input.path);
        collectSchemaFieldPaths(value, '', schemaPaths);
        if (input.jsonRowCountFieldPath !== undefined) {
          const counted = valueAtFieldPath(value, input.jsonRowCountFieldPath);
          rowCount = typeof counted === 'number' ? counted : null;
          if (rowCount === null) reasons.push('json-row-count-field-missing');
        }
      } else if (input.containerType === 'ndjson' || input.containerType === 'gzip-ndjson') {
        let ordinal = 0;
        for await (const line of strictLfLines(
          input.path,
          input.containerType === 'gzip-ndjson',
        )) {
          if (!line.trim()) continue;
          ordinal += 1;
          let value: unknown;
          try {
            value = JSON.parse(line) as unknown;
          } catch {
            throw new Error(`phase5c-input-json-parse-failed:${input.contractId}:${String(ordinal)}`);
          }
          collectSchemaFieldPaths(value, '', schemaPaths);
        }
        rowCount = ordinal;
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('phase5c-input-json-parse-failed:')) {
        throw error;
      }
      reasons.push('schema-inventory-failed');
    }
  }
  const observed = [...schemaPaths].sort(compareText);
  const present = input.requiredFieldPaths.filter((path) => schemaPaths.has(path)).sort(compareText);
  const absent = input.requiredFieldPaths.filter((path) => !schemaPaths.has(path)).sort(compareText);
  if (absent.length > 0) reasons.push('required-schema-field-missing');
  return {
    contractId: input.contractId,
    path: relative(repositoryRoot, input.path).split(sep).join('/'),
    exists: true,
    regularFile: metadata.isFile(),
    symbolicLink: metadata.isSymbolicLink(),
    byteSize: Number(metadata.size),
    sha256: metadata.isFile() && !metadata.isSymbolicLink()
      ? await phase5CSha256File(input.path)
      : null,
    compressionContainerType: input.containerType,
    rowCount,
    sourceScope: input.sourceScope,
    schemaFieldPathsObserved: observed,
    requiredFieldPathsPresent: present,
    requiredFieldPathsAbsent: absent,
    privateContentClassification: input.privateContentClassification,
    sourceArchivePath: false,
    attachmentBinaryPath: false,
    suitabilityReasonCodes: sortedUnique(reasons),
  };
}

export async function inventoryPhase5CInputs(
  definitions: Phase5CInputDefinition[],
  repositoryRoot = resolve('.'),
): Promise<Phase5CInputInventoryRow[]> {
  const rows: Phase5CInputInventoryRow[] = [];
  for (const input of definitions) rows.push(await inventoryPhase5CInput(input, repositoryRoot));
  return rows;
}

async function currentNonprivateCounts(paths: Phase5CPaths): Promise<Phase5CNonprivateCounts> {
  const [mailbox, candidates, aliasSignals] = await Promise.all([
    readJson<Record<string, unknown>>(paths.phase5BMailboxSummary),
    readJson<Record<string, unknown>>(paths.phase5BCandidates),
    readJson<Record<string, unknown>>(paths.phase5BAliasSignals),
  ]);
  const distribution = mailbox.sourcePresenceDistribution as Record<string, unknown>;
  return {
    mailboxEntities: Number(mailbox.mailboxEntityCount),
    gmailOnlyMailboxEntities: Number(distribution['gmail-only']),
    outlookOnlyMailboxEntities: Number(distribution['outlook-only']),
    sharedMailboxEntities: Number(distribution.shared),
    authoritativeSelfEntities: Number(mailbox.authoritativeSelfEntityCount),
    authoritativeManualMapMailboxEntities: Number(mailbox.authoritativeManualMapEntityCount),
    outlookDirectedRows: await countNdjsonRows(
      join(paths.workingRoot, 'message-correspondents-directed.ndjson'),
      false,
    ),
    gmailDirectedRows: await countNdjsonRows(
      join(paths.workingRoot, 'gmail-message-directed.ndjson'),
      false,
    ),
    candidateRows: Number(candidates.candidateCount),
    candidateEvidenceRows: await countNdjsonRows(paths.phase5BCandidateEvidence, true),
    aliasSignalGroups: Number(aliasSignals.signalGroupCount),
  };
}

export type Phase5CEntryGateResult = {
  version: 1;
  authorization: 'YES';
  passed: boolean;
  reasonCodes: string[];
  exactFieldNamesRequired: string[];
  exactFieldNamesPresent: string[];
  obsoleteFieldNamesPresent: string[];
  gateFieldValueMatches: Record<string, boolean>;
  hashBindings: Array<{
    path: string;
    expectedSha256: string;
    actualSha256: string | null;
    matches: boolean;
  }>;
  currentNonprivateCounts: Phase5CNonprivateCounts;
  expectedNonprivateCounts: Phase5CNonprivateCounts;
  countBindingMatches: boolean;
  phase5BRunStateSha256: string;
  phase5BDecisionMetadataSha256: string;
  phase5BDecisionTemplateSha256: string;
  phase5BDecisionBindingPreserved: boolean;
  sourceArchiveRead: false;
  attachmentBinaryRead: false;
  privateValuesPrinted: false;
  humanQuestionAnalysisStarted: false;
};

export async function validatePhase5CEntryGate(options: {
  paths?: Phase5CPaths;
  expectedHashes?: Record<string, string>;
  expectedCounts?: Phase5CNonprivateCounts;
  decisionBindingResult?: { passed: boolean; reasonCodes: string[]; pendingCount: number };
} = {}): Promise<Phase5CEntryGateResult> {
  const paths = options.paths ?? defaultPhase5CPaths();
  const expectedHashes = options.expectedHashes ?? PHASE5C_EXPECTED_PHASE5B_HASHES;
  const expectedCounts = options.expectedCounts ?? PHASE5C_EXPECTED_COUNTS;
  const reasons: string[] = [];
  const gate = await readJson<Record<string, unknown>>(paths.phase5BMailboxCompletion);
  const exactFields = Object.keys(PHASE5C_EXPECTED_GATE_VALUES);
  const present = exactFields.filter((field) => Object.hasOwn(gate, field));
  const obsoletePresent = OBSOLETE_GATE_FIELDS.filter((field) => Object.hasOwn(gate, field));
  const fieldMatches = Object.fromEntries(exactFields.map((field) => [
    field,
    Object.hasOwn(gate, field) && sameJson(gate[field], PHASE5C_EXPECTED_GATE_VALUES[field]),
  ]));
  for (const field of exactFields) {
    if (!Object.hasOwn(gate, field)) reasons.push(`phase5c-entry-gate-field-missing:${field}`);
    else if (!fieldMatches[field]) reasons.push(`phase5c-entry-gate-value-mismatch:${field}`);
  }
  for (const field of obsoletePresent) reasons.push(`phase5c-entry-obsolete-gate-field:${field}`);
  const hashBindings: Phase5CEntryGateResult['hashBindings'] = [];
  for (const [relativePath, expectedSha256] of Object.entries(expectedHashes)) {
    const path = join(paths.workingRoot, relativePath);
    let actualSha256: string | null = null;
    try {
      actualSha256 = await phase5CSha256File(path);
    } catch {
      reasons.push(`phase5c-entry-required-artifact-missing:${relativePath}`);
    }
    const matches = actualSha256 === expectedSha256;
    if (actualSha256 !== null && !matches) {
      reasons.push(`phase5c-entry-hash-mismatch:${relativePath}`);
    }
    hashBindings.push({ path: `working/${relativePath}`, expectedSha256, actualSha256, matches });
  }
  const counts = await currentNonprivateCounts(paths);
  const countBindingMatches = sameJson(counts, expectedCounts);
  if (!countBindingMatches) reasons.push('phase5c-entry-nonprivate-count-mismatch');
  const decisionBinding = options.decisionBindingResult
    ?? await validatePersonResolutionDecisionBindings({
      paths: {
        decisions: paths.phase5BDecisionTemplate,
        candidates: paths.phase5BCandidates,
      },
    });
  if (!decisionBinding.passed) {
    reasons.push(...decisionBinding.reasonCodes.map((code) => `phase5c-entry-${code}`));
  }
  const result: Phase5CEntryGateResult = {
    version: 1,
    authorization: 'YES',
    passed: reasons.length === 0,
    reasonCodes: sortedUnique(reasons),
    exactFieldNamesRequired: exactFields,
    exactFieldNamesPresent: present,
    obsoleteFieldNamesPresent: obsoletePresent,
    gateFieldValueMatches: fieldMatches,
    hashBindings,
    currentNonprivateCounts: counts,
    expectedNonprivateCounts: expectedCounts,
    countBindingMatches,
    phase5BRunStateSha256: await phase5CSha256File(paths.phase5BRunState),
    phase5BDecisionMetadataSha256: await phase5CSha256File(paths.phase5BDecisionMetadata),
    phase5BDecisionTemplateSha256: await phase5CSha256File(paths.phase5BDecisionTemplate),
    phase5BDecisionBindingPreserved: decisionBinding.passed,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    privateValuesPrinted: false,
    humanQuestionAnalysisStarted: false,
  };
  return result;
}

function inventoryAvailable(row: Phase5CInputInventoryRow | undefined): boolean {
  return row !== undefined
    && row.exists
    && row.regularFile
    && !row.symbolicLink
    && !row.suitabilityReasonCodes.some((code) =>
      code === 'required-input-missing'
      || code === 'required-schema-field-missing'
      || code === 'schema-inventory-failed');
}

export function buildQuestionFeasibility(
  inventory: Phase5CInputInventoryRow[],
  counts: Phase5CNonprivateCounts,
): Phase5CQuestionFeasibility[] {
  const byId = new Map(inventory.map((row) => [row.contractId, row]));
  const available = (id: string): boolean => inventoryAvailable(byId.get(id));
  const explicitMap = available('explicit-private-person-map')
    && counts.authoritativeManualMapMailboxEntities > 0;
  const exactMailbox = available('mailbox-entities') && available('mailbox-summary');
  const folderLabels = available('outlook-directed-messages')
    && available('gmail-directed-messages')
    && available('mailbox-entities');
  const fragmentation = available('phase5b-alias-signals');
  const risk = available('mailbox-entities');
  const segmentation = available('outlook-message-content')
    && available('gmail-message-content')
    && available('segmentation-validation');
  const thread = available('thread-header-evidence')
    && available('thread-header-summary')
    && available('thread-evidence-before-after');
  const make = (
    questionId: number,
    title: string,
    status: Phase5CQuestionFeasibility['status'],
    requiredContractIds: string[],
    capabilities: Partial<Pick<Phase5CQuestionFeasibility,
      'deterministicCalculationAvailable'
      | 'boundedAuthoredTextAvailable'
      | 'reliableThreadEvidenceAvailable'
      | 'folderOrLabelEvidenceAvailable'
    >>,
    reasonCodes: string[],
    technicalNote: string,
  ): Phase5CQuestionFeasibility => {
    const required = sortedUnique(requiredContractIds);
    const availableIds = required.filter(available);
    const missingIds = required.filter((id) => !available(id));
    return {
      questionId,
      title,
      status: missingIds.length > 0 && status === 'ready' ? 'blocked' : status,
      requiredContractIds: required,
      availableContractIds: availableIds,
      missingContractIds: missingIds,
      deterministicCalculationAvailable: capabilities.deterministicCalculationAvailable ?? false,
      boundedAuthoredTextAvailable: capabilities.boundedAuthoredTextAvailable ?? false,
      reliableThreadEvidenceAvailable: capabilities.reliableThreadEvidenceAvailable ?? false,
      folderOrLabelEvidenceAvailable: capabilities.folderOrLabelEvidenceAvailable ?? folderLabels,
      exactMailboxSourceAlignmentAvailable: exactMailbox,
      explicitMapAvailable: explicitMap,
      serviceOrOrganizationRiskEvidenceAvailable: risk,
      fragmentationWarningAvailable: fragmentation,
      reasonCodes: sortedUnique([
        ...reasonCodes,
        ...(missingIds.length > 0 ? ['required-contract-input-missing-or-unsuitable'] : []),
      ]),
      technicalNote,
    };
  };
  return [
    make(1, 'Sustained reciprocal mailbox correspondents', 'ready', [
      'mailbox-entities', 'outlook-directed-messages', 'gmail-directed-messages',
    ], { deterministicCalculationAvailable: true }, [], 'Source-scoped counts and active months support the specified eligibility and ordering without merging mailboxes.'),
    make(2, 'Fades, cliffs, gaps, and revivals', 'ready', [
      'mailbox-entities', 'outlook-directed-messages', 'gmail-directed-messages',
      'outlook-message-index', 'gmail-message-index',
    ], { deterministicCalculationAvailable: true }, [], 'Preserved calendar parts and source coverage support deterministic mailbox-activity patterns with archive-boundary cautions.'),
    make(3, 'Exact Friends-folder observations', 'ready', [
      'mailbox-entities', 'outlook-directed-messages',
    ], { deterministicCalculationAvailable: true, folderOrLabelEvidenceAvailable: folderLabels }, [], 'Terminal-folder exact matching is supportable at mailbox level; it makes no friendship or person claim.'),
    make(4, 'Recurring exact folder and label contexts', 'partial', [
      'mailbox-entities', 'outlook-directed-messages', 'gmail-directed-messages',
      'explicit-private-person-map',
    ], { deterministicCalculationAvailable: true, folderOrLabelEvidenceAvailable: folderLabels }, [
      'explicit-person-map-unavailable',
      'mailbox-contexts-cannot-be-labeled-life-chapters',
    ], 'Recurring exact contexts are available for mailboxes, but no current explicit person map exists and life-chapter interpretation remains prohibited.'),
    make(5, 'Gmail transition from 2016 through 2019', 'partial', [
      'gmail-directed-messages', 'gmail-message-index', 'mailbox-entities',
      'explicit-private-person-map',
    ], { deterministicCalculationAvailable: true, folderOrLabelEvidenceAvailable: folderLabels }, [
      'explicit-person-map-unavailable',
      'human-risk-submetrics-have-incomplete-generic-contact-provenance',
    ], 'Year and exact-label metrics are available; person participation and some human-risk-filtered submetrics remain unavailable.'),
    make(6, 'Bounded authored-text behavioral evidence', segmentation ? 'partial' : 'blocked', [
      'outlook-message-content', 'gmail-message-content', 'segmentation-validation',
      'identity-evidence', 'mailbox-entities',
    ], { boundedAuthoredTextAvailable: segmentation }, [
      'legal-block-and-service-prose-exclusion-not-fail-closed',
      'bounded-text-caps-recorded-analysis-not-started',
    ], 'Authored spans and provenance exist, but legal-block and service-prose exclusion is not independently fail-closed.'),
    make(7, 'Initiation and follow-up asymmetry', segmentation && thread ? 'partial' : 'blocked', [
      'outlook-message-index', 'gmail-message-index', 'outlook-message-content',
      'gmail-message-content', 'segmentation-validation', 'thread-header-evidence',
      'thread-header-summary', 'thread-evidence-before-after',
    ], {
      deterministicCalculationAvailable: false,
      boundedAuthoredTextAvailable: segmentation,
      reliableThreadEvidenceAvailable: thread,
    }, [
      'thread-evidence-is-noncanonical',
      'unanswered-sequence-rule-not-yet-proven',
      'legal-block-and-service-prose-exclusion-not-fail-closed',
    ], 'Exact and secondary thread evidence exists with limitations, but no canonical conversation graph or proven unanswered-sequence calculation exists.'),
    make(8, 'Historical reconnection candidates', 'partial', [
      'correspondence-archaeology', 'mailbox-entities', 'phase5b-alias-signals',
    ], { deterministicCalculationAvailable: true }, [
      'explicit-no-contact-boundary-evidence-unavailable',
      'manual-caution-required',
      'risk-taxonomy-not-complete-for-all-required-classes',
    ], 'Mailbox inactivity candidates are technically available, but explicit no-contact boundaries and the complete required risk taxonomy are unavailable.'),
    make(9, 'Archive-internal surprises', 'partial', [
      'correspondence-archaeology', 'correspondent-atlas-preview',
      'phase5b-alias-signals',
    ], { deterministicCalculationAvailable: false }, [
      'phase5c-surprise-selection-rule-not-specified',
      'bounded-evidence-cards-not-created',
    ], 'Existing deterministic observations can seed a later rule, but Phase 5C.0 does not define or execute a real-row surprise ranking.'),
    make(10, 'Questions the archive cannot answer', 'ready', [
      'phase5b-mailbox-first-completion', 'phase5b-reconciliation',
      'phase5b-alias-signals',
    ], { deterministicCalculationAvailable: true }, [], 'The contract and feasibility matrix can report technical limitations without inspecting or ranking private correspondents.'),
  ];
}

export const phase5CMetricSpecification = (
  authoritativeManualMapMailboxEntityCount = 0,
): Phase5CMetricSpecification => ({
  version: 1,
  identityUnits: {
    exactMailbox:
      'One exact normalized address represented by one stable opaque mailbox ID across sources; not a natural-person claim.',
    explicitMappedPerson:
      'One existing explicit private human mapping present before Phase 5C; this phase creates or modifies no map.',
    unresolvedFragmentationSignal:
      'A non-decision alias signal or unresolved indication that may add a limitation flag but cannot merge rows or totals.',
    authoritativeManualMapMailboxEntityCount,
  },
  commonTimeDefinitions: {
    calendarMonthKey: 'YYYY-MM from preserved source date parts.',
    activeMonth: 'A calendar month with at least one qualifying message observation.',
    inclusiveObservedSpanMonths:
      'Month distance from first through last observed month, inclusive.',
    activeMonthDensity: 'activeMonthCount / inclusiveObservedSpanMonths.',
    emptyWholeMonthGap:
      'Complete calendar months strictly between two active months.',
  },
  question1: {
    minimumQualifyingMessages: 10,
    minimumActiveMonths: 4,
    minimumSent: 2,
    minimumReceived: 2,
    reciprocityFormula: '2 * min(sentCount, receivedCount) / (sentCount + receivedCount)',
    ordering: [
      'activeMonthCount descending',
      'qualifyingMessageCount descending',
      'reciprocity descending',
      'stableOpaqueIdentityId ascending',
    ],
    supportCountsDisplayedBesideReciprocity: true,
    opaqueCompositeScoreCreated: false,
  },
  question2: {
    longGapMinimumEmptyWholeMonths: 12,
    revivalMinimumEmptyWholeMonths: 6,
    windowMonths: 6,
    cliffMinimumPreWindowMessages: 8,
    cliffMaximumPostToPreRatio: 0.25,
    cliffMinimumFurtherObservableMonths: 6,
    fadeWindowCount: 3,
    fadeMinimumFirstWindowMessages: 8,
    fadeMaximumThirdToFirstRatio: 0.5,
    fadeRequiresStrictlyDecreasingWindows: true,
    fadeDisallowedWhenCliffBoundaryPresent: true,
    archiveBoundaryCautionRequired: true,
    archiveBoundaryAloneMayCreateCliffOrRevival: false,
    activityPatternLabelsAssertCauseOrRelationshipMeaning: false,
  },
  question3: {
    terminalFolderExactMatch: 'friends',
    normalization: ['Unicode NFC', 'trim', 'case fold', 'terminal component only'],
    substringMatchingAllowed: false,
    fuzzyMatchingAllowed: false,
    displayNameMatchingAllowed: false,
    semanticMatchingAllowed: false,
  },
  question4: {
    minimumDistinctExactContexts: 2,
    fixedOntologyInvented: false,
    rawContextValuesRemainInIgnoredPrivateOutputs: true,
    configuredArchaeologyCategoriesAreSecondaryEvidenceOnly: true,
    sourceFolderOrLabelProvenanceRequired: true,
  },
  question5: {
    calendarYears: [2016, 2017, 2018, 2019],
    sourceRowsRemainSeparate: true,
    humanLookingClassifierInvented: false,
    separatelyReportedDimensions: [
      'all Gmail rows',
      'unread-labeled rows',
      'promotional/category-like rows with exact label evidence',
      'incoming human-risk-filtered rows',
      'outgoing human-risk-filtered rows',
      'personal and house exact-label evidence',
      'important and receipt exact-label evidence',
      'exact-mailbox participation',
      'explicit-mapped-person participation',
      'unresolved fragmentation warnings',
    ],
    humanRiskFilteredSubmetricsRequireExistingDeterministicModelWithProvenance: true,
    unavailableSubmetricsRemainExplicitlyUnavailable: true,
  },
  laterBoundedTextCaps: {
    maximumStoredExcerptCharacters: 800,
    maximumRenderedExcerptCharacters: 400,
    maximumEvidenceCardsPerResultRow: 3,
    maximumResultRowsPerQuestionSection: 30,
    maximumEvidenceCardsAcrossFinalPacket: 400,
    maximumCompressedPrivatePacketBytes: 25 * 1024 * 1024,
    completeMessageBodyAllowed: false,
    completeCorrespondenceHistoryAllowed: false,
    activeHtmlAllowed: false,
  },
  sourceBoundariesRemainSeparate: true,
  combinedRowsAllowedOnlyForExactMailboxOrExistingExplicitMap: true,
  realResultsCalculated: false,
});

function parseMonth(value: string): number {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/u.exec(value);
  if (!match?.[1] || !match[2]) throw new Error('phase5c-invalid-calendar-month');
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}
export function inclusiveObservedSpanMonths(firstMonth: string, lastMonth: string): number {
  const first = parseMonth(firstMonth);
  const last = parseMonth(lastMonth);
  if (last < first) throw new Error('phase5c-reversed-calendar-month-span');
  return last - first + 1;
}
export function activeMonthDensity(
  activeMonthCount: number,
  inclusiveSpanMonths: number,
): number {
  if (activeMonthCount < 0 || inclusiveSpanMonths <= 0 || activeMonthCount > inclusiveSpanMonths) {
    throw new Error('phase5c-invalid-active-month-density-input');
  }
  return activeMonthCount / inclusiveSpanMonths;
}
export function emptyWholeMonthGap(leftMonth: string, rightMonth: string): number {
  const left = parseMonth(leftMonth);
  const right = parseMonth(rightMonth);
  if (right <= left) throw new Error('phase5c-month-gap-not-forward');
  return Math.max(0, right - left - 1);
}
export function volumeAwareReciprocity(sentCount: number, receivedCount: number): number {
  if (sentCount < 0 || receivedCount < 0) throw new Error('phase5c-negative-direction-count');
  const total = sentCount + receivedCount;
  return total === 0 ? 0 : (2 * Math.min(sentCount, receivedCount)) / total;
}
export function question1Eligible(values: {
  qualifyingMessageCount: number;
  activeMonthCount: number;
  sentCount: number;
  receivedCount: number;
}): boolean {
  return values.qualifyingMessageCount >= 10
    && values.activeMonthCount >= 4
    && values.sentCount >= 2
    && values.receivedCount >= 2;
}
export function gapPattern(emptyMonths: number): {
  longGap: boolean;
  revival: boolean;
} {
  if (emptyMonths < 0) throw new Error('phase5c-negative-empty-month-gap');
  return { longGap: emptyMonths >= 12, revival: emptyMonths >= 6 };
}
export function abruptCliffCandidate(values: {
  preWindowCount: number;
  postWindowCount: number;
  furtherObservableMonths: number;
  archiveBoundaryCaution: boolean;
}): boolean {
  return !values.archiveBoundaryCaution
    && values.preWindowCount >= 8
    && values.postWindowCount <= values.preWindowCount * 0.25
    && values.furtherObservableMonths >= 6;
}
export function gradualFadeCandidate(values: {
  sixMonthWindowCounts: [number, number, number];
  abruptBoundaryPresent: boolean;
  archiveBoundaryCaution: boolean;
}): boolean {
  const [first, second, third] = values.sixMonthWindowCounts;
  return !values.abruptBoundaryPresent
    && !values.archiveBoundaryCaution
    && first >= 8
    && first > second
    && second > third
    && third <= first * 0.5;
}
export function exactTerminalFriendsFolder(value: string): boolean {
  const terminal = value.normalize('NFC').trim().split(/[\\/]/u).at(-1)?.trim() ?? '';
  return terminal.toLocaleLowerCase('en-US') === 'friends';
}
export function recurringExactContext(values: string[]): boolean {
  return new Set(values).size >= 2;
}
export const phase5CGmailYears = [2016, 2017, 2018, 2019] as const;

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export function generatePhase5CInputContractReport(options: {
  entry: Phase5CEntryGateResult;
  inventory: Phase5CInputInventoryRow[];
  questions: Phase5CQuestionFeasibility[];
  phase5BRunStateUnchanged: boolean;
  phase5BDecisionBindingPreserved: boolean;
}): string {
  const inventoryRows = options.inventory.map((row) => `<tr>
<td><code>${escapeHtml(row.contractId)}</code></td>
<td>${escapeHtml(row.sourceScope)}</td>
<td>${String(row.exists && row.regularFile && !row.symbolicLink)}</td>
<td>${row.rowCount === null ? 'not applicable' : String(row.rowCount)}</td>
<td>${String(row.schemaFieldPathsObserved.length)}</td>
<td>${escapeHtml(row.suitabilityReasonCodes.join(', ') || 'none')}</td>
</tr>`).join('');
  const questionRows = options.questions.map((row) => `<tr>
<td>${String(row.questionId)}</td>
<td>${escapeHtml(row.title)}</td>
<td>${escapeHtml(row.status)}</td>
<td>${escapeHtml(row.reasonCodes.join(', ') || 'none')}</td>
<td>${escapeHtml(row.technicalNote)}</td>
</tr>`).join('');
  const gateRows = options.entry.exactFieldNamesRequired.map((field) => `<tr>
<td><code>${escapeHtml(field)}</code></td>
<td>${String(options.entry.gateFieldValueMatches[field] === true)}</td>
</tr>`).join('');
  return `<!doctype html>
<html lang="en" data-private-values-included="false">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'">
<title>Phase 5C.0 input contract</title>
<style>body{font:15px/1.45 system-ui,sans-serif;max-width:1180px;margin:auto;padding:2rem;background:#f6f4ef;color:#20262d}table{border-collapse:collapse;width:100%;background:#fff;margin:1rem 0 2rem}th,td{border:1px solid #d8d3c9;padding:.5rem;text-align:left;vertical-align:top}th{background:#ece8df}.ready{color:#176b3a}.partial{color:#8a5a00}.blocked{color:#9b2c2c}code{overflow-wrap:anywhere}</style>
</head>
<body>
<h1>Phase 5C.0 input contract and metric specification</h1>
<p>This report contains schema, counts, hashes, readiness statuses, and technical limitations only. It contains no private row values and no human-question results.</p>
<h2>Entry gate</h2>
<p>Passed: ${String(options.entry.passed)}. Hash bindings passed: ${String(options.entry.hashBindings.every((row) => row.matches))}.</p>
<table><thead><tr><th>Exact required field</th><th>Exact value matched</th></tr></thead><tbody>${gateRows}</tbody></table>
<h2>Input inventory</h2>
<table><thead><tr><th>Contract ID</th><th>Scope</th><th>Suitable file</th><th>Rows</th><th>Schema paths</th><th>Reasons</th></tr></thead><tbody>${inventoryRows}</tbody></table>
<h2>Question feasibility</h2>
<table><thead><tr><th>ID</th><th>Section</th><th>Status</th><th>Reason codes</th><th>Technical note</th></tr></thead><tbody>${questionRows}</tbody></table>
<h2>Binding and stop boundary</h2>
<p>Phase 5B run-state unchanged: ${String(options.phase5BRunStateUnchanged)}. Phase 5B decision binding preserved: ${String(options.phase5BDecisionBindingPreserved)}.</p>
<p>No Phase 5C human-question analysis has started. No result rows, excerpts, evidence cards, final report, checklist, or private packet were created.</p>
</body>
</html>
`;
}

export async function buildPhase5CInputContract(options: {
  paths?: Phase5CPaths;
  now?: Date;
} = {}): Promise<Record<string, unknown>> {
  const paths = options.paths ?? defaultPhase5CPaths();
  const entry = await readJson<Phase5CEntryGateResult>(paths.entryGate);
  if (!entry.passed) throw new Error('phase5c-input-contract-entry-gate-not-passed');
  const definitions = await buildPhase5CInputDefinitions(paths);
  const inventory = await inventoryPhase5CInputs(definitions, paths.repositoryRoot);
  const requiredUnsuitable = inventory.filter((row) =>
    definitions.find((definitionRow) => definitionRow.contractId === row.contractId)?.required === true
    && !inventoryAvailable(row));
  const questions = buildQuestionFeasibility(inventory, entry.currentNonprivateCounts);
  const metricSpec = phase5CMetricSpecification(
    entry.currentNonprivateCounts.authoritativeManualMapMailboxEntities,
  );
  const phase5BRunStateAtCompletion = await phase5CSha256File(paths.phase5BRunState);
  const phase5BDecisionMetadataAtCompletion = await phase5CSha256File(
    paths.phase5BDecisionMetadata,
  );
  const decisionBinding = await validatePersonResolutionDecisionBindings({
    paths: {
      decisions: paths.phase5BDecisionTemplate,
      candidates: paths.phase5BCandidates,
    },
  });
  const phase5BRunStateUnchanged =
    phase5BRunStateAtCompletion === entry.phase5BRunStateSha256;
  const phase5BDecisionMetadataUnchanged =
    phase5BDecisionMetadataAtCompletion === entry.phase5BDecisionMetadataSha256;
  const contract = {
    version: 1,
    generatedAt: (options.now ?? new Date()).toISOString(),
    purpose: 'input-contract-and-metric-specification-only',
    inputInventory: inventory,
    inputArtifactCount: inventory.length,
    aggregateRowsBySource: Object.fromEntries([
      'outlook',
      'gmail',
      'cross-source-exact-mailbox',
      'phase5a',
      'phase5b',
      'private-configuration',
      'documentation',
    ].map((source) => [
      source,
      inventory.filter((row) => row.sourceScope === source)
        .reduce((sum, row) => sum + (row.rowCount ?? 0), 0),
    ])),
    identityUnitContract: metricSpec.identityUnits,
    questionFeasibility: questions,
    sourceBoundariesRemainSeparate: true,
    phase5BRunStatePathUsedAsPhase5CState: false,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    privateValuesPersisted: false,
    privateValuesPrinted: false,
    humanQuestionAnalysisStarted: false,
  };
  await writePhase5CPrivateJson(paths.inputContract, contract);
  await writePhase5CPrivateJson(paths.metricSpec, metricSpec);
  await writePhase5CPrivateText(paths.report, generatePhase5CInputContractReport({
    entry,
    inventory,
    questions,
    phase5BRunStateUnchanged,
    phase5BDecisionBindingPreserved: decisionBinding.passed
      && phase5BDecisionMetadataUnchanged,
  }));
  const phase5COutputHashes = {
    entryGate: await phase5CSha256File(paths.entryGate),
    inputContract: await phase5CSha256File(paths.inputContract),
    metricSpecification: await phase5CSha256File(paths.metricSpec),
    inputContractReport: await phase5CSha256File(paths.report),
  };
  const ready = questions.filter((row) => row.status === 'ready').map((row) => row.questionId);
  const partial = questions.filter((row) => row.status === 'partial').map((row) => row.questionId);
  const blocked = questions.filter((row) => row.status === 'blocked').map((row) => row.questionId);
  const completionReasons = [
    ...(requiredUnsuitable.length > 0 ? ['required-contract-input-unsuitable'] : []),
    ...(!phase5BRunStateUnchanged ? ['phase5b-run-state-changed'] : []),
    ...(!phase5BDecisionMetadataUnchanged ? ['phase5b-decision-metadata-changed'] : []),
    ...(!decisionBinding.passed ? ['phase5b-decision-binding-not-preserved'] : []),
  ];
  const completion = {
    version: 1,
    completedAt: (options.now ?? new Date()).toISOString(),
    inputContractReady: completionReasons.length === 0,
    allTenQuestionsReady: ready.length === 10,
    readyQuestionIds: ready,
    partialQuestionIds: partial,
    blockedQuestionIds: blocked,
    phase5BRunStateUnchanged,
    phase5BDecisionBindingPreserved: decisionBinding.passed
      && phase5BDecisionMetadataUnchanged,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    privateValuesPrinted: false,
    humanQuestionAnalysisStarted: false,
    currentNonprivateCounts: entry.currentNonprivateCounts,
    exactContractInputHashes: Object.fromEntries(inventory
      .filter((row) => row.sha256 !== null)
      .map((row) => [row.contractId, row.sha256])),
    exactPhase5C0OutputHashes: phase5COutputHashes,
    outputHashBindingBoundary:
      'The completion artifact hash is recorded by the separate Phase 5C run-state after this file is written; the run-state itself is the binding carrier and cannot self-hash.',
    phase5COutputHashesRecordedInSeparateRunState: true,
    reasonCodes: sortedUnique(completionReasons),
  };
  await writePhase5CPrivateJson(paths.completed, completion);
  if (completionReasons.length > 0) {
    throw new Error(`phase5c-input-contract-completion-failed:${completionReasons.join(',')}`);
  }
  return completion;
}

async function readPhase5CRunState(path: string): Promise<Phase5CRunState> {
  if (!await exists(path)) {
    return {
      version: 1,
      stateScope: 'phase5c-only',
      phase5BRunStatePathIncluded: false,
      stages: {},
    };
  }
  const parsed = await readJson<unknown>(path);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('phase5c-run-state-invalid');
  }
  const record = parsed as Record<string, unknown>;
  const stages = record.stages;
  if (
    record.version !== 1
    || record.stateScope !== 'phase5c-only'
    || record.phase5BRunStatePathIncluded !== false
    || typeof stages !== 'object'
    || stages === null
    || Object.keys(stages).some((stageId) => !PHASE5C_STAGE_IDS.has(stageId))
  ) throw new Error('phase5c-run-state-invalid');
  return parsed as Phase5CRunState;
}

async function writePhase5CRunState(path: string, state: Phase5CRunState): Promise<void> {
  await writePhase5CPrivateJson(path, state);
}

async function fingerprint(path: string, required: boolean): Promise<string> {
  if (!await exists(path)) {
    if (required) throw new Error(`phase5c-required-stage-input-missing:${basename(path)}`);
    return 'missing';
  }
  const metadata = await stat(path);
  return createHash('sha256')
    .update(`${String(metadata.size)}:${await phase5CSha256File(path)}`)
    .digest('hex');
}

const sameStringRecord = (
  left: Record<string, string>,
  right: Record<string, string>,
): boolean => sameJson(
  Object.entries(left).sort(([leftKey], [rightKey]) => compareText(leftKey, rightKey)),
  Object.entries(right).sort(([leftKey], [rightKey]) => compareText(leftKey, rightKey)),
);

export async function runPhase5CStage(options: {
  statePath: string;
  stageId: Phase5CStageRecord['stageId'];
  implementationVersion: string;
  implementationPaths: string[];
  inputs: Array<{ id: string; path: string; required?: boolean }>;
  outputPaths: string[];
  execute: () => Promise<{
    aggregateRecordCounts: Record<string, number>;
    reasonCodes?: string[];
  }>;
  now?: () => Date;
}): Promise<{ reused: boolean; stage: Phase5CStageRecord }> {
  if (!PHASE5C_STAGE_IDS.has(options.stageId)) throw new Error('phase5c-stage-id-not-allowed');
  const state = await readPhase5CRunState(options.statePath);
  const inputFingerprints: Record<string, string> = {};
  for (const input of options.inputs) {
    inputFingerprints[input.id] = await fingerprint(input.path, input.required ?? true);
  }
  const implementationFingerprint = createHash('sha256')
    .update((await Promise.all(options.implementationPaths.map((path) =>
      phase5CSha256File(path)))).join(':'))
    .digest('hex');
  const previous = state.stages[options.stageId];
  if (previous?.status === 'complete') {
    let outputsValid = sameJson(previous.outputPaths, options.outputPaths);
    if (outputsValid) {
      for (const path of options.outputPaths) {
        try {
          if (await phase5CSha256File(path) !== previous.outputDigests[path]) outputsValid = false;
        } catch {
          outputsValid = false;
        }
      }
    }
    const matching = previous.implementationVersion === options.implementationVersion
      && previous.implementationFingerprint === implementationFingerprint
      && sameStringRecord(previous.inputFingerprints, inputFingerprints)
      && outputsValid;
    if (matching) return { reused: true, stage: previous };
    throw new Error('phase5c-stage-stale-input-refused');
  }
  const now = options.now ?? (() => new Date());
  const running: Phase5CStageRecord = {
    stageId: options.stageId,
    implementationVersion: options.implementationVersion,
    implementationFingerprint,
    inputFingerprints,
    outputPaths: options.outputPaths,
    outputSizes: {},
    outputDigests: {},
    startedAt: now().toISOString(),
    aggregateRecordCounts: {},
    status: 'running',
    reasonCodes: [],
  };
  state.stages[options.stageId] = running;
  await writePhase5CRunState(options.statePath, state);
  try {
    const executed = await options.execute();
    const outputSizes: Record<string, number> = {};
    const outputDigests: Record<string, string> = {};
    for (const path of options.outputPaths) {
      const metadata = await stat(path);
      outputSizes[path] = metadata.size;
      outputDigests[path] = await phase5CSha256File(path);
    }
    const complete: Phase5CStageRecord = {
      ...running,
      completedAt: now().toISOString(),
      outputSizes,
      outputDigests,
      aggregateRecordCounts: executed.aggregateRecordCounts,
      status: 'complete',
      reasonCodes: sortedUnique(executed.reasonCodes ?? []),
    };
    state.stages[options.stageId] = complete;
    await writePhase5CRunState(options.statePath, state);
    return { reused: false, stage: complete };
  } catch (error) {
    state.stages[options.stageId] = {
      ...running,
      completedAt: now().toISOString(),
      status: 'failed',
      reasonCodes: ['stage-failed'],
    };
    await writePhase5CRunState(options.statePath, state);
    throw error;
  }
}

export async function phase5CStageInputs(
  paths: Phase5CPaths,
): Promise<Array<{ id: string; path: string; required: boolean }>> {
  const definitions = await buildPhase5CInputDefinitions(paths);
  return definitions.map((row) => ({
    id: row.contractId,
    path: row.path,
    required: row.required,
  }));
}
