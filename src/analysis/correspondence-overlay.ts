import { createHash } from 'node:crypto';
import type {
  CountedPrivateValue,
  DisplayNameAliasSignalGroup,
  MailboxEntity,
  MailboxSourceEvidence,
  MailSource,
} from '../identity/model.js';
import {
  compareText,
  maxDate,
  minDate,
  sortedUnique,
} from '../identity/paths.js';
import type {
  CorrespondenceRankingName,
  CorrespondenceRankingResults,
  CorrespondenceViewName,
  RankingSelection,
} from './correspondence-rankings.js';
import type {
  CorrespondenceHumanCorrections,
} from './correspondence-review.js';

export type AppliedMerge = {
  reviewItemId: string;
  resultingEntityId: string;
  memberMailboxIds: string[];
  excludedAsServiceOrOrganization: boolean;
};
export type AppliedCorrespondenceOverlay = {
  entities: MailboxEntity[];
  aliasSignalGroups: DisplayNameAliasSignalGroup[];
  originalToReviewedEntityId: Record<string, string>;
  privateLabelOverrides: Record<string, string>;
  applied: {
    reviewItemCount: number;
    decisionCounts: Record<string, number>;
    merges: AppliedMerge[];
    serviceExcludedSeparateGroups: Array<{
      reviewItemId: string;
      memberMailboxIds: string[];
    }>;
    explicitlyExcludedServiceMailboxIds: string[];
    explicitlyExcludedSharedOrRoleMailboxIds: string[];
    reviewedServiceOrOrganizationEntityIds: string[];
    reviewedSharedOrRoleEntityIds: string[];
    uncertainReviewItemIds: string[];
    leaveSeparateReviewItemIds: string[];
    inputMailboxEntityCount: number;
    mergedMemberMailboxCount: number;
    postMergeMailboxEntityCount: number;
    aliasSignalGroupCountBefore: number;
    aliasSignalGroupCountAfter: number;
    aliasSignalGroupsResolvedByApprovedMerge: number;
  };
};
export type Question1SupplementalCorrections = {
  version: 1;
  scope: 'question-1-supplemental-corrections-only';
  question: 'Who did I correspond with most?';
  instructions: {
    applyToGlobalIdentityMap: false;
    applyToQuestion1OverlayOnly: true;
    replacePriorReviewedOutputs: true;
  };
  mergeIntoExistingReviewedEntity: Array<{
    mailboxId: string;
    normalizedAddress: string;
    targetReviewedEntityLabel: string;
    decision: 'merge';
    humanReason: string;
  }>;
  excludeServiceOrOrganization: Array<{
    mailboxId: string;
    normalizedAddress: string;
    decision: 'exclude-service-or-organization';
    humanReason: string;
  }>;
  preserve: Record<string, true>;
};
export type AppliedSupplementalCorrection = {
  decisionCount: 3;
  mergedMailboxId: string;
  targetReviewedEntityId: string;
  targetReviewedEntityLabel: string;
  excludedServiceOrOrganizationMailboxIds: string[];
  aliasSignalGroupsResolved: number;
};
export type RankingChange = {
  view: CorrespondenceViewName;
  ranking: CorrespondenceRankingName;
  topEntityChanged: boolean;
  beforeTopEntityId: string | null;
  afterTopEntityId: string | null;
  top10AddedEntityIds: string[];
  top10RemovedEntityIds: string[];
  materialRankChanges: Array<{
    entityId: string;
    beforeRank: number | null;
    afterRank: number | null;
    absoluteRankChange: number | null;
  }>;
};

const reviewedEntityId = (reviewItemId: string): string =>
  `Reviewed-${createHash('sha256')
    .update(`question1-overlay:${reviewItemId}`)
    .digest('hex')
    .slice(0, 16)}`;

function combineCountedPrivateValues(
  values: CountedPrivateValue[],
): CountedPrivateValue[] {
  const combined = new Map<string, CountedPrivateValue>();
  for (const value of values) {
    const current = combined.get(value.value);
    const firstObservedDate = minDate(
      current?.firstObservedDate,
      value.firstObservedDate,
    );
    const lastObservedDate = maxDate(
      current?.lastObservedDate,
      value.lastObservedDate,
    );
    combined.set(value.value, {
      value: value.value,
      count: (current?.count ?? 0) + value.count,
      ...(firstObservedDate === undefined ? {} : { firstObservedDate }),
      ...(lastObservedDate === undefined ? {} : { lastObservedDate }),
    });
  }
  return [...combined.values()].sort((left, right) =>
    right.count - left.count || compareText(left.value, right.value));
}

