import type {
  DisplayNameAliasSignalGroup,
  MailboxEntity,
} from '../identity/model.js';
import { compareText } from '../identity/paths.js';
import type {
  CorrespondenceRankingName,
  CorrespondenceRankingResults,
} from './correspondence-rankings.js';

export const CORRECTION_DECISIONS = [
  'merge',
  'exclude-service-or-organization',
  'exclude-shared-or-role',
  'leave-separate',
  'uncertain',
] as const;
export type CorrectionDecision = typeof CORRECTION_DECISIONS[number];
export type RankingImpact = {
  ranking: CorrespondenceRankingName;
  rank: number;
  insideTop10: boolean;
};
export type ReviewMailboxContext = {
  mailboxId: string;
  sourcePresence: MailboxEntity['sourcePresence'];
  sourceTotals: {
    outlook: { sent: number; received: number; mixed: number; unknown: number };
    gmail: { sent: number; received: number; mixed: number; unknown: number };
  };
  rankingsAffected: RankingImpact[];
};
export type MergeGroupReview = {
  reviewItemId: string;
  signalGroupId: string;
  mailboxIds: string[];
  displayLabel: string;
  decision: CorrectionDecision | null;
  suggestedDecision: 'merge' | 'leave-separate' | 'uncertain';
  reason: string;
  aliasSignalStatus: DisplayNameAliasSignalGroup['suggestedSignalStatus'];
  members: ReviewMailboxContext[];
};
export type ClassificationReview = {
  reviewItemId: string;
  mailboxId: string;
  displayLabel: string;
  decision: CorrectionDecision | null;
  suggestedDecision:
    | 'exclude-service-or-organization'
    | 'leave-separate';
  reason: string;
  selectionReasons: string[];
  mailbox: ReviewMailboxContext;
  aliasSignalGroupIds: string[];
};
export type CorrespondenceHumanCorrections = {
  version: 1;
  question: 'Who did I correspond with most?';
  status: 'pending-human-review';
  generatedAt: string;
  scope: 'question-1-correction-overlay-only';
  allowedDecisions: readonly CorrectionDecision[];
  selection: {
    topRowsPerRanking: 10;
    serviceScanRowsPerRanking: 20;
    targetReviewItemRange: [15, 25];
    hardReviewItemCap: 30;
    reviewItemCount: number;
    distinctTop10MailboxCount: number;
    connectedAliasGroupCount: number;
    connectedAliasMailboxCount: number;
    classificationItemCount: number;
    obviousServiceLikeItemCount: number;
    reasons: string[];
  };
  sourceBinding: {
    baseResultsPath: string;
    baseResultsSha256: string;
    baseProvenancePath: string;
    baseProvenanceSha256: string;
    mailboxEntitiesPath: string;
    mailboxEntitiesSha256: string;
    aliasSignalsPath: string;
    aliasSignalsSha256: string;
  };
  mergeGroups: MergeGroupReview[];
  classifications: ClassificationReview[];
  leaveSeparate: MergeGroupReview[];
};

const SERVICE_SUGGESTION_PATTERN =
  /(?:^|[^a-z])(?:no[ -]?reply|do[ -]?not[ -]?reply|newsletter|digest|notification|alerts?|updates?|support|customer[ -]?service|billing|receipts?|marketing|mailer[ -]?daemon|unsubscribe|news|store|shop|team)(?:[^a-z]|$)/iu;

function contextFor(
  entity: MailboxEntity,
  impacts: ReadonlyMap<string, RankingImpact[]>,
): ReviewMailboxContext {
  const counts = (source: 'outlook' | 'gmail'): {
    sent: number;
    received: number;
    mixed: number;
    unknown: number;
  } => {
    const directions = entity.sources[source].directionCounts;
    return {
      sent: directions.sent,
      received: directions.received,
      mixed: directions.mixed,
      unknown: directions.unknown,
    };
  };
  return {
    mailboxId: entity.mailboxId,
    sourcePresence: entity.sourcePresence,
    sourceTotals: { outlook: counts('outlook'), gmail: counts('gmail') },
    rankingsAffected: impacts.get(entity.mailboxId) ?? [],
  };
}

