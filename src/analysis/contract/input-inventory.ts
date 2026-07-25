import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { TextDecoder } from 'node:util';
import { createGunzip } from 'node:zlib';
import type { AnalysisBaselineCounts, AnalysisInputDefinition, InputInventoryEntry } from './model.js';
import { HISTORICAL_READINESS_WIRE_FIELDS } from './baseline.js';

const SOURCE_ARCHIVE_EXTENSIONS = new Set([
  '.olm', '.mbox', '.pst', '.ost', '.zip', '.ics', '.vcf', '.vcard', '.bin',
]);

export type MailboxAnalysisPaths = {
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

export const defaultMailboxAnalysisPaths = (repositoryRoot = resolve('.')): MailboxAnalysisPaths => {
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

export const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;
export const sortedUnique = (values: string[]): string[] => [...new Set(values)].sort(compareText);
export const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);
export async function analysisPathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
export async function analysisSha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
export async function readAnalysisJson<T>(path: string): Promise<T> {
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
export async function writePrivateAnalysisJson(path: string, value: unknown): Promise<void> {
  await privateDirectory(resolve(path, '..'));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}
export async function writePrivateAnalysisText(path: string, value: string): Promise<void> {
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

export function assertAnalysisInputPathAllowed(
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
  paths: MailboxAnalysisPaths,
  contractId: string,
  relativePath: string,
  containerType: AnalysisInputDefinition['containerType'],
  sourceScope: AnalysisInputDefinition['sourceScope'],
  requiredFieldPaths: string[],
  options: { required?: boolean; jsonRowCountFieldPath?: string } = {},
): AnalysisInputDefinition => ({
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

export async function buildAnalysisInputDefinitions(
  paths: MailboxAnalysisPaths = defaultMailboxAnalysisPaths(),
): Promise<AnalysisInputDefinition[]> {
  const rows: AnalysisInputDefinition[] = [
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
    definition(paths, 'phase5b-mailbox-first-completion', 'working/deep-context/person-resolution/phase5b-mailbox-first.completed.json', 'json', 'phase5b', Object.keys(HISTORICAL_READINESS_WIRE_FIELDS)),
    definition(paths, 'phase5b-self-identity-delta', 'working/deep-context/phase5b-self-identity-delta.json', 'json', 'phase5b', [
      'sourceArchivesReopened', 'attachmentBinaryAccessed',
    ]),
  ];
  const earlyDirectory = join(paths.workingRoot, 'early-insights');
  if (await analysisPathExists(earlyDirectory)) {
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
  for (const row of rows) assertAnalysisInputPathAllowed(row.path, paths.repositoryRoot);
  return rows.sort((left, right) => compareText(left.contractId, right.contractId));
}

export async function inventoryAnalysisInput(
  input: AnalysisInputDefinition,
  repositoryRoot = resolve('.'),
): Promise<InputInventoryEntry> {
  assertAnalysisInputPathAllowed(input.path, repositoryRoot);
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
        const value = await readAnalysisJson<unknown>(input.path);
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
      ? await analysisSha256File(input.path)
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

export async function inventoryAnalysisInputs(
  definitions: AnalysisInputDefinition[],
  repositoryRoot = resolve('.'),
): Promise<InputInventoryEntry[]> {
  const rows: InputInventoryEntry[] = [];
  for (const input of definitions) rows.push(await inventoryAnalysisInput(input, repositoryRoot));
  return rows;
}

export async function currentNonprivateCounts(paths: MailboxAnalysisPaths): Promise<AnalysisBaselineCounts> {
  const [mailbox, candidates, aliasSignals] = await Promise.all([
    readAnalysisJson<Record<string, unknown>>(paths.phase5BMailboxSummary),
    readAnalysisJson<Record<string, unknown>>(paths.phase5BCandidates),
    readAnalysisJson<Record<string, unknown>>(paths.phase5BAliasSignals),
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