function combineContextCounts(
  rows: Array<{ value: string; count: number }>,
): Array<{ value: string; count: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.value, (counts.get(row.value) ?? 0) + row.count);
  }
  return [...counts].map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count
      || compareText(left.value, right.value));
}

function combineSourceEvidence(
  members: MailboxEntity[],
  source: MailSource,
): MailboxSourceEvidence {
  const evidence = members.map((member) => member.sources[source]);
  const firstObservedDate = evidence.reduce<string | undefined>(
    (value, row) => minDate(value, row.firstObservedDate),
    undefined,
  );
  const lastObservedDate = evidence.reduce<string | undefined>(
    (value, row) => maxDate(value, row.lastObservedDate),
    undefined,
  );
  const directionCounts = {
    sent: evidence.reduce((sum, row) => sum + row.directionCounts.sent, 0),
    received: evidence.reduce((sum, row) => sum + row.directionCounts.received, 0),
    self: evidence.reduce((sum, row) => sum + row.directionCounts.self, 0),
    mixed: evidence.reduce((sum, row) => sum + row.directionCounts.mixed, 0),
    unknown: evidence.reduce((sum, row) => sum + row.directionCounts.unknown, 0),
  };
  return {
    present: evidence.some((row) => row.present),
    messageAppearances: evidence.reduce(
      (sum, row) => sum + row.messageAppearances,
      0,
    ),
    directionCounts,
    ...(firstObservedDate === undefined ? {} : { firstObservedDate }),
    ...(lastObservedDate === undefined ? {} : { lastObservedDate }),
    activeMonths: sortedUnique(evidence.flatMap((row) => row.activeMonths)),
    displayNameVariants: combineCountedPrivateValues(
      evidence.flatMap((row) => row.displayNameVariants),
    ),
    folderOrLabelEvidence: combineContextCounts(
      evidence.flatMap((row) => row.folderOrLabelEvidence),
    ),
    parseUncertaintyRows: evidence.reduce(
      (sum, row) => sum + row.parseUncertaintyRows,
      0,
    ),
  };
}

function combinedSourcePresence(
  sources: Record<MailSource, MailboxSourceEvidence>,
): MailboxEntity['sourcePresence'] {
  return sources.gmail.present && sources.outlook.present
    ? 'shared'
    : sources.gmail.present
      ? 'gmail-only'
      : 'outlook-only';
}