function materialImpacts(
  results: CorrespondenceRankingResults,
): Map<string, RankingImpact[]> {
  const impacts = new Map<string, RankingImpact[]>();
  for (const [ranking, selection] of Object.entries(
    results.views.integrated.rankings,
  ) as Array<[
    CorrespondenceRankingName,
    CorrespondenceRankingResults['views']['integrated']['rankings'][CorrespondenceRankingName],
  ]>) {
    for (const row of selection.rows) {
      const current = impacts.get(row.mailboxId) ?? [];
      current.push({ ranking, rank: row.rank, insideTop10: row.rank <= 10 });
      impacts.set(row.mailboxId, current);
    }
  }
  return impacts;
}

function bestRank(impacts: RankingImpact[]): number {
  return impacts.reduce((minimum, impact) => Math.min(minimum, impact.rank), 999);
}

export function prepareCorrespondenceHumanCorrections(options: {
  generatedAt: string;
  results: CorrespondenceRankingResults;
  entities: MailboxEntity[];
  aliasSignalGroups: DisplayNameAliasSignalGroup[];
  privateLabels: ReadonlyMap<string, string>;
  sourceBinding: CorrespondenceHumanCorrections['sourceBinding'];
}): CorrespondenceHumanCorrections {
  const byId = new Map(options.entities.map((entity) => [entity.mailboxId, entity]));
  const impacts = materialImpacts(options.results);
  const top10Ids = new Set(
    [...impacts.entries()]
      .filter(([, rows]) => rows.some((row) => row.insideTop10))
      .map(([id]) => id),
  );
  const connectedGroups = options.aliasSignalGroups.filter((group) =>
    group.memberMailboxIds.some((id) => top10Ids.has(id)));
  const connectedIds = new Set(
    connectedGroups.flatMap((group) => group.memberMailboxIds),
  );
  const aliasGroupsByMailbox = new Map<string, string[]>();
  for (const group of connectedGroups) {
    for (const id of group.memberMailboxIds) {
      const current = aliasGroupsByMailbox.get(id) ?? [];
      current.push(group.signalGroupId);
      aliasGroupsByMailbox.set(id, current.sort(compareText));
    }
  }
  const groupReview = (group: DisplayNameAliasSignalGroup): MergeGroupReview => {
    const members = group.memberMailboxIds.map((id) => {
      const entity = byId.get(id);
      if (entity === undefined) throw new Error('review-alias-mailbox-missing');
      return contextFor(entity, impacts);
    });
    const rankedMembers = members
      .filter((member) => member.rankingsAffected.length > 0)
      .sort((left, right) =>
        bestRank(left.rankingsAffected) - bestRank(right.rankingsAffected)
        || compareText(left.mailboxId, right.mailboxId));
    const labelSource = rankedMembers[0] ?? members[0];
    if (labelSource === undefined) throw new Error('review-alias-group-empty');
    const privateLabel = options.privateLabels.get(labelSource.mailboxId);
    if (privateLabel === undefined) throw new Error('review-private-label-missing');
    const suggestedDecision = group.suggestedSignalStatus === 'possible-fragmentation'
      ? 'merge'
      : group.suggestedSignalStatus === 'likely-common-name-or-organization'
        ? 'leave-separate'
        : 'uncertain';
    return {
      reviewItemId: `alias-group:${group.signalGroupId}`,
      signalGroupId: group.signalGroupId,
      mailboxIds: [...group.memberMailboxIds].sort(compareText),
      displayLabel: `${privateLabel} + ${String(group.memberMailboxIds.length - 1)} related mailbox row(s)`,
      decision: null,
      suggestedDecision,
      reason: suggestedDecision === 'merge'
        ? 'An existing unresolved possible-fragmentation signal connects at least one top-10 row. Confirm whether every listed mailbox belongs to the same natural person.'
        : suggestedDecision === 'leave-separate'
          ? 'The existing signal is more consistent with a common name or organization, but it connects to a top-10 row and needs explicit confirmation.'
          : 'The existing alias signal has too little evidence but could affect a top-10 row.',
      aliasSignalStatus: group.suggestedSignalStatus,
      members,
    };
  };
  const groupItems = connectedGroups.map(groupReview);
  const mergeGroups = groupItems.filter((item) => item.suggestedDecision === 'merge');
  const leaveSeparate = groupItems.filter(
    (item) => item.suggestedDecision !== 'merge',
  );
  const top20Rows = new Map(
    Object.values(options.results.views.integrated.rankings)
      .flatMap((selection) => selection.rows)
      .map((row) => [row.mailboxId, row]),
  );
  const obviousServiceIds = new Set(
    [...top20Rows.values()]
      .filter((row) => SERVICE_SUGGESTION_PATTERN.test(row.privateLabel))
      .map((row) => row.mailboxId),
  );
  const classificationIds = new Set([
    ...[...top10Ids].filter((id) => !connectedIds.has(id)),
    ...obviousServiceIds,
  ]);
  const classifications = [...classificationIds].map((id): ClassificationReview => {
    const entity = byId.get(id);
    const privateLabel = options.privateLabels.get(id);
    if (entity === undefined || privateLabel === undefined) {
      throw new Error('review-classification-mailbox-missing');
    }
    const selectionReasons: string[] = [];
    if (top10Ids.has(id)) selectionReasons.push('appears in an integrated top-10 ranking');
    if (obviousServiceIds.has(id)) {
      selectionReasons.push('private label/address contains an obvious service-like token');
    }
    const serviceSuggested = obviousServiceIds.has(id);
    return {
      reviewItemId: `classification:${id}`,
      mailboxId: id,
      displayLabel: privateLabel,
      decision: null,
      suggestedDecision: serviceSuggested
        ? 'exclude-service-or-organization'
        : 'leave-separate',
      reason: serviceSuggested
        ? 'A service, newsletter, notification, support, commerce, or similar token appears in the private label/address and this row affects an integrated top-20 result.'
        : 'This exact mailbox materially affects an integrated top-10 answer. Confirm that it should remain a separate human-correspondent row rather than be excluded.',
      selectionReasons,
      mailbox: contextFor(entity, impacts),
      aliasSignalGroupIds: aliasGroupsByMailbox.get(id) ?? [],
    };
  }).sort((left, right) => {
    const leftService =
      left.suggestedDecision === 'exclude-service-or-organization' ? 0 : 1;
    const rightService =
      right.suggestedDecision === 'exclude-service-or-organization' ? 0 : 1;
    return leftService - rightService
      || bestRank(left.mailbox.rankingsAffected)
        - bestRank(right.mailbox.rankingsAffected)
      || compareText(left.mailboxId, right.mailboxId);
  });
  const reviewItemCount =
    mergeGroups.length + leaveSeparate.length + classifications.length;
  if (reviewItemCount > 30) throw new Error('review-item-hard-cap-exceeded');
  return {
    version: 1,
    question: 'Who did I correspond with most?',
    status: 'pending-human-review',
    generatedAt: options.generatedAt,
    scope: 'question-1-correction-overlay-only',
    allowedDecisions: CORRECTION_DECISIONS,
    selection: {
      topRowsPerRanking: 10,
      serviceScanRowsPerRanking: 20,
      targetReviewItemRange: [15, 25],
      hardReviewItemCap: 30,
      reviewItemCount,
      distinctTop10MailboxCount: top10Ids.size,
      connectedAliasGroupCount: connectedGroups.length,
      connectedAliasMailboxCount: connectedIds.size,
      classificationItemCount: classifications.length,
      obviousServiceLikeItemCount: classifications.filter(
        (item) =>
          item.suggestedDecision === 'exclude-service-or-organization',
      ).length,
      reasons: [
        'union of the integrated top 10 in all six rankings',
        'all mailbox members of alias-signal groups connected to those rows',
        'obvious service-like private labels or addresses in the integrated top 20',
        'group-level review items keep the required set within the hard cap',
      ],
    },
    sourceBinding: options.sourceBinding,
    mergeGroups,
    classifications,
    leaveSeparate,
  };
}
