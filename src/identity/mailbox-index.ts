import { createHash } from 'node:crypto';
import { classifyDirection, loadSelfAddresses } from '../lib/identity-workflow.js';
import type { MessageDirection } from '../model/correspondent-metadata.js';
import type { MailboxEntity, MailboxSourcePresence, MailSource } from './model.js';
import {
  atomicPrivateGzipRows,
  atomicPrivateJson,
  compareText,
  defaultPersonResolutionPaths,
  directionCounts,
  maxDate,
  minDate,
  normalizeAddress,
  pathExists,
  readJson,
  readNdjson,
  sha256File,
  sortedUnique,
  mailboxId,
  type PersonResolutionPaths,
} from './paths.js';
import {
  addCount,
  exactAddresses,
  observedDate,
  observedMonth,
  recordContexts,
  recordSource,
  sourceFromEvidence,
  type DirectedRecord,
} from './mailbox-records.js';

const SERVICE_TOKENS = /\b(?:admin|alerts?|billing|bot|contact|customer|events?|help|info|legal|marketing|newsletter|no-?reply|notifications?|orders?|privacy|sales|service|support|team|unsubscribe)\b/iu;
const ROLE_TOKENS = /\b(?:committee|group|list|office|operations|relay|role|shared|staff)\b/iu;
type LegacyPersonMap = {
  version: number;
  people: Array<{ personId: string; addressKeys: string[] }>;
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
  sources: Record<MailSource, MutableSourceEvidence>;
  contactRecordIds: Set<string>;
  contactSourceRecordIds: Record<MailSource, Set<string>>;
  contactCoMembers: Set<string>;
  contactDisplayNames: Set<string>;
  contactOrganizationContextCount: number;
  organizerCount: number;
  attendeeCount: number;
  calendarSourceCounts: Record<MailSource, number>;
  signatureAddressObservationCount: number;
  signatureSenderEnvelopeMatchCount: number;
  signatureRiskFlags: Set<string>;
  authoritativeSelf: boolean;
  manualPersonIds: Set<string>;
};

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
function finalizedSource(source: MutableSourceEvidence): MailboxEntity['sources'][MailSource] {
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
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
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
  const messageRowsBySource: Record<MailSource, number> = { gmail: 0, outlook: 0 };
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
  const contactsBySource: Array<[MailSource, string]> = [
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