function mergeEntity(options: {
  resultingEntityId: string;
  members: MailboxEntity[];
  sourceDigests: Record<string, string>;
  forceService: boolean;
}): MailboxEntity {
  const { resultingEntityId, members, sourceDigests, forceService } = options;
  if (members.some((member) => member.authoritativeSelf)) {
    throw new Error('review-merge-includes-authoritative-self');
  }
  const sources = {
    gmail: combineSourceEvidence(members, 'gmail'),
    outlook: combineSourceEvidence(members, 'outlook'),
  };
  const firstObservedDate = minDate(
    sources.gmail.firstObservedDate,
    sources.outlook.firstObservedDate,
  );
  const lastObservedDate = maxDate(
    sources.gmail.lastObservedDate,
    sources.outlook.lastObservedDate,
  );
  return {
    mailboxId: resultingEntityId,
    normalizedAddress: `question1-overlay:${resultingEntityId}`,
    sourcePresence: combinedSourcePresence(sources),
    ...(firstObservedDate === undefined ? {} : { firstObservedDate }),
    ...(lastObservedDate === undefined ? {} : { lastObservedDate }),
    sources,
    contactEvidence: {
      recordCount: members.reduce(
        (sum, member) => sum + member.contactEvidence.recordCount,
        0,
      ),
      sourceRecordCounts: {
        gmail: members.reduce(
          (sum, member) =>
            sum + member.contactEvidence.sourceRecordCounts.gmail,
          0,
        ),
        outlook: members.reduce(
          (sum, member) =>
            sum + member.contactEvidence.sourceRecordCounts.outlook,
          0,
        ),
      },
      coMemberMailboxIds: sortedUnique(
        members.flatMap((member) =>
          member.contactEvidence.coMemberMailboxIds),
      ),
      displayNameContexts: sortedUnique(
        members.flatMap((member) =>
          member.contactEvidence.displayNameContexts),
      ),
      organizationContextCount: members.reduce(
        (sum, member) =>
          sum + member.contactEvidence.organizationContextCount,
        0,
      ),
    },
    calendarEvidence: {
      organizerCount: members.reduce(
        (sum, member) => sum + member.calendarEvidence.organizerCount,
        0,
      ),
      attendeeCount: members.reduce(
        (sum, member) => sum + member.calendarEvidence.attendeeCount,
        0,
      ),
      sourceCounts: {
        gmail: members.reduce(
          (sum, member) => sum + member.calendarEvidence.sourceCounts.gmail,
          0,
        ),
        outlook: members.reduce(
          (sum, member) => sum + member.calendarEvidence.sourceCounts.outlook,
          0,
        ),
      },
    },
    signatureEvidence: {
      addressObservationCount: members.reduce(
        (sum, member) =>
          sum + member.signatureEvidence.addressObservationCount,
        0,
      ),
      senderEnvelopeMatchCount: members.reduce(
        (sum, member) =>
          sum + member.signatureEvidence.senderEnvelopeMatchCount,
        0,
      ),
      boundedSampleRiskFlags: sortedUnique(
        members.flatMap((member) =>
          member.signatureEvidence.boundedSampleRiskFlags),
      ),
    },
    riskSignals: {
      serviceOrOrganization: forceService
        || members.some((member) =>
          member.riskSignals.serviceOrOrganization),
      sharedOrRoleMailbox: members.some((member) =>
        member.riskSignals.sharedOrRoleMailbox),
      signals: sortedUnique([
        ...members.flatMap((member) => member.riskSignals.signals),
        ...(forceService ? ['question1-reviewed-service-exclusion'] : []),
      ]),
    },
    authoritativeSelf: false,
    authoritativeManualPersonMap: false,
    authoritativeManualPersonIds: [],
    sourceDigests,
    reconciliation: {
      sourceCountsKeptSeparate: true,
      mailboxEqualityClaimsNaturalPerson: false,
    },
  };
}

