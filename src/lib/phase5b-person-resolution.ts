import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  access,
  chmod,
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, gzipSync } from 'node:zlib';
import { classifyDirection, loadSelfAddresses } from './identity-workflow.js';
import type { GmailDirectedRecord, GmailMailbox } from '../model/gmail-metadata.js';
import type {
  MailboxEntity,
  MailboxSourcePresence,
  DisplayNameAliasSignalGroup,
  PersonCandidateDisposition,
  PersonCandidateEvidenceTier,
  PersonResolutionCandidate,
  PersonResolutionCandidateFile,
  Phase5BSource,
} from '../model/phase5b-person-resolution.js';
import type {
  MessageCorrespondentRecord,
  MessageDirection,
  NormalizedMailbox,
} from '../model/correspondent-metadata.js';

const ADDRESS = /^[^\s<>@]+@[^\s<>@]+$/u;
const CANDIDATE_CAP = 500;
const REPORT_CANDIDATE_CAP = 500;
const ATLAS_SECTION_CAP = 25;
const ALIAS_SIGNAL_GROUP_CAP = 200;
const ORIGINAL_UNTOUCHED_DECISION_SHA256 =
  '8cff57b3e6fbff9e195cdadb4bd0d7364ecc27976cd8eeb03b9bb4324c25a67b';
const CANDIDATE_FORMING_RULE_VERSION = 'phase5b.1-independent-contact-or-explicit-map-v2';
const INDEPENDENT_CANDIDATE_REASON_TYPES = new Set([
  'explicit-private-human-map',
  'contact-co-membership',
]);
const CORROBORATING_ONLY_REASON_TYPES = new Set([
  'exact-compatible-display-name',
  'name-token-overlap',
  'display-name-frequency-or-stability',
  'timeline-compatible',
  'folder-or-label-context',
  'signature-envelope-corroboration',
  'phone-or-fax-corroboration',
  'calendar-co-occurrence',
  'noncanonical-thread-evidence',
  'general-activity-evidence',
]);
const SYSTEM_LABELS = new Set([
  'all mail',
  'archive',
  'category forums',
  'category promotions',
  'category social',
  'category updates',
  'category forums',
  'draft',
  'drafts',
  'important',
  'inbox',
  'junk',
  'sent',
  'sent items',
  'spam',
  'starred',
  'trash',
]);
const SERVICE_TOKENS = /\b(?:admin|alerts?|billing|bot|contact|customer|events?|help|info|legal|marketing|newsletter|no-?reply|notifications?|orders?|privacy|sales|service|support|team|unsubscribe)\b/iu;
const ROLE_TOKENS = /\b(?:committee|group|list|office|operations|relay|role|shared|staff)\b/iu;
const PERSON_DECISIONS = [
  'same-person',
  'distinct',
  'service-or-organization',
  'shared-or-role-mailbox',
  'defer',
  'pending',
] as const;
const PERSON_DECISION_WARNING =
  'Every candidate requires explicit human review before any cross-address person map can be produced. Pending candidates never influence merged totals.';

type DirectedRecord = MessageCorrespondentRecord | GmailDirectedRecord;
type AnyMailbox = NormalizedMailbox | GmailMailbox;
type SelfIdentityConfig = {
  version: number;
  identities: Array<{ label: string; addresses?: string[]; aliases?: string[] }>;
};
type LegacyPersonMap = {
  version: number;
  people: Array<{ personId: string; addressKeys: string[] }>;
};
type AliasReview = {
  version: number;
  automaticMergesApplied: boolean;
  candidates: Array<{ reason: string; keys: string[] }>;
};
type ContactRow = {
  stableSourceIdentity: string;
  displayName?: string;
  organization?: string;
  emailAddresses?: Array<{ address?: string; validAddressShape?: boolean }>;
  sourceParseStatus?: string;
};
type IdentityEvidenceRow = {
  evidenceType: string;
  source: string;
  address?: string;
  addresses?: string[];
  displayName?: string;
  role?: string;
  sourceMessageIdentity?: string;
  sourceContactIdentity?: string;
  sourceEventIdentity?: string;
};
type SignatureReview = {
  samples?: Array<{
    addresses?: string[];
    footerAdjacent?: boolean;
    multipleDistinctAddresses?: boolean;
    multipleDistinctPhones?: boolean;
    addressRepeatedAcrossDistinctSenderEnvelopes?: boolean;
    phoneRepeatedAcrossDistinctSenderEnvelopes?: boolean;
    signatureAddressDiffersFromSenderAddress?: boolean;
    senderEnvelopeMatchesSignatureAddress?: boolean;
    reviewMarkers?: string[];
  }>;
};
type MutableCountedValue = {
  count: number;
  firstObservedDate?: string;
  lastObservedDate?: string;
};
type MutableSourceEvidence = {
  present: boolean;
  messageAppearances: number;
  directionCounts: Record<MessageDirection, number>;
  firstObservedDate?: string;
  lastObservedDate?: string;
  activeMonths: Set<string>;
  displayNames: Map<string, MutableCountedValue>;
  foldersOrLabels: Map<string, number>;
  parseUncertaintyRows: number;
};
type MutableEntity = {
  mailboxId: string;
  normalizedAddress: string;
  sources: Record<Phase5BSource, MutableSourceEvidence>;
  contactRecordIds: Set<string>;
  contactSourceRecordIds: Record<Phase5BSource, Set<string>>;
  contactCoMembers: Set<string>;
  contactDisplayNames: Set<string>;
  contactOrganizationContextCount: number;
  organizerCount: number;
  attendeeCount: number;
  calendarSourceCounts: Record<Phase5BSource, number>;
  signatureAddressObservationCount: number;
  signatureSenderEnvelopeMatchCount: number;
  signatureRiskFlags: Set<string>;
  authoritativeSelf: boolean;
  manualPersonIds: Set<string>;
};

export type Phase5BPaths = {
  workingRoot: string;
  deepRoot: string;
  resolutionRoot: string;
  runState: string;
  closeoutCompleted: string;
  closeoutCompletedReport: string;
  identities: string;
  legacyPersonMap: string;
  outlookDirected: string;
  gmailDirected: string;
  outlookContacts: string;
  gmailContacts: string;
  identityEvidence: string;
  identityEvidenceReview: string;
  archaeologyEnriched: string;
  aliasReview: string;
  selfIdentityDelta: string;
  mailboxEntities: string;
  mailboxSummary: string;
  candidates: string;
  candidateEvidence: string;
  candidateInflationAudit: string;
  displayNameAliasSignals: string;
  displayNameAliasSignalsReport: string;
  reconciliation: string;
  reviewReport: string;
  atlasPreview: string;
  atlasReport: string;
  decisions: string;
  decisionMetadata: string;
  supersededDecisionsRoot: string;
  mailboxFirstCompleted: string;
  mailboxFirstCompletedReport: string;
  acceptedPhase5BPersonMap: string;
};

export const defaultPhase5BPaths = (): Phase5BPaths => {
  const workingRoot = resolve('working');
  const deepRoot = join(workingRoot, 'deep-context');
  const resolutionRoot = join(deepRoot, 'person-resolution');
  return {
    workingRoot,
    deepRoot,
    resolutionRoot,
    runState: join(deepRoot, 'run-state.json'),
    closeoutCompleted: join(deepRoot, 'integrity-closeout.completed.json'),
    closeoutCompletedReport: join(deepRoot, 'integrity-closeout-completed-report.html'),
    identities: resolve('private-data/mail-identities.json'),
    legacyPersonMap: resolve('private-data/person-email-map.json'),
    outlookDirected: join(workingRoot, 'message-correspondents-directed.ndjson'),
    gmailDirected: join(workingRoot, 'gmail-message-directed.ndjson'),
    outlookContacts: join(deepRoot, 'outlook/contacts.ndjson.gz'),
    gmailContacts: join(deepRoot, 'gmail/contacts.ndjson.gz'),
    identityEvidence: join(deepRoot, 'identity-evidence.ndjson.gz'),
    identityEvidenceReview: join(deepRoot, 'identity-evidence-review.json'),
    archaeologyEnriched: join(workingRoot, 'correspondence-archaeology-enriched-summary.json'),
    aliasReview: join(workingRoot, 'correspondent-alias-review.json'),
    selfIdentityDelta: join(deepRoot, 'phase5b-self-identity-delta.json'),
    mailboxEntities: join(resolutionRoot, 'mailbox-entities.ndjson.gz'),
    mailboxSummary: join(resolutionRoot, 'mailbox-entity-summary.json'),
    candidates: join(resolutionRoot, 'person-resolution-candidates.json'),
    candidateEvidence: join(resolutionRoot, 'person-resolution-candidate-evidence.ndjson.gz'),
    candidateInflationAudit: join(resolutionRoot, 'candidate-inflation-audit.json'),
    displayNameAliasSignals: join(resolutionRoot, 'display-name-alias-signals.json'),
    displayNameAliasSignalsReport: join(resolutionRoot, 'display-name-alias-signals-report.html'),
    reconciliation: join(resolutionRoot, 'person-resolution-reconciliation.json'),
    reviewReport: join(resolutionRoot, 'person-resolution-review-report.html'),
    atlasPreview: join(deepRoot, 'correspondent-atlas-preview.json'),
    atlasReport: join(deepRoot, 'correspondent-atlas-preview-report.html'),
    decisions: join(resolutionRoot, 'person-resolution.decisions.json'),
    decisionMetadata: join(resolutionRoot, 'person-resolution-decision-template-metadata.json'),
    supersededDecisionsRoot: join(resolutionRoot, 'superseded'),
    mailboxFirstCompleted: join(resolutionRoot, 'phase5b-mailbox-first.completed.json'),
    mailboxFirstCompletedReport: join(resolutionRoot, 'phase5b-mailbox-first-completed-report.html'),
    acceptedPhase5BPersonMap: join(resolutionRoot, 'accepted-person-map.json'),
  };
};

const directionCounts = (): Record<MessageDirection, number> => ({
  sent: 0,
  received: 0,
  self: 0,
  mixed: 0,
  unknown: 0,
});
const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const sortedUnique = (values: string[]): string[] => [...new Set(values)].sort(compareText);
const normalizeAddress = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLocaleLowerCase('en-US');
  return ADDRESS.test(normalized) ? normalized : undefined;
};
const mailboxId = (address: string): string =>
  `Mailbox-${createHash('sha256').update(`phase5b-mailbox:${address}`).digest('hex').slice(0, 16)}`;
const candidateId = (members: [string, string]): string =>
  `Candidate-${createHash('sha256').update(`phase5b-candidate:${members.join(':')}`).digest('hex').slice(0, 16)}`;
const sha256Buffer = (value: Buffer): string => createHash('sha256').update(value).digest('hex');
export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}
async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}
async function atomicPrivateText(path: string, value: string): Promise<void> {
  await privateDirectory(dirname(path));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, value, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}
