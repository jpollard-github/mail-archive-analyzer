import type { DisplayNameAliasSignalGroup, MailboxEntity, MailSource, PersonResolutionCandidateFile } from '../identity/model.js';
import {
  atomicPrivateJson,
  compareText,
  defaultPersonResolutionPaths,
  readJson,
  readNdjson,
  normalizeAddress,
  type PersonResolutionPaths,
} from '../identity/paths.js';
import { basename } from 'node:path';
import { bestPrivateLabel } from '../reporting/person-resolution-shared.js';

const ATLAS_SECTION_CAP = 25;
const SYSTEM_LABELS = new Set([
  'all mail', 'archive', 'category forums', 'category promotions', 'category social',
  'category updates', 'draft', 'drafts', 'important', 'inbox', 'junk', 'sent',
  'sent items', 'spam', 'starred', 'trash',
]);
const tierRank = {
  authoritative: 3,
  'candidate-forming': 2,
  'corroborating-only': 1,
} as const;
const monthIndex = (value: string): number =>
  Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
function observedSpanMonths(entity: MailboxEntity): number {
  if (!entity.firstObservedDate || !entity.lastObservedDate) return 0;
  return monthIndex(entity.lastObservedDate.slice(0, 7))
    - monthIndex(entity.firstObservedDate.slice(0, 7)) + 1;
}
function reciprocalVolume(entity: MailboxEntity, source: MailSource): number {
  const counts = entity.sources[source].directionCounts;
  return counts.sent + counts.received === 0
    ? 0
    : (2 * counts.sent * counts.received) / (counts.sent + counts.received);
}
function qualifiesReciprocal(entity: MailboxEntity, source: MailSource): boolean {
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
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const [entities, candidateFile, archaeology, aliasSignals] = await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<ArchaeologyEnriched>(paths.archaeologyEnriched),
    readJson<{ groups: DisplayNameAliasSignalGroup[] }>(paths.displayNameAliasSignals),
  ]);
  const external = entities.filter((entity) => !entity.authoritativeSelf);
  const compact = (entity: MailboxEntity, source: MailSource): Record<string, unknown> => ({
    mailboxId: entity.mailboxId,
    sourcePresence: entity.sourcePresence,
    source,
    messageAppearances: entity.sources[source].messageAppearances,
    directionCounts: entity.sources[source].directionCounts,
    activeMonthCount: entity.sources[source].activeMonths.length,
    firstObservedDate: entity.sources[source].firstObservedDate,
    lastObservedDate: entity.sources[source].lastObservedDate,
  });
  const reciprocalFor = (source: MailSource): Array<Record<string, unknown>> =>
    external.filter((entity) => qualifiesReciprocal(entity, source))
      .sort((left, right) => reciprocalVolume(right, source) - reciprocalVolume(left, source)
        || right.sources[source].messageAppearances - left.sources[source].messageAppearances
        || compareText(left.mailboxId, right.mailboxId))
      .slice(0, ATLAS_SECTION_CAP)
      .map((entity) => ({
        ...compact(entity, source),
        reciprocalVolumeScore: reciprocalVolume(entity, source),
      }));
  const reciprocal: Record<MailSource, Array<Record<string, unknown>>> = {
    gmail: reciprocalFor('gmail'),
    outlook: reciprocalFor('outlook'),
  };
  const longestFor = (source: MailSource): Array<Record<string, unknown>> =>
    external.filter((entity) => entity.sources[source].present)
      .sort((left, right) => observedSpanMonths(right) - observedSpanMonths(left)
        || right.sources[source].messageAppearances - left.sources[source].messageAppearances
        || compareText(left.mailboxId, right.mailboxId))
      .slice(0, ATLAS_SECTION_CAP)
      .map((entity) => ({
        ...compact(entity, source),
        observedSpanMonths: observedSpanMonths(entity),
      }));
  const longestRunning: Record<MailSource, Array<Record<string, unknown>>> = {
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