function decisionCounts(
  corrections: CorrespondenceHumanCorrections,
): Record<string, number> {
  const items = [
    ...corrections.mergeGroups,
    ...corrections.classifications,
    ...corrections.leaveSeparate,
  ];
  return Object.fromEntries(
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
}

export function applyCorrespondenceCorrectionOverlay(options: {
  entities: MailboxEntity[];
  aliasSignalGroups: DisplayNameAliasSignalGroup[];
  corrections: CorrespondenceHumanCorrections;
  reviewHash: string;
  forcedServiceMergeReviewItemIds: ReadonlySet<string>;
  forcedServiceSeparateReviewItemIds: ReadonlySet<string>;
}): AppliedCorrespondenceOverlay {
  const allReviewItems = [
    ...options.corrections.mergeGroups,
    ...options.corrections.classifications,
    ...options.corrections.leaveSeparate,
  ];
  if (allReviewItems.some((item) => item.decision === null)) {
    throw new Error('correction-overlay-has-pending-decisions');
  }
  const byId = new Map(options.entities.map((entity) => [entity.mailboxId, entity]));
  const groupItems = [
    ...options.corrections.mergeGroups,
    ...options.corrections.leaveSeparate,
  ];
  const mergeGroups = groupItems.filter((item) => item.decision === 'merge');
  for (const id of options.forcedServiceMergeReviewItemIds) {
    if (!mergeGroups.some((group) => group.reviewItemId === id)) {
      throw new Error('forced-service-group-is-not-approved-merge');
    }
  }
  const forcedSeparateGroups = groupItems.filter((group) =>
    options.forcedServiceSeparateReviewItemIds.has(group.reviewItemId));
  if (
    forcedSeparateGroups.length !== options.forcedServiceSeparateReviewItemIds.size
    || forcedSeparateGroups.some((group) => group.decision !== 'leave-separate')
  ) throw new Error('forced-service-separate-group-is-not-reviewed-separate');
  const originalToReviewed = new Map<string, string>();
  const memberIds = new Set<string>();
  const mergedEntities: MailboxEntity[] = [];
  const appliedMerges: AppliedMerge[] = [];
  const privateLabelOverrides: Record<string, string> = {};
  for (const group of mergeGroups) {
    const members = group.mailboxIds.map((id) => {
      const entity = byId.get(id);
      if (entity === undefined) throw new Error('correction-merge-mailbox-missing');
      if (memberIds.has(id)) throw new Error('correction-merge-groups-overlap');
      memberIds.add(id);
      return entity;
    });
    if (members.length < 2) throw new Error('correction-merge-group-too-small');
    const forceService =
      options.forcedServiceMergeReviewItemIds.has(group.reviewItemId);
    const merged = mergeEntity({
      resultingEntityId: reviewedEntityId(group.reviewItemId),
      members,
      sourceDigests: { question1CorrectionOverlay: options.reviewHash },
      forceService,
    });
    mergedEntities.push(merged);
    for (const member of members) {
      originalToReviewed.set(member.mailboxId, merged.mailboxId);
    }
    privateLabelOverrides[merged.mailboxId] =
      group.displayLabel.replace(/\s+\+\s+\d+\s+related mailbox row\(s\)$/u, '');
    appliedMerges.push({
      reviewItemId: group.reviewItemId,
      resultingEntityId: merged.mailboxId,
      memberMailboxIds: [...group.mailboxIds].sort(compareText),
      excludedAsServiceOrOrganization: forceService,
    });
  }
  for (const entity of options.entities) {
    if (!originalToReviewed.has(entity.mailboxId)) {
      originalToReviewed.set(entity.mailboxId, entity.mailboxId);
    }
  }
  const explicitServiceMailboxIds = options.corrections.classifications
    .filter((item) => item.decision === 'exclude-service-or-organization')
    .map((item) => item.mailboxId)
    .sort(compareText);
  const explicitSharedMailboxIds = options.corrections.classifications
    .filter((item) => item.decision === 'exclude-shared-or-role')
    .map((item) => item.mailboxId)
    .sort(compareText);
  const reviewedServiceEntityIds = new Set(
    explicitServiceMailboxIds.map((id) => {
      const mapped = originalToReviewed.get(id);
      if (mapped === undefined) throw new Error('reviewed-service-mailbox-missing');
      return mapped;
    }),
  );
  for (const group of forcedSeparateGroups) {
    for (const id of group.mailboxIds) {
      const mapped = originalToReviewed.get(id);
      if (mapped === undefined || mapped !== id) {
        throw new Error('forced-service-separate-mailbox-was-merged');
      }
      reviewedServiceEntityIds.add(mapped);
    }
  }
  const reviewedSharedEntityIds = new Set(
    explicitSharedMailboxIds.map((id) => {
      const mapped = originalToReviewed.get(id);
      if (mapped === undefined) throw new Error('reviewed-shared-mailbox-missing');
      return mapped;
    }),
  );
  for (const merge of appliedMerges) {
    if (merge.excludedAsServiceOrOrganization) {
      reviewedServiceEntityIds.add(merge.resultingEntityId);
    }
  }
  const unmerged = options.entities.filter((entity) => !memberIds.has(entity.mailboxId))
    .map((entity): MailboxEntity => {
      const service = reviewedServiceEntityIds.has(entity.mailboxId);
      const shared = reviewedSharedEntityIds.has(entity.mailboxId);
      return {
        ...entity,
        riskSignals: {
          serviceOrOrganization:
            entity.riskSignals.serviceOrOrganization || service,
          sharedOrRoleMailbox:
            entity.riskSignals.sharedOrRoleMailbox || shared,
          signals: sortedUnique([
            ...entity.riskSignals.signals,
            ...(service ? ['question1-reviewed-service-exclusion'] : []),
            ...(shared ? ['question1-reviewed-shared-role-exclusion'] : []),
          ]),
        },
      };
    });
  const overlayEntities = [...unmerged, ...mergedEntities]
    .map((entity): MailboxEntity => {
      const service = reviewedServiceEntityIds.has(entity.mailboxId);
      const shared = reviewedSharedEntityIds.has(entity.mailboxId);
      return {
        ...entity,
        riskSignals: {
          serviceOrOrganization:
            entity.riskSignals.serviceOrOrganization || service,
          sharedOrRoleMailbox:
            entity.riskSignals.sharedOrRoleMailbox || shared,
          signals: sortedUnique([
            ...entity.riskSignals.signals,
            ...(service ? ['question1-reviewed-service-exclusion'] : []),
            ...(shared ? ['question1-reviewed-shared-role-exclusion'] : []),
          ]),
        },
      };
    })
    .sort((left, right) => compareText(left.mailboxId, right.mailboxId));
  const overlayById = new Map(
    overlayEntities.map((entity) => [entity.mailboxId, entity]),
  );
  let resolvedAliasGroups = 0;
  const overlayAliasGroups = options.aliasSignalGroups.flatMap((group) => {
    const mappedIds = sortedUnique(group.memberMailboxIds.map((id) => {
      const mapped = originalToReviewed.get(id);
      if (mapped === undefined) throw new Error('alias-overlay-mailbox-missing');
      return mapped;
    }));
    if (mappedIds.length < 2) {
      resolvedAliasGroups += 1;
      return [];
    }
    const distribution = {
      'gmail-only': 0,
      'outlook-only': 0,
      shared: 0,
    };
    for (const id of mappedIds) {
      const entity = overlayById.get(id);
      if (entity === undefined) throw new Error('alias-overlay-entity-missing');
      distribution[entity.sourcePresence] += 1;
    }
    return [{
      ...group,
      memberMailboxIds: mappedIds,
      mailboxCount: mappedIds.length,
      sourcePresenceDistribution: distribution,
    }];
  });
  return {
    entities: overlayEntities,
    aliasSignalGroups: overlayAliasGroups,
    originalToReviewedEntityId: Object.fromEntries(
      [...originalToReviewed].sort(([left], [right]) => compareText(left, right)),
    ),
    privateLabelOverrides,
    applied: {
      reviewItemCount: allReviewItems.length,
      decisionCounts: decisionCounts(options.corrections),
      merges: appliedMerges,
      serviceExcludedSeparateGroups: forcedSeparateGroups.map((group) => ({
        reviewItemId: group.reviewItemId,
        memberMailboxIds: [...group.mailboxIds].sort(compareText),
      })),
      explicitlyExcludedServiceMailboxIds: explicitServiceMailboxIds,
      explicitlyExcludedSharedOrRoleMailboxIds: explicitSharedMailboxIds,
      reviewedServiceOrOrganizationEntityIds:
        [...reviewedServiceEntityIds].sort(compareText),
      reviewedSharedOrRoleEntityIds:
        [...reviewedSharedEntityIds].sort(compareText),
      uncertainReviewItemIds: allReviewItems
        .filter((item) => item.decision === 'uncertain')
        .map((item) => item.reviewItemId)
        .sort(compareText),
      leaveSeparateReviewItemIds: allReviewItems
        .filter((item) => item.decision === 'leave-separate')
        .map((item) => item.reviewItemId)
        .sort(compareText),
      inputMailboxEntityCount: options.entities.length,
      mergedMemberMailboxCount: memberIds.size,
      postMergeMailboxEntityCount: overlayEntities.length,
      aliasSignalGroupCountBefore: options.aliasSignalGroups.length,
      aliasSignalGroupCountAfter: overlayAliasGroups.length,
      aliasSignalGroupsResolvedByApprovedMerge: resolvedAliasGroups,
    },
  };
}

function validateSupplementalCorrectionShape(
  corrections: unknown,
): asserts corrections is Question1SupplementalCorrections {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isRecord(corrections)) {
    throw new Error('invalid-question1-supplemental-correction-shape');
  }
  const instructions = corrections.instructions;
  const preserve = corrections.preserve;
  const merges = corrections.mergeIntoExistingReviewedEntity;
  const exclusions = corrections.excludeServiceOrOrganization;
  if (
    corrections.version !== 1
    || corrections.scope !== 'question-1-supplemental-corrections-only'
    || corrections.question !== 'Who did I correspond with most?'
    || !isRecord(instructions)
    || instructions.applyToGlobalIdentityMap !== false
    || instructions.applyToQuestion1OverlayOnly !== true
    || instructions.replacePriorReviewedOutputs !== true
    || !isRecord(preserve)
    || Object.keys(preserve).length !== 4
    || Object.values(preserve).some((value) => value !== true)
    || !Array.isArray(merges)
    || !Array.isArray(exclusions)
  ) throw new Error('invalid-question1-supplemental-correction-shape');
  const mergeRows = merges as unknown[];
  const exclusionRows = exclusions as unknown[];
  if (
    mergeRows.length !== 1
    || exclusionRows.length !== 2
    || mergeRows.some((row) => !isRecord(row) || row.decision !== 'merge')
    || exclusionRows.some((row) =>
      !isRecord(row)
      || row.decision !== 'exclude-service-or-organization')
  ) throw new Error('invalid-question1-supplemental-correction-shape');
  const decisions = [
    ...mergeRows,
    ...exclusionRows,
  ];
  if (decisions.some((row) => !isRecord(row))) {
    throw new Error('invalid-question1-supplemental-correction-decisions');
  }
  const decisionRows = decisions as Array<Record<string, unknown>>;
  if (
    new Set(decisionRows.map((row) => row.mailboxId)).size !== 3
    || decisionRows.some((row) =>
      typeof row.mailboxId !== 'string'
      || row.mailboxId.length === 0
      || typeof row.normalizedAddress !== 'string'
      || row.normalizedAddress.length === 0
      || typeof row.humanReason !== 'string'
      || row.humanReason.trim().length === 0)
    || mergeRows.some((row) =>
      !isRecord(row)
      || typeof row.targetReviewedEntityLabel !== 'string'
      || row.targetReviewedEntityLabel.length === 0)
  ) throw new Error('invalid-question1-supplemental-correction-decisions');
}