async function atomicPrivateJson(path: string, value: unknown): Promise<void> {
  await atomicPrivateText(path, `${JSON.stringify(value, null, 2)}\n`);
}
async function atomicPrivateGzipRows(path: string, rows: unknown[]): Promise<void> {
  const text = rows.length === 0 ? '' : `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  await privateDirectory(dirname(path));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, gzipSync(Buffer.from(text, 'utf8'), { level: 9 }), { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}
async function atomicPrivateJsonNoReplace(path: string, value: unknown): Promise<void> {
  await privateDirectory(dirname(path));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    await link(temporary, path);
    await chmod(path, 0o600);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}
async function readNdjson<T>(path: string, compressed = false): Promise<T[]> {
  const input = compressed ? createReadStream(path).pipe(createGunzip()) : createReadStream(path);
  const lines = createInterface({ input, crlfDelay: Infinity });
  const rows: T[] = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      throw new Error('phase5b-derived-record-parse-failed');
    }
  }
  return rows;
}
const minDate = (left: string | undefined, right: string | undefined): string | undefined =>
  left === undefined ? right : right === undefined ? left : left < right ? left : right;
const maxDate = (left: string | undefined, right: string | undefined): string | undefined =>
  left === undefined ? right : right === undefined ? left : left > right ? left : right;
function observedDate(record: DirectedRecord): string | undefined {
  if ('source' in record) {
    const date = record.recordedAt;
    if (date?.year === undefined || date.month === undefined || date.day === undefined) return undefined;
    return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
  }
  const raw = record.recordedAt?.value;
  const match = raw?.match(/^(\d{4})-(\d{2})-(\d{2})/u);
  if (!match?.[1] || !match[2] || !match[3]) return undefined;
  return `${match[1]}-${match[2]}-${match[3]}`;
}
const observedMonth = (date: string | undefined): string | undefined => date?.slice(0, 7);
function recordMailboxes(record: DirectedRecord): AnyMailbox[] {
  return [record.sender, ...record.to, ...record.cc, ...record.bcc]
    .filter((value): value is AnyMailbox => value !== undefined);
}
function exactAddresses(record: DirectedRecord): Map<string, AnyMailbox[]> {
  const values = new Map<string, AnyMailbox[]>();
  for (const mailbox of recordMailboxes(record)) {
    const address = normalizeAddress(mailbox.normalizedAddress);
    if (!address) continue;
    const rows = values.get(address) ?? [];
    rows.push(mailbox);
    values.set(address, rows);
  }
  return values;
}
function recordSource(record: DirectedRecord): Phase5BSource {
  return 'source' in record ? 'gmail' : 'outlook';
}
function recordContexts(record: DirectedRecord): string[] {
  return 'source' in record ? record.gmailLabels : [record.folderPath];
}
function addCount(map: Map<string, number>, value: string): void {
  map.set(value, (map.get(value) ?? 0) + 1);
}
function sourceFromEvidence(value: string): Phase5BSource {
  return /gmail|google/iu.test(value) ? 'gmail' : 'outlook';
}

export async function validatePhase5BEntryGate(
  paths: Partial<Phase5BPaths> = {},
): Promise<{ passed: boolean; reasonCodes: string[] }> {
  const resolved = { ...defaultPhase5BPaths(), ...paths };
  const reasons: string[] = [];
  try {
    const [completed, report] = await Promise.all([
      readJson<Record<string, unknown>>(resolved.closeoutCompleted),
      readFile(resolved.closeoutCompletedReport, 'utf8'),
    ]);
    const decisionCounts = completed.decisionCounts as Record<string, unknown> | undefined;
    const expected: Record<string, unknown> = {
      decisionCount: 28,
      evidenceReviewedCount: 28,
      safetyAcknowledgedCount: 7,
      authorizePhase5B: true,
      validationPassed: true,
      evidenceCurrent: true,
      packetValidationPassed: true,
      integrityAuditsPassed: true,
      phase5BReady: true,
      phase5BAuthorizedByHuman: true,
      phase5BStartedAutomatically: false,
    };
    for (const [key, value] of Object.entries(expected)) {
      if (completed[key] !== value) reasons.push(`phase5b-entry-${key}-mismatch`);
    }
    if (
      decisionCounts?.accepted !== 28
      || decisionCounts.pending !== 0
      || decisionCounts.rejected !== 0
      || decisionCounts.deferred !== 0
    ) reasons.push('phase5b-entry-decision-counts-mismatch');
    if (!Array.isArray(completed.boundedReasonCodes) || completed.boundedReasonCodes.length !== 0) {
      reasons.push('phase5b-entry-bounded-reasons-present');
    }
    if (!report.includes('data-private-revealed="false"')) {
      reasons.push('phase5b-entry-completed-report-not-masked');
    }
  } catch {
    reasons.push('phase5b-entry-artifact-read-failed');
  }
  return { passed: reasons.length === 0, reasonCodes: sortedUnique(reasons) };
}

function addressAppearsInEvidence(row: IdentityEvidenceRow, address: string): boolean {
  return normalizeAddress(row.address) === address
    || (row.addresses ?? []).some((value) => normalizeAddress(value) === address);
}

export async function applyConfirmedSelfIdentityDelta(options: {
  confirmedAddresses: string[];
  paths?: Partial<Phase5BPaths>;
}): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const gate = await validatePhase5BEntryGate(paths);
  if (!gate.passed) throw new Error(`phase5b-entry-gate-failed:${gate.reasonCodes.join(',')}`);
  const confirmed = sortedUnique(options.confirmedAddresses.map((value) => {
    const address = normalizeAddress(value);
    if (!address) throw new Error('phase5b-confirmed-self-address-invalid');
    return address;
  }));
  if (confirmed.length === 0) throw new Error('phase5b-confirmed-self-addresses-empty');
  const beforeBytes = await readFile(paths.identities);
  const config = JSON.parse(beforeBytes.toString('utf8')) as SelfIdentityConfig;
  if (config.version !== 1 || !Array.isArray(config.identities)) {
    throw new Error('phase5b-self-identity-config-invalid');
  }
  const oldSelf = await loadSelfAddresses(paths.identities);
  const added = confirmed.filter((address) => !oldSelf.has(address));
  const alreadyPresent = confirmed.filter((address) => oldSelf.has(address));
  const newSelf = new Set([...oldSelf, ...confirmed]);
  const perAddress = new Map(confirmed.map((address) => [address, {
    status: oldSelf.has(address) ? 'already-present' : 'added',
    existingDerivedMessageOccurrenceCount: 0,
    affectedDirectionRowCount: 0,
    affectedIdentityEvidenceRowCount: 0,
  }]));
  let affectedDirectionRows = 0;
  for (const path of [paths.outlookDirected, paths.gmailDirected]) {
    const records = await readNdjson<DirectedRecord>(path);
    for (const record of records) {
      const addresses = exactAddresses(record);
      for (const address of confirmed) {
        if (addresses.has(address)) {
          const item = perAddress.get(address);
          if (item) item.existingDerivedMessageOccurrenceCount += 1;
        }
        const individually = new Set([...oldSelf, address]);
        if (classifyDirection(record, oldSelf) !== classifyDirection(record, individually)) {
          const item = perAddress.get(address);
          if (item) item.affectedDirectionRowCount += 1;
        }
      }
      if (classifyDirection(record, oldSelf) !== classifyDirection(record, newSelf)) {
        affectedDirectionRows += 1;
      }
    }
  }
  const identityRows = await readNdjson<IdentityEvidenceRow>(paths.identityEvidence, true);
  for (const row of identityRows) {
    for (const address of confirmed) {
      if (addressAppearsInEvidence(row, address)) {
        const item = perAddress.get(address);
        if (item) item.affectedIdentityEvidenceRowCount += 1;
      }
    }
  }
  for (const address of added) {
    config.identities.push({
      label: 'Phase 5B explicit human-confirmed self identity',
      addresses: [address],
      aliases: [],
    });
  }
  if (added.length > 0) await atomicPrivateJson(paths.identities, config);
  const afterBytes = await readFile(paths.identities);
  const audit = {
    version: 1,
    phase: '5B',
    generatedAt: new Date().toISOString(),
    explicitHumanConfirmationRequired: true,
    priorConfiguredCount: oldSelf.size,
    addedCount: added.length,
    alreadyPresentCount: alreadyPresent.length,
    afterConfiguredCount: newSelf.size,
    affectedDirectionRowCount: affectedDirectionRows,
    confirmedAddresses: confirmed.map((address) => ({
      opaqueConfirmedIdentityId: mailboxId(address),
      normalizedAddress: address,
      ...perAddress.get(address),
    })),
    beforeConfigurationSha256: sha256Buffer(beforeBytes),
    afterConfigurationSha256: sha256Buffer(afterBytes),
    closeoutCompletionSha256: await sha256File(paths.closeoutCompleted),
    sourceArchivesReopened: false,
    attachmentBinaryAccessed: false,
    phase5ACloseoutRewritten: false,
  };
  await atomicPrivateJson(paths.selfIdentityDelta, audit);
  return audit;
}

function emptySourceEvidence(): MutableSourceEvidence {
  return {
    present: false,
    messageAppearances: 0,
    directionCounts: directionCounts(),
    activeMonths: new Set(),
    displayNames: new Map(),
    foldersOrLabels: new Map(),
    parseUncertaintyRows: 0,
  };
}
function mutableEntity(address: string): MutableEntity {
  return {
    mailboxId: mailboxId(address),
    normalizedAddress: address,
    sources: { gmail: emptySourceEvidence(), outlook: emptySourceEvidence() },
    contactRecordIds: new Set(),
    contactSourceRecordIds: { gmail: new Set(), outlook: new Set() },
    contactCoMembers: new Set(),
    contactDisplayNames: new Set(),
    contactOrganizationContextCount: 0,
    organizerCount: 0,
    attendeeCount: 0,
    calendarSourceCounts: { gmail: 0, outlook: 0 },
    signatureAddressObservationCount: 0,
    signatureSenderEnvelopeMatchCount: 0,
    signatureRiskFlags: new Set(),
    authoritativeSelf: false,
    manualPersonIds: new Set(),
  };
}
function ensureEntity(map: Map<string, MutableEntity>, address: string): MutableEntity {
  const existing = map.get(address);
  if (existing) return existing;
  const created = mutableEntity(address);
  map.set(address, created);
  return created;
}
function addDisplayName(
  source: MutableSourceEvidence,
  value: string | undefined,
  date: string | undefined,
): void {
  const name = value?.normalize('NFC').trim();
  if (!name) return;
  const current = source.displayNames.get(name) ?? { count: 0 };
  current.count += 1;
  const first = minDate(current.firstObservedDate, date);
  const last = maxDate(current.lastObservedDate, date);
  if (first !== undefined) current.firstObservedDate = first;
  if (last !== undefined) current.lastObservedDate = last;
  source.displayNames.set(name, current);
}
function entityPresence(entity: MutableEntity): MailboxSourcePresence {
  const gmail = entity.sources.gmail.present
    || entity.contactSourceRecordIds.gmail.size > 0
    || entity.calendarSourceCounts.gmail > 0;
  const outlook = entity.sources.outlook.present
    || entity.contactSourceRecordIds.outlook.size > 0
    || entity.calendarSourceCounts.outlook > 0;
  return gmail && outlook ? 'shared' : gmail ? 'gmail-only' : 'outlook-only';
}
function displayNamesForRisk(entity: MutableEntity): string[] {
  return [
    ...entity.sources.gmail.displayNames.keys(),
    ...entity.sources.outlook.displayNames.keys(),
    ...entity.contactDisplayNames,
  ];
}
function entityRisk(entity: MutableEntity): MailboxEntity['riskSignals'] {
  const localPart = entity.normalizedAddress.split('@')[0] ?? '';
  const contexts = [localPart, ...displayNamesForRisk(entity)];
  const signals: string[] = [];
  if (contexts.some((value) => SERVICE_TOKENS.test(value))) signals.push('service-or-organization-marker');
  if (contexts.some((value) => ROLE_TOKENS.test(value))) signals.push('shared-or-role-marker');
  if (entity.contactOrganizationContextCount > 0) signals.push('contact-organization-context');
  if (entity.signatureRiskFlags.size > 0) signals.push('bounded-signature-risk-marker');
  return {
    serviceOrOrganization: signals.includes('service-or-organization-marker')
      || signals.includes('contact-organization-context'),
    sharedOrRoleMailbox: signals.includes('shared-or-role-marker'),
    signals: sortedUnique(signals),
  };
}
function finalizedSource(source: MutableSourceEvidence): MailboxEntity['sources'][Phase5BSource] {
  return {
    present: source.present,
    messageAppearances: source.messageAppearances,
    directionCounts: source.directionCounts,
    ...(source.firstObservedDate === undefined ? {} : { firstObservedDate: source.firstObservedDate }),
    ...(source.lastObservedDate === undefined ? {} : { lastObservedDate: source.lastObservedDate }),
    activeMonths: [...source.activeMonths].sort(compareText),
    displayNameVariants: [...source.displayNames.entries()]
      .map(([value, row]) => ({ value, ...row }))
      .sort((left, right) => right.count - left.count || compareText(left.value, right.value)),
    folderOrLabelEvidence: [...source.foldersOrLabels.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((left, right) => right.count - left.count || compareText(left.value, right.value)),
    parseUncertaintyRows: source.parseUncertaintyRows,
  };
}

export async function buildMailboxEntityIndex(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const self = await loadSelfAddresses(paths.identities);
  const digestInputs: Array<[string, string]> = [
    ['outlookDirected', paths.outlookDirected],
    ['gmailDirected', paths.gmailDirected],
    ['outlookContacts', paths.outlookContacts],
    ['gmailContacts', paths.gmailContacts],
    ['identityEvidence', paths.identityEvidence],
    ['identityEvidenceReview', paths.identityEvidenceReview],
    ['selfConfiguration', paths.identities],
    ['closeoutCompletion', paths.closeoutCompleted],
  ];
  const sourceDigests: Record<string, string> = Object.fromEntries(await Promise.all(
    digestInputs.map(async ([id, path]) => [id, await sha256File(path)] as const),
  ));
  const entities = new Map<string, MutableEntity>();
  const messageRowsBySource: Record<Phase5BSource, number> = { gmail: 0, outlook: 0 };
  let directionRowsReclassified = 0;
  for (const path of [paths.outlookDirected, paths.gmailDirected]) {
    const records = await readNdjson<DirectedRecord>(path);
    for (const record of records) {
      const source = recordSource(record);
      messageRowsBySource[source] += 1;
      const effectiveDirection = classifyDirection(record, self);
      if (effectiveDirection !== record.direction) directionRowsReclassified += 1;
      const date = observedDate(record);
      const month = observedMonth(date);
      const contexts = recordContexts(record);
      for (const [address, mailboxes] of exactAddresses(record)) {
        const entity = ensureEntity(entities, address);
        const evidence = entity.sources[source];
        evidence.present = true;
        evidence.messageAppearances += 1;
        evidence.directionCounts[effectiveDirection] += 1;
        const first = minDate(evidence.firstObservedDate, date);
        const last = maxDate(evidence.lastObservedDate, date);
        if (first !== undefined) evidence.firstObservedDate = first;
        if (last !== undefined) evidence.lastObservedDate = last;
        if (month) evidence.activeMonths.add(month);
        if (record.parseStatus !== 'complete') evidence.parseUncertaintyRows += 1;
        for (const context of contexts) if (context.trim()) addCount(evidence.foldersOrLabels, context);
        for (const mailbox of mailboxes) addDisplayName(evidence, mailbox.name ?? mailbox.rawName, date);
      }
    }
  }
  const contactsBySource: Array<[Phase5BSource, string]> = [
    ['outlook', paths.outlookContacts],
    ['gmail', paths.gmailContacts],
  ];
  for (const [source, path] of contactsBySource) {
    const contacts = await readNdjson<ContactRow>(path, true);
    for (const contact of contacts) {
      const addresses = sortedUnique((contact.emailAddresses ?? [])
        .map((row) => normalizeAddress(row.address))
        .filter((value): value is string => value !== undefined));
      if (addresses.length === 0) continue;
      const recordId = `Contact-${createHash('sha256')
        .update(`${source}:${contact.stableSourceIdentity}`)
        .digest('hex').slice(0, 16)}`;
      const ids = addresses.map((address) => ensureEntity(entities, address).mailboxId);
      for (const address of addresses) {
        const entity = ensureEntity(entities, address);
        entity.contactRecordIds.add(recordId);
        entity.contactSourceRecordIds[source].add(recordId);
        for (const id of ids) if (id !== entity.mailboxId) entity.contactCoMembers.add(id);
        if (contact.displayName?.trim()) entity.contactDisplayNames.add(contact.displayName.normalize('NFC').trim());
        if (contact.organization?.trim()) entity.contactOrganizationContextCount += 1;
      }
    }
  }
  const identityRows = await readNdjson<IdentityEvidenceRow>(paths.identityEvidence, true);
  const senderByMessage = new Map<string, string>();
  for (const row of identityRows) {
    const address = normalizeAddress(row.address);
    if (
      row.evidenceType === 'exact-envelope-address'
      && row.role === 'sender'
      && row.sourceMessageIdentity
      && address
    ) senderByMessage.set(`${row.source}:${row.sourceMessageIdentity}`, address);
  }
  for (const row of identityRows) {
    const source = sourceFromEvidence(row.source);
    if (row.evidenceType === 'contact-address-co-membership') {
      const addresses = sortedUnique((row.addresses ?? [])
        .map((value) => normalizeAddress(value))
        .filter((value): value is string => value !== undefined));
      const ids = addresses.map((address) => ensureEntity(entities, address).mailboxId);
      for (const address of addresses) {
        const entity = ensureEntity(entities, address);
        for (const id of ids) if (id !== entity.mailboxId) entity.contactCoMembers.add(id);
        if (row.displayName?.trim()) entity.contactDisplayNames.add(row.displayName.normalize('NFC').trim());
      }
      continue;
    }
    const address = normalizeAddress(row.address);
    if (!address) continue;
    const entity = ensureEntity(entities, address);
    if (row.evidenceType === 'calendar-organizer') {
      entity.organizerCount += 1;
      entity.calendarSourceCounts[source] += 1;
    } else if (row.evidenceType === 'calendar-attendee') {
      entity.attendeeCount += 1;
      entity.calendarSourceCounts[source] += 1;
    } else if (row.evidenceType === 'signature-address') {
      entity.signatureAddressObservationCount += 1;
      const sender = row.sourceMessageIdentity
        ? senderByMessage.get(`${row.source}:${row.sourceMessageIdentity}`)
        : undefined;
      if (sender === address) entity.signatureSenderEnvelopeMatchCount += 1;
    }
  }
  const review = await readJson<SignatureReview>(paths.identityEvidenceReview);
  for (const sample of review.samples ?? []) {
    const flags = [
      ...(sample.footerAdjacent ? ['footer-adjacent'] : []),
      ...(sample.multipleDistinctAddresses ? ['multiple-addresses'] : []),
      ...(sample.multipleDistinctPhones ? ['multiple-phones'] : []),
      ...(sample.addressRepeatedAcrossDistinctSenderEnvelopes ? ['repeated-address'] : []),
      ...(sample.phoneRepeatedAcrossDistinctSenderEnvelopes ? ['repeated-phone'] : []),
      ...(sample.signatureAddressDiffersFromSenderAddress ? ['sender-mismatch'] : []),
      ...((sample.reviewMarkers ?? []).map((value) => `review-marker:${value}`)),
    ];
    for (const raw of sample.addresses ?? []) {
      const address = normalizeAddress(raw);
      if (!address) continue;
      const entity = ensureEntity(entities, address);
      for (const flag of flags) entity.signatureRiskFlags.add(flag);
    }
  }
  if (await pathExists(paths.legacyPersonMap)) {
    const legacy = await readJson<LegacyPersonMap>(paths.legacyPersonMap);
    for (const person of legacy.people) {
      for (const raw of person.addressKeys) {
        const address = normalizeAddress(raw);
        if (address) ensureEntity(entities, address).manualPersonIds.add(person.personId);
      }
    }
  }
  for (const address of self) {
    const entity = entities.get(address);
    if (entity) entity.authoritativeSelf = true;
  }
  const rows: MailboxEntity[] = [...entities.values()].map((entity) => {
    const gmail = finalizedSource(entity.sources.gmail);
    const outlook = finalizedSource(entity.sources.outlook);
    const firstObservedDate = minDate(gmail.firstObservedDate, outlook.firstObservedDate);
    const lastObservedDate = maxDate(gmail.lastObservedDate, outlook.lastObservedDate);
    return {
      mailboxId: entity.mailboxId,
      normalizedAddress: entity.normalizedAddress,
      sourcePresence: entityPresence(entity),
      ...(firstObservedDate === undefined ? {} : { firstObservedDate }),
      ...(lastObservedDate === undefined ? {} : { lastObservedDate }),
      sources: { gmail, outlook },
      contactEvidence: {
        recordCount: entity.contactRecordIds.size,
        sourceRecordCounts: {
          gmail: entity.contactSourceRecordIds.gmail.size,
          outlook: entity.contactSourceRecordIds.outlook.size,
        },
        coMemberMailboxIds: [...entity.contactCoMembers].sort(compareText),
        displayNameContexts: [...entity.contactDisplayNames].sort(compareText),
        organizationContextCount: entity.contactOrganizationContextCount,
      },
      calendarEvidence: {
        organizerCount: entity.organizerCount,
        attendeeCount: entity.attendeeCount,
        sourceCounts: entity.calendarSourceCounts,
      },
      signatureEvidence: {
        addressObservationCount: entity.signatureAddressObservationCount,
        senderEnvelopeMatchCount: entity.signatureSenderEnvelopeMatchCount,
        boundedSampleRiskFlags: [...entity.signatureRiskFlags].sort(compareText),
      },
      riskSignals: entityRisk(entity),
      authoritativeSelf: entity.authoritativeSelf,
      authoritativeManualPersonMap: entity.manualPersonIds.size > 0,
      authoritativeManualPersonIds: [...entity.manualPersonIds].sort(compareText),
      sourceDigests,
      reconciliation: {
        sourceCountsKeptSeparate: true as const,
        mailboxEqualityClaimsNaturalPerson: false as const,
      },
    };
  }).sort((left, right) => compareText(left.mailboxId, right.mailboxId));
  const presenceDistribution: Record<MailboxSourcePresence, number> = {
    'gmail-only': 0,
    'outlook-only': 0,
    shared: 0,
  };
  for (const row of rows) presenceDistribution[row.sourcePresence] += 1;
  const summary = {
    version: 1,
    mailboxEntityCount: rows.length,
    sourcePresenceDistribution: presenceDistribution,
    authoritativeSelfEntityCount: rows.filter((row) => row.authoritativeSelf).length,
    authoritativeManualMapEntityCount: rows.filter((row) => row.authoritativeManualPersonMap).length,
    messageRowsBySource,
    directionRowsReclassifiedFromExplicitSelfDelta: directionRowsReclassified,
    exactAddressEqualityRule: 'One exact normalized address creates one mailbox entity across sources.',
    naturalPersonClaimedByMailboxEquality: false,
    nameOnlyObservationsConvertedToMailboxEntities: false,
    sourceDigests,
    containsNormalizedAddressLookup: false,
    reconciliation: {
      uniqueMailboxIds: new Set(rows.map((row) => row.mailboxId)).size,
      uniqueNormalizedAddresses: new Set(rows.map((row) => row.normalizedAddress)).size,
      sourceCountsKeptSeparate: true,
      passed: new Set(rows.map((row) => row.mailboxId)).size === rows.length
        && new Set(rows.map((row) => row.normalizedAddress)).size === rows.length,
    },
  };
  await atomicPrivateGzipRows(paths.mailboxEntities, rows);
  await atomicPrivateJson(paths.mailboxSummary, summary);
  return summary;
}

const normalizedName = (value: string): string =>
  value.normalize('NFC').trim().toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function entityNames(entity: MailboxEntity): Set<string> {
  return new Set([
    ...entity.sources.gmail.displayNameVariants.map((row) => normalizedName(row.value)),
    ...entity.sources.outlook.displayNameVariants.map((row) => normalizedName(row.value)),
    ...entity.contactEvidence.displayNameContexts.map(normalizedName),
  ].filter(Boolean));
}
function entityContexts(entity: MailboxEntity): Set<string> {
  return new Set([
    ...entity.sources.gmail.folderOrLabelEvidence.map((row) => row.value),
    ...entity.sources.outlook.folderOrLabelEvidence.map((row) => row.value),
  ].filter((value) => !SYSTEM_LABELS.has(value.trim().toLocaleLowerCase('en-US'))));
}
const pairKey = (left: string, right: string): string =>
  [left, right].sort(compareText).join(':');
function monthsOverlap(left: MailboxEntity, right: MailboxEntity): boolean {
  const leftMonths = new Set([
    ...left.sources.gmail.activeMonths,
    ...left.sources.outlook.activeMonths,
  ]);
  return [...right.sources.gmail.activeMonths, ...right.sources.outlook.activeMonths]
    .some((month) => leftMonths.has(month));
}
function historicallyPlausible(left: MailboxEntity, right: MailboxEntity): boolean {
  if (!left.firstObservedDate || !left.lastObservedDate || !right.firstObservedDate || !right.lastObservedDate) {
    return true;
  }
  const gapYears = left.lastObservedDate < right.firstObservedDate
    ? Number(right.firstObservedDate.slice(0, 4)) - Number(left.lastObservedDate.slice(0, 4))
    : right.lastObservedDate < left.firstObservedDate
      ? Number(left.firstObservedDate.slice(0, 4)) - Number(right.lastObservedDate.slice(0, 4))
      : 0;
  return gapYears <= 10;
}
const tierRank: Record<PersonCandidateEvidenceTier, number> = {
  authoritative: 3,
  'candidate-forming': 2,
  'corroborating-only': 1,
};
function strongestTier(reasons: PersonResolutionCandidate['evidenceReasons']): PersonCandidateEvidenceTier {
  return reasons.reduce<PersonCandidateEvidenceTier>(
    (strongest, row) => tierRank[row.tier] > tierRank[strongest] ? row.tier : strongest,
    'corroborating-only',
  );
}
function suggestedDisposition(
  explicit: boolean,
  reasons: PersonResolutionCandidate['evidenceReasons'],
  contradictions: string[],
  cautions: string[],
): PersonCandidateDisposition {
  if (explicit) return 'likely-same-person';
  if (cautions.includes('shared-or-role-mailbox-risk')) return 'shared-or-role-mailbox';
  if (cautions.includes('service-or-organization-risk')) return 'service-or-organization';
  if (contradictions.length > 0) return 'likely-distinct';
  const contact = reasons.some((row) => row.type === 'contact-co-membership');
  const name = reasons.some((row) => row.type === 'exact-compatible-display-name');
  return contact && name ? 'likely-same-person' : 'insufficient-evidence';
}

type CandidateAuditMetrics = {
  pairRowCount: number;
  connectedComponentCount: number;
  componentSizeDistribution: Record<string, number>;
  completeCliqueCount: number;
  mailboxMembershipMultiplicity: {
    distinctMailboxCount: number;
    maximumCandidateRowsPerMailbox: number;
    mailboxesByCandidateRowCount: Record<string, number>;
  };
  candidateCountsByEvidenceType: Record<string, number>;
  candidateCountsByDisposition: Record<string, number>;
  candidateCountsByCaution: Record<string, number>;
  candidatesWithFiveOrFewerTotalMessageAppearances: number;
  candidatesWhoseOnlyIndependentEvidenceWasNameDerived: number;
  candidatesWithoutIndependentCandidateFormingEvidence: number;
};

function candidateAuditMetrics(
  candidates: PersonResolutionCandidate[],
  entities: MailboxEntity[],
): CandidateAuditMetrics {
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const parent = new Map<string, string>();
  const find = (value: string): string => {
    const current = parent.get(value);
    if (current === undefined) {
      parent.set(value, value);
      return value;
    }
    if (current === value) return value;
    const root = find(current);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };
  const memberships = new Map<string, number>();
  const evidenceCounts = new Map<string, number>();
  const dispositionCounts = new Map<string, number>();
  const cautionCounts = new Map<string, number>();
  let lowAppearanceCount = 0;
  let nameDerivedOnlyCount = 0;
  let withoutIndependentCount = 0;
  for (const candidate of candidates) {
    union(...candidate.memberMailboxIds);
    for (const member of candidate.memberMailboxIds) {
      memberships.set(member, (memberships.get(member) ?? 0) + 1);
    }
    for (const reason of candidate.evidenceReasons) {
      evidenceCounts.set(reason.type, (evidenceCounts.get(reason.type) ?? 0) + 1);
    }
    dispositionCounts.set(
      candidate.suggestedReviewDisposition,
      (dispositionCounts.get(candidate.suggestedReviewDisposition) ?? 0) + 1,
    );
    for (const caution of candidate.cautionFlags) {
      cautionCounts.set(caution, (cautionCounts.get(caution) ?? 0) + 1);
    }
    const totalAppearances = candidate.memberMailboxIds.reduce((sum, id) => {
      const entity = byId.get(id);
      return sum + (entity?.sources.gmail.messageAppearances ?? 0)
        + (entity?.sources.outlook.messageAppearances ?? 0);
    }, 0);
    if (totalAppearances <= 5) lowAppearanceCount += 1;
    const hasIndependent = candidate.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type));
    if (!hasIndependent) {
      withoutIndependentCount += 1;
      if (candidate.evidenceReasons.some((reason) =>
        reason.type === 'exact-compatible-display-name'
        || reason.type === 'name-token-overlap'
        || reason.type === 'display-name-frequency-or-stability')) {
        nameDerivedOnlyCount += 1;
      }
    }
  }
  const componentMembers = new Map<string, Set<string>>();
  for (const member of memberships.keys()) {
    const root = find(member);
    const values = componentMembers.get(root) ?? new Set<string>();
    values.add(member);
    componentMembers.set(root, values);
  }
  const edgeCounts = new Map<string, number>();
  for (const candidate of candidates) {
    const root = find(candidate.memberMailboxIds[0]);
    edgeCounts.set(root, (edgeCounts.get(root) ?? 0) + 1);
  }
  const componentSizeDistribution = new Map<string, number>();
  let completeCliqueCount = 0;
  for (const [root, members] of componentMembers) {
    const size = members.size;
    componentSizeDistribution.set(
      String(size),
      (componentSizeDistribution.get(String(size)) ?? 0) + 1,
    );
    if ((edgeCounts.get(root) ?? 0) === (size * (size - 1)) / 2) completeCliqueCount += 1;
  }
  const membershipDistribution = new Map<string, number>();
  for (const count of memberships.values()) {
    membershipDistribution.set(String(count), (membershipDistribution.get(String(count)) ?? 0) + 1);
  }
  return {
    pairRowCount: candidates.length,
    connectedComponentCount: componentMembers.size,
    componentSizeDistribution: Object.fromEntries(
      [...componentSizeDistribution.entries()].sort(([left], [right]) => Number(left) - Number(right)),
    ),
    completeCliqueCount,
    mailboxMembershipMultiplicity: {
      distinctMailboxCount: memberships.size,
      maximumCandidateRowsPerMailbox: Math.max(0, ...memberships.values()),
      mailboxesByCandidateRowCount: Object.fromEntries(
        [...membershipDistribution.entries()].sort(([left], [right]) => Number(left) - Number(right)),
      ),
    },
    candidateCountsByEvidenceType: Object.fromEntries([...evidenceCounts.entries()].sort()),
    candidateCountsByDisposition: Object.fromEntries([...dispositionCounts.entries()].sort()),
    candidateCountsByCaution: Object.fromEntries([...cautionCounts.entries()].sort()),
    candidatesWithFiveOrFewerTotalMessageAppearances: lowAppearanceCount,
    candidatesWhoseOnlyIndependentEvidenceWasNameDerived: nameDerivedOnlyCount,
    candidatesWithoutIndependentCandidateFormingEvidence: withoutIndependentCount,
  };
}

function signalGroupId(members: string[]): string {
  return `AliasSignal-${createHash('sha256')
    .update(`phase5b-alias-signal:${members.join(':')}`)
    .digest('hex').slice(0, 16)}`;
}

export async function buildDisplayNameAliasSignals(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const entities = await readNdjson<MailboxEntity>(paths.mailboxEntities, true);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const byAddress = new Map(entities.map((entity) => [entity.normalizedAddress, entity.mailboxId]));
  const parent = new Map<string, string>();
  const find = (value: string): string => {
    const current = parent.get(value);
    if (current === undefined) {
      parent.set(value, value);
      return value;
    }
    if (current === value) return value;
    const root = find(current);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };
  if (await pathExists(paths.aliasReview)) {
    const aliasReview = await readJson<AliasReview>(paths.aliasReview);
    if (aliasReview.automaticMergesApplied) {
      throw new Error('phase5b-alias-review-contains-automatic-merges');
    }
    for (const alias of aliasReview.candidates) {
      if (alias.reason !== 'same-normalized-display-name') continue;
      const members = sortedUnique(alias.keys
        .map((value) => normalizeAddress(value))
        .filter((value): value is string => value !== undefined)
        .map((address) => byAddress.get(address))
        .filter((value): value is string => value !== undefined)
        .filter((id) => byId.get(id)?.authoritativeSelf !== true));
      for (let index = 1; index < members.length; index += 1) {
        union(members[0] as string, members[index] as string);
      }
    }
  }
  const componentMembers = new Map<string, Set<string>>();
  for (const member of parent.keys()) {
    const root = find(member);
    const values = componentMembers.get(root) ?? new Set<string>();
    values.add(member);
    componentMembers.set(root, values);
  }
  const allGroups: DisplayNameAliasSignalGroup[] = [];
  for (const values of componentMembers.values()) {
    const members = [...values].sort(compareText);
    if (members.length < 2) continue;
    const memberEntities = members.map((id) => byId.get(id))
      .filter((entity): entity is MailboxEntity => entity !== undefined);
    if (memberEntities.length !== members.length) {
      throw new Error('phase5b-alias-signal-mailbox-reference-missing');
    }
    const presence: Record<MailboxSourcePresence, number> = {
      'gmail-only': 0,
      'outlook-only': 0,
      shared: 0,
    };
    for (const entity of memberEntities) presence[entity.sourcePresence] += 1;
    let overlappingPairs = 0;
    for (let left = 0; left < memberEntities.length; left += 1) {
      for (let right = left + 1; right < memberEntities.length; right += 1) {
        if (monthsOverlap(memberEntities[left] as MailboxEntity, memberEntities[right] as MailboxEntity)) {
          overlappingPairs += 1;
        }
      }
    }
    const contextMembership = new Map<string, number>();
    for (const entity of memberEntities) {
      for (const context of entityContexts(entity)) {
        contextMembership.set(context, (contextMembership.get(context) ?? 0) + 1);
      }
    }
    const risks: string[] = [];
    if (memberEntities.some((entity) => entity.riskSignals.serviceOrOrganization)) {
      risks.push('service-or-organization-risk');
    }
    if (memberEntities.some((entity) => entity.riskSignals.sharedOrRoleMailbox)) {
      risks.push('shared-or-role-mailbox-risk');
    }
    if (memberEntities.some((entity) => entity.signatureEvidence.boundedSampleRiskFlags.length > 0)) {
      risks.push('signature-risk-evidence');
    }
    const memberSet = new Set(members);
    const contact = memberEntities.some((entity) =>
      entity.contactEvidence.coMemberMailboxIds.some((id) => memberSet.has(id)));
    const totalAppearances = memberEntities.reduce((sum, entity) =>
      sum + entity.sources.gmail.messageAppearances + entity.sources.outlook.messageAppearances, 0);
    const status = risks.some((risk) =>
      risk === 'service-or-organization-risk' || risk === 'shared-or-role-mailbox-risk')
      ? 'likely-common-name-or-organization'
      : totalAppearances <= 5 && !contact
        ? 'too-little-evidence'
        : 'possible-fragmentation';
    allGroups.push({
      signalGroupId: signalGroupId(members),
      memberMailboxIds: members,
      mailboxCount: members.length,
      sourcePresenceDistribution: presence,
      totalMessageAppearances: totalAppearances,
      timelineOverlap: {
        anyOverlapObserved: overlappingPairs > 0,
        overlappingMailboxPairCount: overlappingPairs,
      },
      sharedUserCreatedContextCount: [...contextMembership.values()].filter((count) => count >= 2).length,
      riskFlags: sortedUnique(risks),
      independentContactCoMembershipExists: contact,
      suggestedSignalStatus: status,
      candidateDecisionRequired: false,
    });
  }
  allGroups.sort((left, right) =>
    right.mailboxCount - left.mailboxCount
    || right.totalMessageAppearances - left.totalMessageAppearances
    || compareText(left.signalGroupId, right.signalGroupId));
  const groups = allGroups.slice(0, ALIAS_SIGNAL_GROUP_CAP);
  const artifact = {
    version: 1,
    bounded: true,
    containsAllMailboxIdentities: false,
    containsFullPrivateLookup: false,
    containsAllMessages: false,
    containsFullBodies: false,
    containsAttachmentBytes: false,
    containsFullContacts: false,
    containsFullCalendar: false,
    selectionRules: [
      'Same normalized display-name signals are represented as connected components, not pairwise cliques.',
      `At most ${String(ALIAS_SIGNAL_GROUP_CAP)} signal groups are retained.`,
      'Signal groups never enter the person-resolution decision queue and never influence merged totals.',
    ],
    rowCountsBySection: { signalGroups: groups.length },
    truncatedSections: allGroups.length > groups.length ? ['signalGroups'] : [],
    signalGroupCount: groups.length,
    qualifyingSignalGroupCount: allGroups.length,
    signalGroupCap: ALIAS_SIGNAL_GROUP_CAP,
    candidateDecisionRequired: false,
    influencesMergedPersonTotals: false,
    groups,
  };
  await atomicPrivateJson(paths.displayNameAliasSignals, artifact);
  return artifact;
}

export async function buildPersonResolutionCandidates(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const entities = await readNdjson<MailboxEntity>(paths.mailboxEntities, true);
  let beforeMetrics: CandidateAuditMetrics | undefined;
  if (await pathExists(paths.candidateInflationAudit)) {
    const priorAudit = await readJson<{ before?: CandidateAuditMetrics }>(paths.candidateInflationAudit);
    beforeMetrics = priorAudit.before;
  }
  if (beforeMetrics === undefined && await pathExists(paths.candidates)) {
    const beforeFile = await readJson<{ candidates?: PersonResolutionCandidate[] }>(paths.candidates);
    beforeMetrics = candidateAuditMetrics(beforeFile.candidates ?? [], entities);
  }
  beforeMetrics ??= candidateAuditMetrics([], entities);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const pairEvidence = new Map<string, {
    members: [string, string];
    reasons: Map<PersonResolutionCandidate['evidenceReasons'][number]['type'], {
      tier: PersonCandidateEvidenceTier;
      count: number;
    }>;
    explicit: boolean;
  }>();
  const ensurePair = (left: string, right: string): {
    members: [string, string];
    reasons: Map<PersonResolutionCandidate['evidenceReasons'][number]['type'], {
      tier: PersonCandidateEvidenceTier;
      count: number;
    }>;
    explicit: boolean;
  } | undefined => {
    if (left === right) return undefined;
    const leftEntity = byId.get(left);
    const rightEntity = byId.get(right);
    if (!leftEntity || !rightEntity || leftEntity.authoritativeSelf || rightEntity.authoritativeSelf) {
      return undefined;
    }
    const members = [left, right].sort(compareText) as [string, string];
    const key = pairKey(...members);
    const current = pairEvidence.get(key) ?? { members, reasons: new Map(), explicit: false };
    pairEvidence.set(key, current);
    return current;
  };
  for (const entity of entities) {
    for (const coMember of entity.contactEvidence.coMemberMailboxIds) {
      const pair = ensurePair(entity.mailboxId, coMember);
      if (!pair) continue;
      const reason = pair.reasons.get('contact-co-membership') ?? {
        tier: 'candidate-forming' as const,
        count: 0,
      };
      reason.count += 1;
      pair.reasons.set('contact-co-membership', reason);
    }
  }
  const manualGroups = new Map<string, string[]>();
  for (const entity of entities) {
    for (const personId of entity.authoritativeManualPersonIds) {
      const values = manualGroups.get(personId) ?? [];
      values.push(entity.mailboxId);
      manualGroups.set(personId, values);
    }
  }
  for (const members of manualGroups.values()) {
    const unique = sortedUnique(members);
    for (let left = 0; left < unique.length; left += 1) {
      for (let right = left + 1; right < unique.length; right += 1) {
        const pair = ensurePair(unique[left] as string, unique[right] as string);
        if (!pair) continue;
        pair.explicit = true;
        pair.reasons.set('explicit-private-human-map', { tier: 'authoritative', count: 1 });
      }
    }
  }
  if (pairEvidence.size > CANDIDATE_CAP) {
    throw new Error('phase5b-person-candidate-cap-exceeded');
  }
  const candidates: PersonResolutionCandidate[] = [];
  const evidenceRows: unknown[] = [];
  for (const pair of pairEvidence.values()) {
    const left = byId.get(pair.members[0]);
    const right = byId.get(pair.members[1]);
    if (!left || !right) throw new Error('phase5b-candidate-mailbox-reference-missing');
    const leftNames = entityNames(left);
    const rightNames = entityNames(right);
    const sharedNames = [...leftNames].filter((value) => rightNames.has(value));
    if (sharedNames.length > 0) {
      pair.reasons.set('exact-compatible-display-name', {
        tier: 'corroborating-only',
        count: sharedNames.length,
      });
    }
    const overlap = monthsOverlap(left, right);
    const plausible = historicallyPlausible(left, right);
    if (plausible) {
      pair.reasons.set('timeline-compatible', {
        tier: 'corroborating-only',
        count: 1,
      });
    }
    const leftContexts = entityContexts(left);
    const sharedContexts = [...entityContexts(right)].filter((value) => leftContexts.has(value));
    if (sharedContexts.length > 0) {
      pair.reasons.set('folder-or-label-context', {
        tier: 'corroborating-only',
        count: sharedContexts.length,
      });
    }
    const reasons = [...pair.reasons.entries()]
      .map(([type, row]) => ({ type, ...row }))
      .sort((a, b) => compareText(a.type, b.type));
    const contradictions: string[] = [];
    if (leftNames.size > 0 && rightNames.size > 0 && sharedNames.length === 0) {
      contradictions.push('contradictory-display-name-history');
    }
    if (!plausible) contradictions.push('timeline-gap-requires-review');
    const cautions: string[] = [];
    if (left.riskSignals.serviceOrOrganization || right.riskSignals.serviceOrOrganization) {
      cautions.push('service-or-organization-risk');
    }
    if (left.riskSignals.sharedOrRoleMailbox || right.riskSignals.sharedOrRoleMailbox) {
      cautions.push('shared-or-role-mailbox-risk');
    }
    if (
      left.signatureEvidence.boundedSampleRiskFlags.length > 0
      || right.signatureEvidence.boundedSampleRiskFlags.length > 0
    ) cautions.push('signature-risk-evidence');
    if ([left, right].some((entity) =>
      entity.signatureEvidence.boundedSampleRiskFlags.includes('sender-mismatch'))) {
      cautions.push('sender-mismatch-risk');
    }
    if ([left, right].some((entity) =>
      entity.signatureEvidence.boundedSampleRiskFlags.includes('footer-adjacent'))) {
      cautions.push('signature-footer-risk');
    }
    if (left.contactEvidence.coMemberMailboxIds.length > 1
      || right.contactEvidence.coMemberMailboxIds.length > 1) {
      cautions.push('contact-household-or-group-ambiguity');
    }
    if (
      left.contactEvidence.recordCount === 0
      || right.contactEvidence.recordCount === 0
      || left.sources.gmail.parseUncertaintyRows > 0
      || left.sources.outlook.parseUncertaintyRows > 0
      || right.sources.gmail.parseUncertaintyRows > 0
      || right.sources.outlook.parseUncertaintyRows > 0
    ) cautions.push('source-uncertainty');
    if (overlap) cautions.push('overlapping-active-timelines');
    const candidate: PersonResolutionCandidate = {
      candidateId: candidateId(pair.members),
      memberMailboxIds: pair.members,
      evidenceReasons: reasons,
      evidenceStrengthTier: strongestTier(reasons),
      contradictions: sortedUnique(contradictions),
      cautionFlags: sortedUnique(cautions),
      sourceSpecificCounts: {
        gmail: {
          memberMessageAppearances: [
            left.sources.gmail.messageAppearances,
            right.sources.gmail.messageAppearances,
          ],
        },
        outlook: {
          memberMessageAppearances: [
            left.sources.outlook.messageAppearances,
            right.sources.outlook.messageAppearances,
          ],
        },
      },
      timelineCompatibility: {
        overlapObserved: overlap,
        nonOverlappingHistoricallyPlausible: plausible,
      },
      existingExplicitMappingAlreadyResolves: pair.explicit,
      suggestedReviewDisposition: suggestedDisposition(
        pair.explicit,
        reasons,
        contradictions,
        cautions,
      ),
      accepted: false,
    };
    candidates.push(candidate);
    evidenceRows.push({
      candidateId: candidate.candidateId,
      memberMailboxIds: candidate.memberMailboxIds,
      evidenceReasons: candidate.evidenceReasons,
      contradictions: candidate.contradictions,
      cautionFlags: candidate.cautionFlags,
      memberEvidence: [left, right].map((entity) => ({
        mailboxId: entity.mailboxId,
        sourcePresence: entity.sourcePresence,
        sources: {
          gmail: {
            messageAppearances: entity.sources.gmail.messageAppearances,
            directionCounts: entity.sources.gmail.directionCounts,
            firstObservedDate: entity.sources.gmail.firstObservedDate,
            lastObservedDate: entity.sources.gmail.lastObservedDate,
          },
          outlook: {
            messageAppearances: entity.sources.outlook.messageAppearances,
            directionCounts: entity.sources.outlook.directionCounts,
            firstObservedDate: entity.sources.outlook.firstObservedDate,
            lastObservedDate: entity.sources.outlook.lastObservedDate,
          },
        },
        contactRecordCount: entity.contactEvidence.recordCount,
        calendarOrganizerCount: entity.calendarEvidence.organizerCount,
        calendarAttendeeCount: entity.calendarEvidence.attendeeCount,
        signatureEnvelopeMatchCount: entity.signatureEvidence.senderEnvelopeMatchCount,
        riskSignals: entity.riskSignals,
      })),
      accepted: false,
    });
  }
  const membershipCounts = new Map<string, number>();
  for (const candidate of candidates) {
    for (const member of candidate.memberMailboxIds) {
      membershipCounts.set(member, (membershipCounts.get(member) ?? 0) + 1);
    }
  }
  for (const candidate of candidates) {
    if (candidate.memberMailboxIds.some((member) => (membershipCounts.get(member) ?? 0) > 1)) {
      candidate.cautionFlags = sortedUnique([
        ...candidate.cautionFlags,
        'mailbox-in-multiple-candidates',
      ]);
    }
  }
  for (const row of evidenceRows as Array<{ memberMailboxIds: [string, string]; cautionFlags: string[] }>) {
    if (row.memberMailboxIds.some((member) => (membershipCounts.get(member) ?? 0) > 1)) {
      row.cautionFlags = sortedUnique([...row.cautionFlags, 'mailbox-in-multiple-candidates']);
    }
  }
  candidates.sort((left, right) => compareText(left.candidateId, right.candidateId));
  (evidenceRows as Array<{ candidateId: string }>).sort((left, right) =>
    compareText(left.candidateId, right.candidateId));
  const candidateFile: PersonResolutionCandidateFile = {
    version: 2,
    bounded: true,
    containsAllMailboxIdentities: false,
    containsFullPrivateLookup: false,
    containsAllMessages: false,
    containsFullBodies: false,
    containsAttachmentBytes: false,
    containsFullContacts: false,
    containsFullCalendar: false,
    selectionRules: [
      'Pairwise candidates only; no transitive closure.',
      'Only an existing explicit private human map or exact same-record Contact co-membership may form a candidate.',
      'Exact display name, name tokens, name frequency or stability, timeline, folder, and label evidence are corroborating-only.',
      'Signature, phone, fax, Calendar, thread, and general activity evidence are corroborating-only.',
      'No corroborating-only evidence type, alone or in combination, enters the human decision queue.',
    ],
    rowCountsBySection: { candidates: candidates.length, candidateEvidence: evidenceRows.length },
    truncatedSections: [],
    candidateCount: candidates.length,
    candidateCap: CANDIDATE_CAP,
    candidateFormingRuleVersion: CANDIDATE_FORMING_RULE_VERSION,
    candidates,
  };
  await atomicPrivateJson(paths.candidates, candidateFile);
  await atomicPrivateGzipRows(paths.candidateEvidence, evidenceRows);
  const aliasSignals = await buildDisplayNameAliasSignals({ paths });
  await generateDisplayNameAliasSignalsReport({ paths });
  const afterMetrics = candidateAuditMetrics(candidates, entities);
  const auditReasons: string[] = [];
  if (afterMetrics.candidatesWithoutIndependentCandidateFormingEvidence > 0) {
    auditReasons.push('after-candidate-without-independent-forming-evidence');
  }
  if (candidates.some((candidate) => candidate.evidenceReasons.some((reason) =>
    CORROBORATING_ONLY_REASON_TYPES.has(reason.type) && reason.tier !== 'corroborating-only'))) {
    auditReasons.push('corroborating-evidence-tier-mismatch');
  }
  if (candidates.some((candidate) => candidate.memberMailboxIds.some((id) =>
    byId.get(id)?.authoritativeSelf === true))) {
    auditReasons.push('self-mailbox-in-after-candidate');
  }
  const audit = {
    version: 1,
    candidateFormingRuleVersion: CANDIDATE_FORMING_RULE_VERSION,
    before: beforeMetrics,
    after: afterMetrics,
    prohibitedCorroboratingOnlyEvidenceTypes: [...CORROBORATING_ONLY_REASON_TYPES].sort(),
    afterStateCorroboratingOnlyCandidateCount:
      afterMetrics.candidatesWithoutIndependentCandidateFormingEvidence,
    explicitlyConfirmsNoAfterCandidateFormedOnlyByNameTimelineContextFrequencySignaturePhoneFaxCalendarOrThread:
      afterMetrics.candidatesWithoutIndependentCandidateFormingEvidence === 0,
    displayNameAliasSignalGroupCount: Number(aliasSignals.signalGroupCount),
    passed: auditReasons.length === 0,
    reasonCodes: sortedUnique(auditReasons),
  };
  await atomicPrivateJson(paths.candidateInflationAudit, audit);
  if (!audit.passed) {
    throw new Error(`phase5b-candidate-inflation-audit-failed:${audit.reasonCodes.join(',')}`);
  }
  const byDisposition = Object.fromEntries([
    'likely-same-person',
    'likely-distinct',
    'service-or-organization',
    'shared-or-role-mailbox',
    'insufficient-evidence',
  ].map((value) => [
    value,
    candidates.filter((candidate) => candidate.suggestedReviewDisposition === value).length,
  ]));
  const byTier = Object.fromEntries([
    'authoritative',
    'candidate-forming',
    'corroborating-only',
  ].map((value) => [
    value,
    candidates.filter((candidate) => candidate.evidenceStrengthTier === value).length,
  ]));
  return {
    candidateCount: candidates.length,
    byDisposition,
    byTier,
    contradictionCount: candidates.filter((candidate) => candidate.contradictions.length > 0).length,
    cautionCount: candidates.filter((candidate) => candidate.cautionFlags.length > 0).length,
    aliasSignalGroupCount: Number(aliasSignals.signalGroupCount),
    inflationAuditPassed: true,
  };
}

export async function reconcilePersonResolution(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const [entities, candidateFile, evidenceRows, inflationAudit, aliasSignals, mailboxSummary] =
    await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readNdjson<{
      candidateId: string;
      memberMailboxIds: string[];
      evidenceReasons: PersonResolutionCandidate['evidenceReasons'];
      accepted: boolean;
      cautionFlags: string[];
    }>(paths.candidateEvidence, true),
    readJson<{ passed: boolean }>(paths.candidateInflationAudit),
    readJson<{
      groups: Array<{ candidateDecisionRequired: boolean }>;
      candidateDecisionRequired: boolean;
      influencesMergedPersonTotals: boolean;
    }>(paths.displayNameAliasSignals),
    readJson<Record<string, unknown>>(paths.mailboxSummary),
  ]);
  const reasons: string[] = [];
  if (mailboxSummary.reconciliation === undefined
    || (mailboxSummary.reconciliation as Record<string, unknown>).passed !== true) {
    reasons.push('mailbox-summary-reconciliation-failed');
  }
  if (!inflationAudit.passed) reasons.push('candidate-inflation-audit-failed');
  if (candidateFile.candidateFormingRuleVersion !== CANDIDATE_FORMING_RULE_VERSION) {
    reasons.push('candidate-forming-rule-version-mismatch');
  }
  const entityIds = new Set(entities.map((entity) => entity.mailboxId));
  if (entityIds.size !== entities.length) reasons.push('duplicate-mailbox-id');
  if (new Set(entities.map((entity) => entity.normalizedAddress)).size !== entities.length) {
    reasons.push('duplicate-normalized-address');
  }
  if (entities.some((entity) => mailboxId(entity.normalizedAddress) !== entity.mailboxId)) {
    reasons.push('unstable-mailbox-id');
  }
  const candidateIds = new Set(candidateFile.candidates.map((candidate) => candidate.candidateId));
  if (candidateIds.size !== candidateFile.candidates.length) reasons.push('duplicate-candidate-id');
  for (const candidate of candidateFile.candidates) {
    if ((candidate as { accepted: unknown }).accepted !== false) {
      reasons.push('candidate-accepted-before-human-review');
    }
    if (candidate.memberMailboxIds.some((id) => !entityIds.has(id))) {
      reasons.push('candidate-mailbox-reference-missing');
    }
    if (candidate.memberMailboxIds.some((id) => entities.find((entity) => entity.mailboxId === id)?.authoritativeSelf)) {
      reasons.push('self-mailbox-proposed-as-person-candidate');
    }
    if (!candidate.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))) {
      reasons.push('candidate-without-independent-forming-evidence');
    }
    if (candidate.evidenceReasons.some((reason) =>
      CORROBORATING_ONLY_REASON_TYPES.has(reason.type) && reason.tier !== 'corroborating-only')) {
      reasons.push('candidate-corroborating-tier-mismatch');
    }
  }
  for (const row of evidenceRows) {
    if (!candidateIds.has(row.candidateId)) reasons.push('candidate-evidence-reference-missing');
    if (row.memberMailboxIds.some((id) => !entityIds.has(id))) {
      reasons.push('candidate-evidence-mailbox-reference-missing');
    }
    if (row.accepted) reasons.push('candidate-evidence-accepted');
    if (!row.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))) {
      reasons.push('candidate-evidence-without-independent-forming-evidence');
    }
  }
  if (aliasSignals.candidateDecisionRequired) {
    reasons.push('alias-signals-require-candidate-decisions');
  }
  if (aliasSignals.influencesMergedPersonTotals) {
    reasons.push('alias-signals-influence-merged-person-totals');
  }
  if (aliasSignals.groups.some((group) => group.candidateDecisionRequired)) {
    reasons.push('alias-signal-group-requires-candidate-decision');
  }
  const memberships = new Map<string, number>();
  for (const candidate of candidateFile.candidates) {
    for (const member of candidate.memberMailboxIds) {
      memberships.set(member, (memberships.get(member) ?? 0) + 1);
    }
  }
  for (const candidate of candidateFile.candidates) {
    const conflict = candidate.memberMailboxIds.some((member) => (memberships.get(member) ?? 0) > 1);
    if (conflict && !candidate.cautionFlags.includes('mailbox-in-multiple-candidates')) {
      reasons.push('multi-candidate-mailbox-conflict-not-visible');
    }
  }
  if (await pathExists(paths.acceptedPhase5BPersonMap)) {
    reasons.push('accepted-phase5b-person-map-already-exists');
  }
  const reconciliation = {
    version: 2,
    passed: reasons.length === 0,
    reasonCodes: sortedUnique(reasons),
    mailboxEntityCount: entities.length,
    candidateCount: candidateFile.candidates.length,
    candidateEvidenceRowCount: evidenceRows.length,
    uniqueMailboxIdCount: entityIds.size,
    uniqueCandidateIdCount: candidateIds.size,
    authoritativeSelfCandidateCount: candidateFile.candidates.filter((candidate) =>
      candidate.memberMailboxIds.some((id) =>
        entities.find((entity) => entity.mailboxId === id)?.authoritativeSelf === true)).length,
    acceptedCrossAddressPersonMapCreated: false,
    pendingCandidatesInfluenceMergedPersonTotals: false,
    displayNameAliasSignalsInfluenceMergedPersonTotals: false,
    decisionCandidatesUseIndependentCandidateFormingEvidence:
      candidateFile.candidates.every((candidate) => candidate.evidenceReasons.some((reason) =>
        INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))),
    nameOnlyDecisionCandidateCount: candidateFile.candidates.filter((candidate) =>
      !candidate.evidenceReasons.some((reason) =>
        INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))).length,
    aliasSignalGroupCount: aliasSignals.groups.length,
    canonicalConversationGraphCreated: false,
    sourceSpecificTotalsRemainSeparate: true,
    nameOnlyObservationsConvertedToMailboxEntities: false,
    sourceArchivesReopened: false,
    attachmentBinaryAccessed: false,
  };
  await atomicPrivateJson(paths.reconciliation, reconciliation);
  if (!reconciliation.passed) {
    throw new Error(`phase5b-person-resolution-reconciliation-failed:${reconciliation.reasonCodes.join(',')}`);
  }
  return reconciliation;
}

const escapeHtml = (value: unknown): string => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');
function bestPrivateLabel(entity: MailboxEntity): string {
  const names = [
    ...entity.sources.gmail.displayNameVariants,
    ...entity.sources.outlook.displayNameVariants,
  ].sort((left, right) => right.count - left.count || compareText(left.value, right.value));
  return `${names[0]?.value ?? 'No display name'} | ${entity.normalizedAddress}`;
}
function privateRevealScript(payload: Array<{ id: string; value: string }>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `<script>
const decodeBase64Utf8=(value)=>{const bytes=Uint8Array.from(atob(value),(character)=>character.charCodeAt(0));return new TextDecoder('utf-8',{fatal:true}).decode(bytes)};
const revealRows=JSON.parse(decodeBase64Utf8('${encoded}'));
const revealMap=new Map(revealRows.map((row)=>[row.id,row.value]));
const root=document.documentElement;
const render=(revealed)=>{root.dataset.privateRevealed=String(revealed);for(const element of document.querySelectorAll('[data-mailbox-id]')){const id=element.getAttribute('data-mailbox-id');element.textContent=revealed?(revealMap.get(id)||id):id;}};
document.getElementById('reveal')?.addEventListener('click',()=>render(true));
document.getElementById('hide')?.addEventListener('click',()=>render(false));
render(false);
</script>`;
}
function htmlShell(title: string, body: string, script: string): string {
  return `<!doctype html>
<html lang="en" data-private-revealed="false">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'">
<title>${escapeHtml(title)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:1180px;margin:0 auto;padding:2rem;background:#f5f3ee;color:#1f2933}
h1,h2{line-height:1.2}.warning{border-left:5px solid #9b2c2c;background:#fff5f5;padding:1rem}.controls{position:sticky;top:0;background:#f5f3ee;padding:.75rem 0}
button{padding:.55rem .8rem;margin-right:.5rem}table{width:100%;border-collapse:collapse;background:white;margin:1rem 0 2rem}
th,td{text-align:left;vertical-align:top;border:1px solid #d8d2c4;padding:.55rem}th{background:#ece7dc}
code{overflow-wrap:anywhere}.flag{display:inline-block;margin:.1rem;padding:.15rem .35rem;background:#ece7dc;border-radius:.25rem}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="warning"><strong>Private local report.</strong> Mailbox labels are masked on every initial load. This report cannot write decisions and no candidate is accepted.</p>
<div class="controls"><button id="reveal" type="button">Reveal private mailbox labels locally</button><button id="hide" type="button">Mask labels</button></div>
${body}
${script}
</body>
</html>`;
}

export async function generateDisplayNameAliasSignalsReport(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<{ signalGroupRows: number; outputPath: string }> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const [entities, artifact] = await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<{ groups: DisplayNameAliasSignalGroup[]; signalGroupCount: number }>(
      paths.displayNameAliasSignals,
    ),
  ]);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const renderedIds = sortedUnique(artifact.groups.flatMap((group) => group.memberMailboxIds));
  const reveal = renderedIds.map((id) => {
    const entity = byId.get(id);
    if (!entity) throw new Error('phase5b-alias-report-mailbox-reference-missing');
    return { id, value: bestPrivateLabel(entity) };
  });
  const tableRows = artifact.groups.map((group) => `<tr>
<td><code>${escapeHtml(group.signalGroupId)}</code></td>
<td>${group.memberMailboxIds.map((id) =>
    `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td>
<td>${String(group.mailboxCount)}</td>
<td>${escapeHtml(group.suggestedSignalStatus)}</td>
<td>${String(group.totalMessageAppearances)}</td>
<td>${String(group.timelineOverlap.overlappingMailboxPairCount)}</td>
<td>${String(group.sharedUserCreatedContextCount)}</td>
<td>${group.riskFlags.map((value) =>
    `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>${String(group.independentContactCoMembershipExists)}</td>
<td>false</td>
</tr>`).join('\n');
  const body = `
<h2>Display-name alias signals are not decisions</h2>
<p>Same-name mailbox observations are grouped into connected components. They are not expanded into pairwise cliques, do not enter the human decision queue, and never affect merged totals.</p>
<p>Bounded signal groups: ${String(artifact.signalGroupCount)}.</p>
<table>
<thead><tr><th>Signal group</th><th>Mailboxes</th><th>Count</th><th>Status</th><th>Appearances</th><th>Overlapping pairs</th><th>Shared contexts</th><th>Risks</th><th>Contact co-membership</th><th>Decision required</th></tr></thead>
<tbody>${tableRows}</tbody>
</table>`;
  await atomicPrivateText(
    paths.displayNameAliasSignalsReport,
    htmlShell('Phase 5B.1 display-name alias signals', body, privateRevealScript(reveal)),
  );
  return { signalGroupRows: artifact.groups.length, outputPath: paths.displayNameAliasSignalsReport };
}

export async function generatePersonResolutionReviewReport(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<{ candidateRows: number; outputPath: string }> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const [entities, candidateFile, reconciliation, aliasSignals, inflationAudit] = await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<Record<string, unknown>>(paths.reconciliation),
    readJson<{ groups: DisplayNameAliasSignalGroup[]; signalGroupCount: number }>(
      paths.displayNameAliasSignals,
    ),
    readJson<{ passed: boolean; candidateFormingRuleVersion: string }>(
      paths.candidateInflationAudit,
    ),
  ]);
  if (reconciliation.passed !== true || !inflationAudit.passed) {
    throw new Error('phase5b-report-reconciliation-not-passed');
  }
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const rows = candidateFile.candidates.slice(0, REPORT_CANDIDATE_CAP);
  const renderedIds = new Set([
    ...rows.flatMap((candidate) => candidate.memberMailboxIds),
    ...aliasSignals.groups.flatMap((group) => group.memberMailboxIds),
  ]);
  const reveal = [...renderedIds].map((id) => {
    const entity = byId.get(id);
    if (!entity) throw new Error('phase5b-report-mailbox-reference-missing');
    return { id, value: bestPrivateLabel(entity) };
  }).sort((left, right) => compareText(left.id, right.id));
  const tableRows = rows.map((candidate) => `<tr>
<td><code>${escapeHtml(candidate.candidateId)}</code></td>
<td>${candidate.memberMailboxIds.map((id) => `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td>
<td>${escapeHtml(candidate.evidenceStrengthTier)}</td>
<td>${candidate.evidenceReasons.map((row) => `<span class="flag">${escapeHtml(row.type)} (${String(row.count)})</span>`).join(' ') || 'None'}</td>
<td>${candidate.contradictions.map((value) => `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>${candidate.cautionFlags.map((value) => `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>${escapeHtml(candidate.suggestedReviewDisposition)}</td>
<td>false</td>
</tr>`).join('\n');
  const aliasRows = aliasSignals.groups.map((group) => `<tr>
<td><code>${escapeHtml(group.signalGroupId)}</code></td>
<td>${group.memberMailboxIds.map((id) =>
    `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td>
<td>${String(group.mailboxCount)}</td>
<td>${escapeHtml(group.suggestedSignalStatus)}</td>
<td>${group.riskFlags.map((value) =>
    `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>false</td>
</tr>`).join('\n');
  const serviceCandidateCount = rows.filter((candidate) =>
    candidate.cautionFlags.includes('service-or-organization-risk')
    || candidate.cautionFlags.includes('shared-or-role-mailbox-risk')).length;
  const serviceAliasCount = aliasSignals.groups.filter((group) =>
    group.riskFlags.includes('service-or-organization-risk')
    || group.riskFlags.includes('shared-or-role-mailbox-risk')).length;
  const body = `
<h2>1. Independent decision candidates</h2>
<p>Candidate-forming rule: <code>${escapeHtml(inflationAudit.candidateFormingRuleVersion)}</code>. Only an existing explicit private human map or same-record Contact co-membership can form a row. Exact display names, timelines, folders, labels, frequency, signatures, phones, fax, Calendar, threads, and general activity are corroborating-only.</p>
<p>Decision candidates: ${String(candidateFile.candidateCount)}. Rendered: ${String(rows.length)}. Every candidate remains unaccepted.</p>
<table>
<thead><tr><th>Candidate</th><th>Mailbox members</th><th>Tier</th><th>Reasons</th><th>Contradictions</th><th>Cautions</th><th>Suggested review</th><th>Accepted</th></tr></thead>
<tbody>${tableRows}</tbody>
</table>
<h2>2. Display-name alias signal groups</h2>
<p>These ${String(aliasSignals.signalGroupCount)} bounded connected components preserve possible fragmentation signals without creating pairwise decision rows.</p>
<table>
<thead><tr><th>Signal group</th><th>Mailboxes</th><th>Count</th><th>Status</th><th>Risks</th><th>Decision required</th></tr></thead>
<tbody>${aliasRows}</tbody>
</table>
<h2>3. Service and organization risks</h2>
<p>Risk-marked independent candidates: ${String(serviceCandidateCount)}. Risk-marked alias groups: ${String(serviceAliasCount)}. Service, organization, shared, role, sender-mismatch, footer, household, and source-uncertainty cautions remain visible.</p>
<h2>4. Unresolved fragmentation</h2>
<p>Distinct mailbox IDs may still represent one natural person. Alias signals remain unresolved and influence no person totals.</p>
<h2>5. What mailbox-first analysis may safely do</h2>
<p>It may answer source-separated mailbox appearance, direction, duration, folder, label, and deterministic inactivity questions while retaining fragmentation warnings. Exact mailbox equality is the default cross-source alignment.</p>
<h2>6. What still requires person-level review</h2>
<p>Cross-address natural-person totals and any person-level interpretation require explicit human decisions and a separate future application workflow. <strong>Signature confidence is span-detection confidence only.</strong></p>`;
  await atomicPrivateText(
    paths.reviewReport,
    htmlShell('Phase 5B person-resolution candidate review', body, privateRevealScript(reveal)),
  );
  return { candidateRows: rows.length, outputPath: paths.reviewReport };
}

const monthIndex = (value: string): number =>
  Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
function observedSpanMonths(entity: MailboxEntity): number {
  if (!entity.firstObservedDate || !entity.lastObservedDate) return 0;
  return monthIndex(entity.lastObservedDate.slice(0, 7))
    - monthIndex(entity.firstObservedDate.slice(0, 7)) + 1;
}
function reciprocalVolume(entity: MailboxEntity, source: Phase5BSource): number {
  const counts = entity.sources[source].directionCounts;
  return counts.sent + counts.received === 0
    ? 0
    : (2 * counts.sent * counts.received) / (counts.sent + counts.received);
}
function qualifiesReciprocal(entity: MailboxEntity, source: Phase5BSource): boolean {
  const evidence = entity.sources[source];
  return evidence.messageAppearances >= 10
    && evidence.activeMonths.length >= 3
    && evidence.directionCounts.sent >= 2
    && evidence.directionCounts.received >= 2;
}
type ArchaeologyEnriched = {
  lostContactCandidates?: Array<{
    key?: string;
    candidateClass?: string;
    monthsSinceLastObservation?: number;
    score?: number;
  }>;
};

export async function buildCorrespondentAtlasPreview(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const [entities, candidateFile, archaeology, aliasSignals] = await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<ArchaeologyEnriched>(paths.archaeologyEnriched),
    readJson<{ groups: DisplayNameAliasSignalGroup[] }>(paths.displayNameAliasSignals),
  ]);
  const external = entities.filter((entity) => !entity.authoritativeSelf);
  const compact = (entity: MailboxEntity, source: Phase5BSource): Record<string, unknown> => ({
    mailboxId: entity.mailboxId,
    sourcePresence: entity.sourcePresence,
    source,
    messageAppearances: entity.sources[source].messageAppearances,
    directionCounts: entity.sources[source].directionCounts,
    activeMonthCount: entity.sources[source].activeMonths.length,
    firstObservedDate: entity.sources[source].firstObservedDate,
    lastObservedDate: entity.sources[source].lastObservedDate,
  });
  const reciprocalFor = (source: Phase5BSource): Array<Record<string, unknown>> =>
    external.filter((entity) => qualifiesReciprocal(entity, source))
      .sort((left, right) => reciprocalVolume(right, source) - reciprocalVolume(left, source)
        || right.sources[source].messageAppearances - left.sources[source].messageAppearances
        || compareText(left.mailboxId, right.mailboxId))
      .slice(0, ATLAS_SECTION_CAP)
      .map((entity) => ({
        ...compact(entity, source),
        reciprocalVolumeScore: reciprocalVolume(entity, source),
      }));
  const reciprocal: Record<Phase5BSource, Array<Record<string, unknown>>> = {
    gmail: reciprocalFor('gmail'),
    outlook: reciprocalFor('outlook'),
  };
  const longestFor = (source: Phase5BSource): Array<Record<string, unknown>> =>
    external.filter((entity) => entity.sources[source].present)
      .sort((left, right) => observedSpanMonths(right) - observedSpanMonths(left)
        || right.sources[source].messageAppearances - left.sources[source].messageAppearances
        || compareText(left.mailboxId, right.mailboxId))
      .slice(0, ATLAS_SECTION_CAP)
      .map((entity) => ({
        ...compact(entity, source),
        observedSpanMonths: observedSpanMonths(entity),
      }));
  const longestRunning: Record<Phase5BSource, Array<Record<string, unknown>>> = {
    gmail: longestFor('gmail'),
    outlook: longestFor('outlook'),
  };
  const friends = external.map((entity) => {
    const appearances = entity.sources.outlook.folderOrLabelEvidence
      .filter((row) => basename(row.value).toLocaleLowerCase('en-US') === 'friends')
      .reduce((sum, row) => sum + row.count, 0);
    return { entity, appearances };
  }).filter((row) => row.appearances > 0)
    .sort((left, right) => right.appearances - left.appearances
      || compareText(left.entity.mailboxId, right.entity.mailboxId))
    .slice(0, ATLAS_SECTION_CAP)
    .map((row) => ({
      mailboxId: row.entity.mailboxId,
      friendsFolderAppearanceCount: row.appearances,
      sourcePresence: row.entity.sourcePresence,
      outlook: compact(row.entity, 'outlook'),
    }));
  const byAddress = new Map(entities.map((entity) => [entity.normalizedAddress, entity]));
  const lostContacts = (archaeology.lostContactCandidates ?? []).map((row) => {
    const address = normalizeAddress(row.key);
    const entity = address ? byAddress.get(address) : undefined;
    return entity && !entity.authoritativeSelf ? {
      mailboxId: entity.mailboxId,
      candidateClass: row.candidateClass,
      monthsSinceLastObservation: row.monthsSinceLastObservation,
      score: row.score,
      sourcePresence: entity.sourcePresence,
      gmail: compact(entity, 'gmail'),
      outlook: compact(entity, 'outlook'),
    } : undefined;
  }).filter((row): row is NonNullable<typeof row> => row !== undefined)
    .slice(0, ATLAS_SECTION_CAP);
  const multiContext = external.map((entity) => {
    const folders = new Set(entity.sources.outlook.folderOrLabelEvidence
      .map((row) => row.value)
      .filter((value) => !SYSTEM_LABELS.has(basename(value).trim().toLocaleLowerCase('en-US'))));
    const labels = new Set(entity.sources.gmail.folderOrLabelEvidence
      .map((row) => row.value)
      .filter((value) => !SYSTEM_LABELS.has(value.trim().toLocaleLowerCase('en-US'))));
    return { entity, folderCount: folders.size, labelCount: labels.size };
  }).filter((row) => row.folderCount + row.labelCount >= 2)
    .sort((left, right) => right.folderCount + right.labelCount - left.folderCount - left.labelCount
      || compareText(left.entity.mailboxId, right.entity.mailboxId))
    .slice(0, ATLAS_SECTION_CAP)
    .map((row) => ({
      mailboxId: row.entity.mailboxId,
      sourcePresence: row.entity.sourcePresence,
      distinctUserFolderCount: row.folderCount,
      distinctGmailLabelCount: row.labelCount,
    }));
  const independentCandidates = [...candidateFile.candidates]
    .sort((left, right) => tierRank[right.evidenceStrengthTier] - tierRank[left.evidenceStrengthTier]
      || right.evidenceReasons.length - left.evidenceReasons.length
      || compareText(left.candidateId, right.candidateId))
    .slice(0, ATLAS_SECTION_CAP)
    .map((candidate) => ({
      candidateId: candidate.candidateId,
      memberMailboxIds: candidate.memberMailboxIds,
      evidenceStrengthTier: candidate.evidenceStrengthTier,
      suggestedReviewDisposition: candidate.suggestedReviewDisposition,
      accepted: false,
    }));
  const aliasSignalGroups = aliasSignals.groups.slice(0, ATLAS_SECTION_CAP).map((group) => ({
    signalGroupId: group.signalGroupId,
    memberMailboxIds: group.memberMailboxIds,
    mailboxCount: group.mailboxCount,
    suggestedSignalStatus: group.suggestedSignalStatus,
    independentContactCoMembershipExists: group.independentContactCoMembershipExists,
    riskFlags: group.riskFlags,
    candidateDecisionRequired: false,
  }));
  const contamination = external.filter((entity) =>
    entity.riskSignals.serviceOrOrganization || entity.riskSignals.sharedOrRoleMailbox)
    .sort((left, right) =>
      right.sources.gmail.messageAppearances + right.sources.outlook.messageAppearances
      - left.sources.gmail.messageAppearances - left.sources.outlook.messageAppearances
      || compareText(left.mailboxId, right.mailboxId))
    .slice(0, ATLAS_SECTION_CAP)
    .map((entity) => ({
      mailboxId: entity.mailboxId,
      sourcePresence: entity.sourcePresence,
      riskSignals: entity.riskSignals,
      gmail: compact(entity, 'gmail'),
      outlook: compact(entity, 'outlook'),
    }));
  const sectionMailboxIds = new Set<string>();
  const collectIds = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const row of value) collectIds(row);
    } else if (typeof value === 'object' && value !== null) {
      const record = value as Record<string, unknown>;
      if (typeof record.mailboxId === 'string') sectionMailboxIds.add(record.mailboxId);
      if (Array.isArray(record.memberMailboxIds)) {
        for (const id of record.memberMailboxIds) if (typeof id === 'string') sectionMailboxIds.add(id);
      }
      for (const nested of Object.values(record)) collectIds(nested);
    }
  };
  for (const value of [
    reciprocal,
    longestRunning,
    friends,
    lostContacts,
    multiContext,
    independentCandidates,
    aliasSignalGroups,
    contamination,
  ]) collectIds(value);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const privateLookup = [...sectionMailboxIds].sort(compareText).map((id) => {
    const entity = byId.get(id);
    if (!entity) throw new Error('phase5b-atlas-mailbox-reference-missing');
    return { mailboxId: id, displayLabel: bestPrivateLabel(entity) };
  });
  const atlas = {
    version: 1,
    bounded: true,
    containsAllMailboxIdentities: false,
    containsFullPrivateLookup: false,
    containsAllMessages: false,
    containsFullBodies: false,
    containsAttachmentBytes: false,
    containsFullContacts: false,
    containsFullCalendar: false,
    selectionRules: [
      `Each ranked section is capped at ${String(ATLAS_SECTION_CAP)} rows.`,
      'Reciprocal rankings require at least 10 appearances, three active months, two sent, and two received within one source.',
      'Gmail and Outlook counts remain separate.',
      'Pending person candidates never contribute merged person totals.',
      'Display-name alias signal groups never contribute merged person totals.',
    ],
    rowCountsBySection: {
      sustainedReciprocalGmail: reciprocal.gmail.length,
      sustainedReciprocalOutlook: reciprocal.outlook.length,
      longestRunningGmail: longestRunning.gmail.length,
      longestRunningOutlook: longestRunning.outlook.length,
      friendsFolder: friends.length,
      lostContactMailboxCandidates: lostContacts.length,
      multiContextMailboxes: multiContext.length,
      independentDecisionCandidates: independentCandidates.length,
      displayNameAliasSignalGroups: aliasSignalGroups.length,
      serviceOrOrganizationContamination: contamination.length,
      privateLookup: privateLookup.length,
    },
    truncatedSections: [],
    sourceSeparationRule: 'Gmail and Outlook counts remain separate; no canonical merged total is calculated.',
    mailboxEntityIsNaturalPerson: false,
    pendingCandidatesUsedAsAcceptedPeople: false,
    sections: {
      highestSustainedReciprocalMailboxRelationships: reciprocal,
      longestRunningMailboxRelationships: longestRunning,
      friendsFolderCorrespondents: friends,
      lostContactMailboxCandidates: lostContacts,
      mailboxesAcrossMultipleUserFoldersOrGmailLabels: multiContext,
      independentDecisionCandidates: independentCandidates,
      unresolvedDisplayNameAliasSignalGroups: aliasSignalGroups,
      likelyServiceOrOrganizationContamination: contamination,
      whatWeCanAnswerNowAndWhatRequiresPersonResolution: {
        canAnswerNow: [
          'source-separated mailbox appearance and direction counts',
          'mailbox-level duration, folder, label, and deterministic inactivity observations',
          'bounded candidate evidence and visible cautions',
        ],
        stillRequiresPersonResolution: [
          'cross-address natural-person totals',
          'person-level relationship interpretation',
          'any claim of friendship, closeness, motivation, or current contactability',
        ],
      },
    },
    boundedPrivateLookup: privateLookup,
    reconciliation: {
      sourceCountsKeptSeparate: true,
      acceptedCandidateCount: 0,
      aliasSignalsInfluenceMergedPersonTotals: false,
      canonicalConversationGraphCreated: false,
      passed: true,
    },
  };
  await atomicPrivateJson(paths.atlasPreview, atlas);
  return atlas;
}

export async function generateCorrespondentAtlasPreviewReport(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<{ sectionCount: number; outputPath: string }> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const atlas = await readJson<{
    rowCountsBySection: Record<string, number>;
    sections: Record<string, unknown>;
    boundedPrivateLookup: Array<{ mailboxId: string; displayLabel: string }>;
  }>(paths.atlasPreview);
  const renderValue = (value: unknown): string => {
    if (Array.isArray(value)) {
      if (value.length === 0) return '<p>None in the bounded selection.</p>';
      return `<table><tbody>${value.map((row) => {
        const record = row as Record<string, unknown>;
        const ids = typeof record.mailboxId === 'string'
          ? [record.mailboxId]
          : Array.isArray(record.memberMailboxIds)
            ? record.memberMailboxIds.filter((id): id is string => typeof id === 'string')
            : [];
        return `<tr><td>${ids.map((id) => `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td><td><code>${escapeHtml(JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'mailboxId' && key !== 'memberMailboxIds'))))}</code></td></tr>`;
      }).join('')}</tbody></table>`;
    }
    return `<p>${escapeHtml(JSON.stringify(value))}</p>`;
  };
  const body = Object.entries(atlas.sections).map(([name, value]) =>
    `<h2>${escapeHtml(name.replaceAll(/([A-Z])/gu, ' $1'))}</h2>${typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.entries(value as Record<string, unknown>).map(([sub, rows]) =>
        `<h3>${escapeHtml(sub)}</h3>${renderValue(rows)}`).join('')
      : renderValue(value)}`).join('');
  const reveal = atlas.boundedPrivateLookup.map((row) => ({ id: row.mailboxId, value: row.displayLabel }));
  await atomicPrivateText(
    paths.atlasReport,
    htmlShell('Phase 5B mailbox-level correspondent atlas preview', body, privateRevealScript(reveal)),
  );
  return { sectionCount: Object.keys(atlas.sections).length, outputPath: paths.atlasReport };
}

export type PersonResolutionDecisionTemplate = {
  schemaVersion: 1;
  createdAt: string;
  sourceBindings: Record<string, { path: string; sha256: string }>;
  currentEvidenceFingerprint: { algorithm: 'sha256'; sha256: string };
  allowedDecisionValues: readonly string[];
  warning: string;
  acceptedCrossAddressMapCreated: false;
  decisions: Array<{
    candidateId: string;
    memberMailboxIds: [string, string];
    decision: (typeof PERSON_DECISIONS)[number];
    evidenceReviewed: boolean;
    reviewerNote: string;
    decidedAt: string | null;
  }>;
};

export async function supersedeUntouchedPersonResolutionDecisions(options: {
  paths?: Partial<Phase5BPaths>;
  now?: Date;
  expectedOriginalSha256?: string;
  expectedCandidateCount?: number;
} = {}): Promise<{
  supersededTemplatePath: string;
  companionMetadataPath: string;
  originalSha256: string;
  originalCandidateCount: number;
  noHumanDecisionsLost: true;
}> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const expectedHash = options.expectedOriginalSha256 ?? ORIGINAL_UNTOUCHED_DECISION_SHA256;
  const expectedCount = options.expectedCandidateCount ?? 189;
  const now = options.now ?? new Date();
  const originalHash = await sha256File(paths.decisions);
  if (originalHash !== expectedHash) {
    throw new Error('phase5b-decision-supersession-original-sha256-mismatch');
  }
  const template = await readJson<PersonResolutionDecisionTemplate>(paths.decisions);
  if (
    template.decisions.length !== expectedCount
    || template.decisions.some((row) =>
      row.decision !== 'pending'
      || row.evidenceReviewed
      || row.reviewerNote !== ''
      || row.decidedAt !== null)
    || (template as { acceptedCrossAddressMapCreated: boolean }).acceptedCrossAddressMapCreated
  ) {
    throw new Error('phase5b-decision-supersession-human-edits-or-state-mismatch');
  }
  const timestamp = now.toISOString()
    .replaceAll(':', '')
    .replaceAll('-', '')
    .replace(/\.(\d{3})Z$/u, '$1Z');
  await privateDirectory(paths.supersededDecisionsRoot);
  const supersededTemplatePath = join(
    paths.supersededDecisionsRoot,
    `person-resolution.decisions.${timestamp}.json`,
  );
  const companionMetadataPath = join(
    paths.supersededDecisionsRoot,
    `person-resolution.decisions.${timestamp}.metadata.json`,
  );
  if (await pathExists(supersededTemplatePath) || await pathExists(companionMetadataPath)) {
    throw new Error('phase5b-decision-supersession-target-exists');
  }
  await rename(paths.decisions, supersededTemplatePath);
  await chmod(supersededTemplatePath, 0o600);
  const metadata = {
    version: 1,
    reason: 'candidate-forming-rule-correction',
    supersededAt: now.toISOString(),
    supersededTemplatePath,
    originalSha256: originalHash,
    originalCandidateCount: template.decisions.length,
    noHumanDecisionsLost: true,
    replacementArtifactPath: paths.decisions,
    supersededDecisionContentsIncludedInPacket: false,
  };
  await atomicPrivateJsonNoReplace(companionMetadataPath, metadata);
  return {
    supersededTemplatePath,
    companionMetadataPath,
    originalSha256: originalHash,
    originalCandidateCount: template.decisions.length,
    noHumanDecisionsLost: true,
  };
}

export async function preparePersonResolutionDecisions(
  options: { paths?: Partial<Phase5BPaths>; now?: Date } = {},
): Promise<PersonResolutionDecisionTemplate> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const [candidateFile, reconciliation] = await Promise.all([
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<Record<string, unknown>>(paths.reconciliation),
  ]);
  if (reconciliation.passed !== true) throw new Error('phase5b-decision-reconciliation-not-passed');
  if (candidateFile.candidates.some((candidate) =>
    (candidate as { accepted: unknown }).accepted !== false)) {
    throw new Error('phase5b-decision-candidate-already-accepted');
  }
  const bindingPaths = {
    mailboxIndex: paths.mailboxEntities,
    mailboxSummary: paths.mailboxSummary,
    candidateSummary: paths.candidates,
    candidateEvidence: paths.candidateEvidence,
    candidateInflationAudit: paths.candidateInflationAudit,
    displayNameAliasSignals: paths.displayNameAliasSignals,
    identityEvidence: paths.identityEvidence,
    selfConfiguration: paths.identities,
    closeoutCompletion: paths.closeoutCompleted,
    runState: paths.runState,
  };
  const sourceBindings: Record<string, { path: string; sha256: string }> = Object.fromEntries(await Promise.all(
    Object.entries(bindingPaths).map(async ([id, path]) => [
      id,
      { path, sha256: await sha256File(path) },
    ] as const),
  ));
  const fingerprint = sha256Buffer(Buffer.from(JSON.stringify(sourceBindings), 'utf8'));
  const template: PersonResolutionDecisionTemplate = {
    schemaVersion: 1,
    createdAt: (options.now ?? new Date()).toISOString(),
    sourceBindings,
    currentEvidenceFingerprint: { algorithm: 'sha256', sha256: fingerprint },
    allowedDecisionValues: PERSON_DECISIONS,
    warning: PERSON_DECISION_WARNING,
    acceptedCrossAddressMapCreated: false,
    decisions: candidateFile.candidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      memberMailboxIds: candidate.memberMailboxIds,
      decision: 'pending',
      evidenceReviewed: false,
      reviewerNote: '',
      decidedAt: null,
    })),
  };
  await atomicPrivateJsonNoReplace(paths.decisions, template);
  const supersessionNames = (await readdir(paths.supersededDecisionsRoot).catch(() => []))
    .filter((name) => name.endsWith('.metadata.json'))
    .sort(compareText);
  const latestSupersession = supersessionNames.at(-1);
  const supersessionMetadata = latestSupersession
    ? await readJson<Record<string, unknown>>(join(paths.supersededDecisionsRoot, latestSupersession))
    : undefined;
  const metadata = {
    version: 2,
    decisionTemplatePath: paths.decisions,
    decisionTemplateSha256: await sha256File(paths.decisions),
    candidateCount: template.decisions.length,
    pendingDecisionCount: template.decisions.length,
    emptyCandidateQueueValid: template.decisions.length === 0,
    candidateFormingRuleVersion: CANDIDATE_FORMING_RULE_VERSION,
    allowedDecisionValues: template.allowedDecisionValues,
    warning: template.warning,
    sourceBindings: template.sourceBindings,
    humanDecisionContentsIncluded: false,
    reviewerNotesIncluded: false,
    acceptedCrossAddressMapCreated: false,
    ...(supersessionMetadata === undefined ? {} : {
      supersession: {
        reason: supersessionMetadata.reason,
        supersededTemplatePath: supersessionMetadata.supersededTemplatePath,
        originalSha256: supersessionMetadata.originalSha256,
        originalCandidateCount: supersessionMetadata.originalCandidateCount,
        noHumanDecisionsLost: supersessionMetadata.noHumanDecisionsLost,
        replacementArtifactPath: supersessionMetadata.replacementArtifactPath,
      },
    }),
  };
  await atomicPrivateJson(paths.decisionMetadata, metadata);
  return template;
}

export async function validatePersonResolutionDecisionBindings(
  options: { paths?: Partial<Phase5BPaths> } = {},
): Promise<{ passed: boolean; reasonCodes: string[]; pendingCount: number }> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const reasons: string[] = [];
  let pendingCount = 0;
  try {
    const [template, candidateFile] = await Promise.all([
      readJson<PersonResolutionDecisionTemplate>(paths.decisions),
      readJson<PersonResolutionCandidateFile>(paths.candidates),
    ]);
    for (const binding of Object.values(template.sourceBindings)) {
      if (await sha256File(binding.path) !== binding.sha256) reasons.push('decision-binding-stale');
    }
    const fingerprint = sha256Buffer(Buffer.from(JSON.stringify(template.sourceBindings), 'utf8'));
    if (fingerprint !== template.currentEvidenceFingerprint.sha256) {
      reasons.push('decision-fingerprint-mismatch');
    }
    if (JSON.stringify(template.allowedDecisionValues) !== JSON.stringify(PERSON_DECISIONS)) {
      reasons.push('decision-values-mismatch');
    }
    if (template.warning !== PERSON_DECISION_WARNING) reasons.push('decision-warning-mismatch');
    if ((template as { acceptedCrossAddressMapCreated: unknown }).acceptedCrossAddressMapCreated !== false) {
      reasons.push('decision-map-already-created');
    }
    pendingCount = template.decisions.filter((row) => row.decision === 'pending').length;
    if (
      pendingCount !== template.decisions.length
      || template.decisions.some((row) => row.evidenceReviewed || row.reviewerNote || row.decidedAt)
    ) reasons.push('decision-template-not-entirely-pending');
    if (
      template.decisions.length !== candidateFile.candidates.length
      || template.decisions.some((row, index) => {
        const candidate = candidateFile.candidates[index] as PersonResolutionCandidate;
        return row.candidateId !== candidate.candidateId
          || JSON.stringify(row.memberMailboxIds) !== JSON.stringify(candidate.memberMailboxIds);
      })
    ) reasons.push('decision-template-candidate-set-mismatch');
  } catch {
    reasons.push('decision-template-read-failed');
  }
  return { passed: reasons.length === 0, reasonCodes: sortedUnique(reasons), pendingCount };
}

export async function completeMailboxFirstPhase5CGate(
  options: { paths?: Partial<Phase5BPaths>; now?: Date } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPhase5BPaths(), ...options.paths };
  const [
    entryGate,
    entities,
    mailboxSummary,
    candidateFile,
    inflationAudit,
    aliasSignals,
    reconciliation,
  ] = await Promise.all([
    validatePhase5BEntryGate(paths),
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<Record<string, unknown>>(paths.mailboxSummary),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<{ passed: boolean }>(paths.candidateInflationAudit),
    readJson<{
      signalGroupCount: number;
      candidateDecisionRequired: boolean;
      influencesMergedPersonTotals: boolean;
    }>(paths.displayNameAliasSignals),
    readJson<Record<string, unknown>>(paths.reconciliation),
  ]);
  const reasons: string[] = [];
  if (!entryGate.passed) reasons.push(...entryGate.reasonCodes);
  const decisionBinding = await pathExists(paths.decisions)
    ? await validatePersonResolutionDecisionBindings({ paths })
    : undefined;
  if (decisionBinding !== undefined && !decisionBinding.passed) {
    reasons.push(...decisionBinding.reasonCodes);
  }
  if ((mailboxSummary.reconciliation as Record<string, unknown> | undefined)?.passed !== true) {
    reasons.push('mailbox-index-reconciliation-not-passed');
  }
  if (!inflationAudit.passed) reasons.push('candidate-quality-audit-not-passed');
  const candidatesIndependent = candidateFile.candidates.every((candidate) =>
    candidate.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type)));
  if (!candidatesIndependent) reasons.push('decision-candidate-lacks-independent-evidence');
  if (reconciliation.pendingCandidatesInfluenceMergedPersonTotals !== false) {
    reasons.push('pending-candidates-influence-merged-totals');
  }
  if (
    aliasSignals.candidateDecisionRequired
    || aliasSignals.influencesMergedPersonTotals
    || reconciliation.displayNameAliasSignalsInfluenceMergedPersonTotals !== false
  ) reasons.push('alias-signals-influence-decision-or-merged-totals');
  if (
    reconciliation.acceptedCrossAddressPersonMapCreated !== false
    || await pathExists(paths.acceptedPhase5BPersonMap)
  ) reasons.push('accepted-new-cross-address-map-present');
  if (
    mailboxSummary.exactAddressEqualityRule
      !== 'One exact normalized address creates one mailbox entity across sources.'
    || mailboxSummary.naturalPersonClaimedByMailboxEquality !== false
  ) reasons.push('exact-mailbox-equality-boundary-mismatch');
  const selfDigest = (mailboxSummary.sourceDigests as Record<string, string> | undefined)
    ?.selfConfiguration;
  if (!selfDigest || selfDigest !== await sha256File(paths.identities)) {
    reasons.push('authoritative-self-identities-not-current');
  }
  let explicitMappingsCurrent = true;
  if (await pathExists(paths.legacyPersonMap)) {
    const map = await readJson<LegacyPersonMap>(paths.legacyPersonMap);
    const byAddress = new Map(entities.map((entity) => [entity.normalizedAddress, entity]));
    for (const person of map.people) {
      for (const rawAddress of person.addressKeys) {
        const address = normalizeAddress(rawAddress);
        if (!address) continue;
        const entity = byAddress.get(address);
        if (!entity?.authoritativeManualPersonIds.includes(person.personId)) {
          explicitMappingsCurrent = false;
        }
      }
    }
  }
  if (!explicitMappingsCurrent) reasons.push('explicit-private-mappings-not-current');
  if (reconciliation.sourceSpecificTotalsRemainSeparate !== true) {
    reasons.push('source-boundaries-not-preserved');
  }
  if (reconciliation.canonicalConversationGraphCreated !== false) {
    reasons.push('canonical-conversation-graph-present');
  }
  if (
    reconciliation.sourceArchivesReopened !== false
    || reconciliation.attachmentBinaryAccessed !== false
  ) reasons.push('source-archive-or-attachment-access-recorded');
  const passed = reasons.length === 0;
  const completion = {
    version: 1,
    completedAt: (options.now ?? new Date()).toISOString(),
    mailboxFirstPhase5CReady: passed,
    personResolvedPhase5CReady: false,
    correctedCandidateCount: candidateFile.candidateCount,
    pendingCandidateCount: decisionBinding?.pendingCount ?? candidateFile.candidateCount,
    acceptedNewMergeCount: 0,
    aliasSignalGroupCount: aliasSignals.signalGroupCount,
    unresolvedFragmentationWarning:
      'Distinct mailbox entities may still represent one natural person; display-name signals and pending candidates remain excluded from person totals.',
    phase5CStartedAutomatically: false,
    phase5ACloseoutRemainsComplete: entryGate.passed,
    mailboxIndexReconciles:
      (mailboxSummary.reconciliation as Record<string, unknown> | undefined)?.passed === true,
    candidateQualityAuditPasses: inflationAudit.passed,
    decisionCandidatesUseIndependentCandidateFormingEvidence: candidatesIndependent,
    pendingCandidatesExcludedFromMergedTotals:
      reconciliation.pendingCandidatesInfluenceMergedPersonTotals === false,
    aliasSignalGroupsExcludedFromMergedTotals:
      !aliasSignals.influencesMergedPersonTotals,
    acceptedNewCrossAddressMapCreated: false,
    exactMailboxEqualityOnlyDefaultCrossSourceAlignment: true,
    authoritativeSelfIdentitiesRemainCurrent: selfDigest === await sha256File(paths.identities),
    existingExplicitPrivateMappingsRemainAuthoritative: explicitMappingsCurrent,
    sourceBoundariesRemainPreserved: reconciliation.sourceSpecificTotalsRemainSeparate === true,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    reasonCodes: sortedUnique(reasons),
  };
  await atomicPrivateJson(paths.mailboxFirstCompleted, completion);
  const body = `
<h2>Mailbox-first readiness</h2>
<p><strong>mailboxFirstPhase5CReady:</strong> ${String(passed)}</p>
<p><strong>personResolvedPhase5CReady:</strong> false</p>
<p>Corrected candidates: ${String(candidateFile.candidateCount)}. Pending: ${String(decisionBinding?.pendingCount ?? candidateFile.candidateCount)}. Accepted new merges: 0. Alias signal groups: ${String(aliasSignals.signalGroupCount)}.</p>
<h2>Permitted boundary</h2>
<p>A later Phase 5C may answer mailbox-level questions using exact mailbox equality, source-separated counts, existing authoritative self identities, and existing explicit private mappings. It must retain unresolved-fragmentation warnings.</p>
<h2>Still prohibited</h2>
<p>This gate does not accept pending candidates, claim that every mailbox is a unique natural person, create person-resolved totals, or start Phase 5C automatically.</p>
<p>${escapeHtml(completion.unresolvedFragmentationWarning)}</p>`;
  await atomicPrivateText(
    paths.mailboxFirstCompletedReport,
    htmlShell('Phase 5B.1 mailbox-first analysis completion', body, privateRevealScript([])),
  );
  if (!passed) {
    throw new Error(`phase5b-mailbox-first-gate-failed:${sortedUnique(reasons).join(',')}`);
  }
  return completion;
}

export const phase5BDecisionValues = PERSON_DECISIONS;
export const phase5BDecisionWarning = PERSON_DECISION_WARNING;