export function applyQuestion1SupplementalCorrections(options: {
  overlay: AppliedCorrespondenceOverlay;
  corrections: Question1SupplementalCorrections;
  supplementalHash: string;
}): {
  overlay: AppliedCorrespondenceOverlay;
  supplemental: AppliedSupplementalCorrection;
} {
  validateSupplementalCorrectionShape(options.corrections);
  const merge = options.corrections.mergeIntoExistingReviewedEntity[0];
  if (merge === undefined) throw new Error('supplemental-merge-missing');
  const targetEntries = Object.entries(options.overlay.privateLabelOverrides)
    .filter(([, label]) =>
      label === merge.targetReviewedEntityLabel
      || label.split(' | ')[0] === merge.targetReviewedEntityLabel);
  if (targetEntries.length !== 1) {
    throw new Error('supplemental-target-reviewed-entity-not-unique');
  }
  const targetId = targetEntries[0]?.[0];
  if (targetId === undefined || !targetId.startsWith('Reviewed-')) {
    throw new Error('supplemental-target-is-not-reviewed-entity');
  }
  const byId = new Map(
    options.overlay.entities.map((entity) => [entity.mailboxId, entity]),
  );
  const source = byId.get(merge.mailboxId);
  const target = byId.get(targetId);
  if (
    source === undefined
    || target === undefined
    || source.normalizedAddress !== merge.normalizedAddress
    || source.authoritativeSelf
    || target.authoritativeSelf
    || source.mailboxId === target.mailboxId
  ) throw new Error('supplemental-merge-binding-mismatch');
  const exclusionIds = options.corrections.excludeServiceOrOrganization
    .map((row) => {
      const entity = byId.get(row.mailboxId);
      if (
        entity === undefined
        || entity.normalizedAddress !== row.normalizedAddress
        || entity.authoritativeSelf
        || entity.mailboxId === source.mailboxId
        || entity.mailboxId === target.mailboxId
      ) throw new Error('supplemental-service-binding-mismatch');
      return row.mailboxId;
    })
    .sort(compareText);
  const merged = mergeEntity({
    resultingEntityId: targetId,
    members: [target, source],
    sourceDigests: {
      ...target.sourceDigests,
      question1SupplementalCorrectionOverlay: options.supplementalHash,
    },
    forceService: false,
  });
  const reviewedServiceIds = new Set([
    ...options.overlay.applied.reviewedServiceOrOrganizationEntityIds,
    ...exclusionIds,
  ]);
  const entities = options.overlay.entities
    .filter((entity) =>
      entity.mailboxId !== source.mailboxId
      && entity.mailboxId !== target.mailboxId)
    .concat(merged)
    .map((entity): MailboxEntity => {
      const service = reviewedServiceIds.has(entity.mailboxId);
      return {
        ...entity,
        riskSignals: {
          ...entity.riskSignals,
          serviceOrOrganization:
            entity.riskSignals.serviceOrOrganization || service,
          signals: sortedUnique([
            ...entity.riskSignals.signals,
            ...(service ? ['question1-reviewed-service-exclusion'] : []),
          ]),
        },
      };
    })
    .sort((left, right) => compareText(left.mailboxId, right.mailboxId));
  const originalToReviewed = new Map(
    Object.entries(options.overlay.originalToReviewedEntityId),
  );
  for (const [original, reviewed] of originalToReviewed) {
    if (reviewed === source.mailboxId || reviewed === target.mailboxId) {
      originalToReviewed.set(original, targetId);
    }
  }
  originalToReviewed.set(source.mailboxId, targetId);
  const entityById = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  let resolved = 0;
  const aliasSignalGroups = options.overlay.aliasSignalGroups.flatMap((group) => {
    const memberMailboxIds = sortedUnique(group.memberMailboxIds.map((id) =>
      id === source.mailboxId ? targetId : id));
    if (memberMailboxIds.length < 2) {
      resolved += 1;
      return [];
    }
    const sourcePresenceDistribution = {
      'gmail-only': 0,
      'outlook-only': 0,
      shared: 0,
    };
    for (const id of memberMailboxIds) {
      const entity = entityById.get(id);
      if (entity === undefined) {
        throw new Error('supplemental-alias-overlay-entity-missing');
      }
      sourcePresenceDistribution[entity.sourcePresence] += 1;
    }
    return [{
      ...group,
      memberMailboxIds,
      mailboxCount: memberMailboxIds.length,
      sourcePresenceDistribution,
    }];
  });
  const resolvedReviewItemIds = new Set(
    options.overlay.aliasSignalGroups
      .filter((group) => {
        const mapped = sortedUnique(group.memberMailboxIds.map((id) =>
          id === source.mailboxId ? targetId : id));
        return mapped.length < 2;
      })
      .map((group) => `alias-group:${group.signalGroupId}`),
  );
  const supplementalMerge: AppliedMerge = {
    reviewItemId: `supplemental-mailbox-merge:${source.mailboxId}`,
    resultingEntityId: targetId,
    memberMailboxIds: [source.mailboxId],
    excludedAsServiceOrOrganization: false,
  };
  return {
    overlay: {
      entities,
      aliasSignalGroups,
      originalToReviewedEntityId: Object.fromEntries(
        [...originalToReviewed].sort(([left], [right]) =>
          compareText(left, right)),
      ),
      privateLabelOverrides: options.overlay.privateLabelOverrides,
      applied: {
        ...options.overlay.applied,
        reviewItemCount: options.overlay.applied.reviewItemCount + 3,
        decisionCounts: {
          ...options.overlay.applied.decisionCounts,
          merge: (options.overlay.applied.decisionCounts.merge ?? 0) + 1,
          'exclude-service-or-organization':
            (options.overlay.applied.decisionCounts[
              'exclude-service-or-organization'
            ] ?? 0) + 2,
        },
        merges: [...options.overlay.applied.merges, supplementalMerge],
        explicitlyExcludedServiceMailboxIds: sortedUnique([
          ...options.overlay.applied.explicitlyExcludedServiceMailboxIds,
          ...exclusionIds,
        ]),
        reviewedServiceOrOrganizationEntityIds:
          [...reviewedServiceIds].sort(compareText),
        uncertainReviewItemIds: options.overlay.applied.uncertainReviewItemIds
          .filter((id) => !resolvedReviewItemIds.has(id)),
        mergedMemberMailboxCount:
          options.overlay.applied.mergedMemberMailboxCount + 1,
        postMergeMailboxEntityCount: entities.length,
        aliasSignalGroupCountAfter: aliasSignalGroups.length,
        aliasSignalGroupsResolvedByApprovedMerge:
          options.overlay.applied.aliasSignalGroupsResolvedByApprovedMerge
          + resolved,
      },
    },
    supplemental: {
      decisionCount: 3,
      mergedMailboxId: source.mailboxId,
      targetReviewedEntityId: targetId,
      targetReviewedEntityLabel: merge.targetReviewedEntityLabel,
      excludedServiceOrOrganizationMailboxIds: exclusionIds,
      aliasSignalGroupsResolved: resolved,
    },
  };
}

function relabelSelection(
  selection: RankingSelection,
  privateLabelOverrides: Readonly<Record<string, string>>,
): RankingSelection {
  return {
    ...selection,
    rows: selection.rows.map((row) => ({
      ...row,
      privateLabel: privateLabelOverrides[row.mailboxId] ?? row.privateLabel,
    })),
  };
}

export function applyReviewedPrivateLabels(
  results: CorrespondenceRankingResults,
  privateLabelOverrides: Readonly<Record<string, string>>,
): CorrespondenceRankingResults {
  const views = Object.fromEntries(
    (['integrated', 'outlook', 'gmail'] as const).map((viewName) => {
      const view = results.views[viewName];
      return [viewName, {
        ...view,
        rankings: Object.fromEntries(
          Object.entries(view.rankings).map(([ranking, selection]) => [
            ranking,
            relabelSelection(selection, privateLabelOverrides),
          ]),
        ) as typeof view.rankings,
      }];
    }),
  ) as CorrespondenceRankingResults['views'];
  return {
    ...results,
    views,
    excludedHighRiskAppendix: {
      ...results.excludedHighRiskAppendix,
      views: Object.fromEntries(
        (['integrated', 'outlook', 'gmail'] as const).map((viewName) => [
          viewName,
          relabelSelection(
            results.excludedHighRiskAppendix.views[viewName],
            privateLabelOverrides,
          ),
        ]),
      ) as CorrespondenceRankingResults['excludedHighRiskAppendix']['views'],
    },
  };
}

export function compareCorrespondenceRankings(options: {
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  originalToReviewedEntityId: Readonly<Record<string, string>>;
}): RankingChange[] {
  const changes: RankingChange[] = [];
  for (const view of ['integrated', 'outlook', 'gmail'] as const) {
    for (const ranking of [
      'highestTotalDirected',
      'mostSent',
      'mostReceived',
      'mostActiveMonths',
      'longestObservedSpan',
      'mostSustainedTwoWay',
    ] as const) {
      const beforeRows = options.before.views[view].rankings[ranking].rows;
      const afterRows = options.after.views[view].rankings[ranking].rows;
      const beforeRanks = new Map<string, number>();
      for (const row of beforeRows) {
        const id = options.originalToReviewedEntityId[row.mailboxId]
          ?? row.mailboxId;
        beforeRanks.set(id, Math.min(beforeRanks.get(id) ?? row.rank, row.rank));
      }
      const afterRanks = new Map(
        afterRows.map((row) => [row.mailboxId, row.rank]),
      );
      const beforeTop10 = new Set(
        [...beforeRanks].filter(([, rank]) => rank <= 10).map(([id]) => id),
      );
      const afterTop10 = new Set(
        [...afterRanks].filter(([, rank]) => rank <= 10).map(([id]) => id),
      );
      const allIds = sortedUnique([
        ...beforeRanks.keys(),
        ...afterRanks.keys(),
      ]);
      const materialRankChanges = allIds.map((entityId) => {
        const beforeRank = beforeRanks.get(entityId) ?? null;
        const afterRank = afterRanks.get(entityId) ?? null;
        return {
          entityId,
          beforeRank,
          afterRank,
          absoluteRankChange: beforeRank === null || afterRank === null
            ? null
            : Math.abs(beforeRank - afterRank),
        };
      }).filter((row) =>
        row.beforeRank === null
        || row.afterRank === null
        || (row.absoluteRankChange ?? 0) >= 3)
        .sort((left, right) => {
          const leftChange = left.absoluteRankChange ?? 999;
          const rightChange = right.absoluteRankChange ?? 999;
          return rightChange - leftChange
            || (left.afterRank ?? 999) - (right.afterRank ?? 999)
            || compareText(left.entityId, right.entityId);
        })
        .slice(0, 20);
      const beforeTop = beforeRows[0];
      const mappedBeforeTop = beforeTop === undefined
        ? null
        : options.originalToReviewedEntityId[beforeTop.mailboxId]
          ?? beforeTop.mailboxId;
      const afterTop = afterRows[0]?.mailboxId ?? null;
      changes.push({
        view,
        ranking,
        topEntityChanged: mappedBeforeTop !== afterTop,
        beforeTopEntityId: mappedBeforeTop,
        afterTopEntityId: afterTop,
        top10AddedEntityIds: [...afterTop10]
          .filter((id) => !beforeTop10.has(id))
          .sort(compareText),
        top10RemovedEntityIds: [...beforeTop10]
          .filter((id) => !afterTop10.has(id))
          .sort(compareText),
        materialRankChanges,
      });
    }
  }
  return changes;
}
