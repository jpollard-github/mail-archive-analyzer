import type {
  DisplayNameAliasSignalGroup,
  MailboxEntity,
  MailSource,
} from '../identity/model.js';
import { compareText, maxDate, minDate, sortedUnique } from '../identity/paths.js';
import { bestPrivateLabel } from '../reporting/person-resolution-shared.js';

export const CORRESPONDENCE_RANKING_NAMES = [
  'highestTotalDirected',
  'mostSent',
  'mostReceived',
  'mostActiveMonths',
  'longestObservedSpan',
  'mostSustainedTwoWay',
] as const;
export type CorrespondenceRankingName =
  typeof CORRESPONDENCE_RANKING_NAMES[number];
export type CorrespondenceViewName = 'integrated' | MailSource;

export type DirectionMetrics = {
  sent: number;
  received: number;
  mixed: number;
  unknown: number;
  self: number;
  directed: number;
};

export type SourceMetrics = DirectionMetrics & {
  present: boolean;
  messageAppearances: number;
  activeMonths: string[];
  activeMonthCount: number;
  firstObservedDate?: string;
  lastObservedDate?: string;
  observedSpanMonths: number;
};

export type CorrespondenceRankingRow = {
  rank: number;
  mailboxId: string;
  privateLabel: string;
  normalizedAddress: string;
  sourcePresence: MailboxEntity['sourcePresence'];
  view: CorrespondenceViewName;
  metrics: SourceMetrics & { reciprocity: number };
  sourceBreakdown: Record<MailSource, SourceMetrics>;
  riskSignals: MailboxEntity['riskSignals'];
  possibleFragmentation: boolean;
  aliasSignalGroupIds: string[];
};

export type RankingSelection = {
  ranking: CorrespondenceRankingName;
  availableRowCount: number;
  selectedRowCount: number;
  topN: number;
  boundaryPrimaryMetricTieCount: number;
  rowsOmittedWithBoundaryPrimaryTie: number;
  tieHandling: string;
  rows: CorrespondenceRankingRow[];
};

export type ViewRankings = {
  view: CorrespondenceViewName;
  mailboxCountBeforeRiskExclusion: number;
  riskExcludedMailboxCount: number;
  eligibleMailboxCount: number;
  rankings: Record<CorrespondenceRankingName, RankingSelection>;
  rankIntersections: Array<{
    left: CorrespondenceRankingName;
    right: CorrespondenceRankingName;
    mailboxCount: number;
    mailboxIds: string[];
  }>;
  largeRankDifferences: Array<{
    mailboxId: string;
    minimumRank: number;
    maximumRank: number;
    difference: number;
    ranks: Record<Exclude<CorrespondenceRankingName, 'mostSustainedTwoWay'>, number>;
  }>;
};

export type CorrespondenceRankingResults = {
  version: 1;
  identityUnit: 'exact-normalized-mailbox';
  naturalPersonMayOccupyMultipleRows: true;
  crossSourceAlignment: 'exact-normalized-address-equality-only';
  topN: number;
  tieBoundaryExpansion: false;
  counts: {
    inputMailboxEntities: number;
    authoritativeSelfExcluded: number;
    afterSelfExclusion: number;
    serviceOrOrganizationRiskCount: number;
    sharedOrRoleRiskCount: number;
    anyExcludedRiskCount: number;
    eligibleIntegratedMailboxCount: number;
  };
  views: Record<CorrespondenceViewName, ViewRankings>;
  excludedHighRiskAppendix: {
    bounded: true;
    topN: number;
    views: Record<CorrespondenceViewName, RankingSelection>;
  };
  fragmentation: {
    aliasSignalGroupCount: number;
    participatingMailboxCount: number;
    eligibleParticipatingMailboxCount: number;
    rankedDistinctMailboxCountByView: Record<CorrespondenceViewName, number>;
    rankedOccurrenceCountByView: Record<CorrespondenceViewName, number>;
  };
  reconciliation: {
    uniqueMailboxIdCount: number;
    uniqueNormalizedAddressCount: number;
    sourceAppearanceTotals: Record<MailSource, number>;
    sourceDirectionTotals: Record<MailSource, DirectionMetrics>;
    sourceRowsWithAppearanceDirectionMismatch: number;
    passed: boolean;
  };
  observations: Array<{
    observationId: string;
    statement: string;
    metrics: Record<string, number | string | boolean>;
  }>;
};

type WorkingRow = Omit<CorrespondenceRankingRow, 'rank'>;
type NonSustainedRanking = Exclude<CorrespondenceRankingName, 'mostSustainedTwoWay'>;

const NON_SUSTAINED_RANKINGS: readonly NonSustainedRanking[] = [
  'highestTotalDirected',
  'mostSent',
  'mostReceived',
  'mostActiveMonths',
  'longestObservedSpan',
];
const LARGE_RANK_DIFFERENCE = 20;

function monthIndex(value: string): number {
  const match = /^(\d{4})-(0[1-9]|1[0-2])/u.exec(value);
  if (!match?.[1] || !match[2]) throw new Error('invalid-observed-date-month');
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}

function spanMonths(first: string | undefined, last: string | undefined): number {
  if (first === undefined || last === undefined) return 0;
  const span = monthIndex(last) - monthIndex(first) + 1;
  if (span < 1) throw new Error('reversed-observed-date-span');
  return span;
}

function sourceMetrics(entity: MailboxEntity, source: MailSource): SourceMetrics {
  const evidence = entity.sources[source];
  const activeMonths = sortedUnique(evidence.activeMonths);
  const counts = evidence.directionCounts;
  return {
    present: evidence.present,
    messageAppearances: evidence.messageAppearances,
    sent: counts.sent,
    received: counts.received,
    mixed: counts.mixed,
    unknown: counts.unknown,
    self: counts.self,
    directed: counts.sent + counts.received,
    activeMonths,
    activeMonthCount: activeMonths.length,
    ...(evidence.firstObservedDate === undefined
      ? {}
      : { firstObservedDate: evidence.firstObservedDate }),
    ...(evidence.lastObservedDate === undefined
      ? {}
      : { lastObservedDate: evidence.lastObservedDate }),
    observedSpanMonths: spanMonths(
      evidence.firstObservedDate,
      evidence.lastObservedDate,
    ),
  };
}

function integratedMetrics(
  sources: Record<MailSource, SourceMetrics>,
): SourceMetrics {
  const firstObservedDate = minDate(
    sources.gmail.firstObservedDate,
    sources.outlook.firstObservedDate,
  );
  const lastObservedDate = maxDate(
    sources.gmail.lastObservedDate,
    sources.outlook.lastObservedDate,
  );
  const activeMonths = sortedUnique([
    ...sources.gmail.activeMonths,
    ...sources.outlook.activeMonths,
  ]);
  return {
    present: sources.gmail.present || sources.outlook.present,
    messageAppearances:
      sources.gmail.messageAppearances + sources.outlook.messageAppearances,
    sent: sources.gmail.sent + sources.outlook.sent,
    received: sources.gmail.received + sources.outlook.received,
    mixed: sources.gmail.mixed + sources.outlook.mixed,
    unknown: sources.gmail.unknown + sources.outlook.unknown,
    self: sources.gmail.self + sources.outlook.self,
    directed: sources.gmail.directed + sources.outlook.directed,
    activeMonths,
    activeMonthCount: activeMonths.length,
    ...(firstObservedDate === undefined ? {} : { firstObservedDate }),
    ...(lastObservedDate === undefined ? {} : { lastObservedDate }),
    observedSpanMonths: spanMonths(firstObservedDate, lastObservedDate),
  };
}

function reciprocity(metrics: DirectionMetrics): number {
  return metrics.directed === 0
    ? 0
    : (2 * Math.min(metrics.sent, metrics.received)) / metrics.directed;
}

function isHighRisk(entity: MailboxEntity): boolean {
  return entity.riskSignals.serviceOrOrganization
    || entity.riskSignals.sharedOrRoleMailbox;
}

function makeRow(
  entity: MailboxEntity,
  view: CorrespondenceViewName,
  aliasGroupsByMailbox: ReadonlyMap<string, string[]>,
): WorkingRow {
  const sourceBreakdown = {
    gmail: sourceMetrics(entity, 'gmail'),
    outlook: sourceMetrics(entity, 'outlook'),
  };
  const metrics = view === 'integrated'
    ? integratedMetrics(sourceBreakdown)
    : sourceBreakdown[view];
  const groupIds = aliasGroupsByMailbox.get(entity.mailboxId) ?? [];
  return {
    mailboxId: entity.mailboxId,
    privateLabel: bestPrivateLabel(entity),
    normalizedAddress: entity.normalizedAddress,
    sourcePresence: entity.sourcePresence,
    view,
    metrics: { ...metrics, reciprocity: reciprocity(metrics) },
    sourceBreakdown,
    riskSignals: entity.riskSignals,
    possibleFragmentation: groupIds.length > 0,
    aliasSignalGroupIds: groupIds,
  };
}

function sustainedEligible(row: WorkingRow): boolean {
  return row.metrics.directed >= 10
    && row.metrics.activeMonthCount >= 4
    && row.metrics.sent >= 2
    && row.metrics.received >= 2;
}

function compareNumberDescending(left: number, right: number): number {
  return right - left;
}

function compareRows(
  ranking: CorrespondenceRankingName,
  left: WorkingRow,
  right: WorkingRow,
): number {
  const totalThenActivity = (): number =>
    compareNumberDescending(left.metrics.directed, right.metrics.directed)
    || compareNumberDescending(left.metrics.activeMonthCount, right.metrics.activeMonthCount)
    || compareNumberDescending(left.metrics.observedSpanMonths, right.metrics.observedSpanMonths)
    || compareText(left.mailboxId, right.mailboxId);
  switch (ranking) {
    case 'highestTotalDirected':
      return totalThenActivity();
    case 'mostSent':
      return compareNumberDescending(left.metrics.sent, right.metrics.sent)
        || totalThenActivity();
    case 'mostReceived':
      return compareNumberDescending(left.metrics.received, right.metrics.received)
        || totalThenActivity();
    case 'mostActiveMonths':
      return compareNumberDescending(
        left.metrics.activeMonthCount,
        right.metrics.activeMonthCount,
      )
        || totalThenActivity();
    case 'longestObservedSpan':
      return compareNumberDescending(
        left.metrics.observedSpanMonths,
        right.metrics.observedSpanMonths,
      )
        || compareNumberDescending(
          left.metrics.activeMonthCount,
          right.metrics.activeMonthCount,
        )
        || compareNumberDescending(left.metrics.directed, right.metrics.directed)
        || compareText(left.mailboxId, right.mailboxId);
    case 'mostSustainedTwoWay':
      return compareNumberDescending(
        left.metrics.activeMonthCount,
        right.metrics.activeMonthCount,
      )
        || compareNumberDescending(left.metrics.directed, right.metrics.directed)
        || compareNumberDescending(left.metrics.reciprocity, right.metrics.reciprocity)
        || compareText(left.mailboxId, right.mailboxId);
  }
}

function primaryMetric(
  ranking: CorrespondenceRankingName,
  row: WorkingRow,
): number {
  switch (ranking) {
    case 'highestTotalDirected':
      return row.metrics.directed;
    case 'mostSent':
      return row.metrics.sent;
    case 'mostReceived':
      return row.metrics.received;
    case 'mostActiveMonths':
    case 'mostSustainedTwoWay':
      return row.metrics.activeMonthCount;
    case 'longestObservedSpan':
      return row.metrics.observedSpanMonths;
  }
}

function tieHandling(ranking: CorrespondenceRankingName): string {
  if (ranking === 'mostSustainedTwoWay') {
    return 'Active months descending, directed messages descending, reciprocity descending, then stable mailbox ID ascending. Only qualifying rows participate. Exactly top N rows are retained; ties do not expand the boundary.';
  }
  const descriptions: Record<NonSustainedRanking, string> = {
    highestTotalDirected:
      'Directed messages descending, active months descending, observed span descending, then stable mailbox ID ascending.',
    mostSent:
      'Sent descending, directed messages descending, active months descending, observed span descending, then stable mailbox ID ascending.',
    mostReceived:
      'Received descending, directed messages descending, active months descending, observed span descending, then stable mailbox ID ascending.',
    mostActiveMonths:
      'Active months descending, directed messages descending, observed span descending, then stable mailbox ID ascending.',
    longestObservedSpan:
      'Observed span descending, active months descending, directed messages descending, then stable mailbox ID ascending.',
  };
  return `${descriptions[ranking]} Exactly top N rows are retained; ties do not expand the boundary.`;
}

function selectRanking(
  rows: WorkingRow[],
  ranking: CorrespondenceRankingName,
  topN: number,
): RankingSelection {
  const available = (ranking === 'mostSustainedTwoWay'
    ? rows.filter(sustainedEligible)
    : rows
  ).sort((left, right) => compareRows(ranking, left, right));
  const selected = available.slice(0, topN);
  const boundary = selected.at(-1);
  const boundaryValue = boundary === undefined ? undefined : primaryMetric(ranking, boundary);
  const boundaryPrimaryMetricTieCount = boundaryValue === undefined
    ? 0
    : available.filter((row) => primaryMetric(ranking, row) === boundaryValue).length;
  const selectedBoundaryTies = boundaryValue === undefined
    ? 0
    : selected.filter((row) => primaryMetric(ranking, row) === boundaryValue).length;
  return {
    ranking,
    availableRowCount: available.length,
    selectedRowCount: selected.length,
    topN,
    boundaryPrimaryMetricTieCount,
    rowsOmittedWithBoundaryPrimaryTie: Math.max(
      0,
      boundaryPrimaryMetricTieCount - selectedBoundaryTies,
    ),
    tieHandling: tieHandling(ranking),
    rows: selected.map((row, index) => ({ rank: index + 1, ...row })),
  };
}

function rankIntersections(
  rankings: Record<CorrespondenceRankingName, RankingSelection>,
): ViewRankings['rankIntersections'] {
  const intersections: ViewRankings['rankIntersections'] = [];
  for (let leftIndex = 0; leftIndex < CORRESPONDENCE_RANKING_NAMES.length; leftIndex += 1) {
    const left = CORRESPONDENCE_RANKING_NAMES[leftIndex];
    if (left === undefined) continue;
    const leftIds = new Set(rankings[left].rows.map((row) => row.mailboxId));
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < CORRESPONDENCE_RANKING_NAMES.length;
      rightIndex += 1
    ) {
      const right = CORRESPONDENCE_RANKING_NAMES[rightIndex];
      if (right === undefined) continue;
      const mailboxIds = rankings[right].rows
        .map((row) => row.mailboxId)
        .filter((id) => leftIds.has(id))
        .sort(compareText);
      intersections.push({
        left,
        right,
        mailboxCount: mailboxIds.length,
        mailboxIds,
      });
    }
  }
  return intersections;
}

function largeRankDifferences(rows: WorkingRow[]): ViewRankings['largeRankDifferences'] {
  const ranks = new Map<string, Record<NonSustainedRanking, number>>();
  for (const ranking of NON_SUSTAINED_RANKINGS) {
    [...rows].sort((left, right) => compareRows(ranking, left, right))
      .forEach((row, index) => {
        const current = ranks.get(row.mailboxId) ?? {
          highestTotalDirected: 0,
          mostSent: 0,
          mostReceived: 0,
          mostActiveMonths: 0,
          longestObservedSpan: 0,
        };
        current[ranking] = index + 1;
        ranks.set(row.mailboxId, current);
      });
  }
  return [...ranks.entries()].map(([mailboxId, mailboxRanks]) => {
    const values = Object.values(mailboxRanks);
    const minimumRank = Math.min(...values);
    const maximumRank = Math.max(...values);
    return {
      mailboxId,
      minimumRank,
      maximumRank,
      difference: maximumRank - minimumRank,
      ranks: mailboxRanks,
    };
  }).filter((row) =>
    row.minimumRank <= 20 && row.difference >= LARGE_RANK_DIFFERENCE)
    .sort((left, right) =>
      right.difference - left.difference
      || left.minimumRank - right.minimumRank
      || compareText(left.mailboxId, right.mailboxId))
    .slice(0, 20);
}

function buildView(
  entities: MailboxEntity[],
  view: CorrespondenceViewName,
  aliasGroupsByMailbox: ReadonlyMap<string, string[]>,
  topN: number,
): ViewRankings {
  const present = entities.filter((entity) =>
    view === 'integrated' || entity.sources[view].present);
  const eligibleEntities = present.filter((entity) => !isHighRisk(entity));
  const rows = eligibleEntities.map((entity) =>
    makeRow(entity, view, aliasGroupsByMailbox));
  const rankings = Object.fromEntries(
    CORRESPONDENCE_RANKING_NAMES.map((ranking) => [
      ranking,
      selectRanking(rows, ranking, topN),
    ]),
  ) as Record<CorrespondenceRankingName, RankingSelection>;
  return {
    view,
    mailboxCountBeforeRiskExclusion: present.length,
    riskExcludedMailboxCount: present.length - eligibleEntities.length,
    eligibleMailboxCount: eligibleEntities.length,
    rankings,
    rankIntersections: rankIntersections(rankings),
    largeRankDifferences: largeRankDifferences(rows),
  };
}

function allRankedRows(view: ViewRankings): CorrespondenceRankingRow[] {
  return CORRESPONDENCE_RANKING_NAMES.flatMap(
    (ranking) => view.rankings[ranking].rows,
  );
}

function evidenceBackedObservations(
  views: Record<CorrespondenceViewName, ViewRankings>,
): CorrespondenceRankingResults['observations'] {
  const integrated = views.integrated;
  const observations: CorrespondenceRankingResults['observations'] = [];
  const difference = integrated.largeRankDifferences[0];
  if (difference !== undefined) {
    const sentRow = integrated.rankings.mostSent.rows.find(
      (row) => row.mailboxId === difference.mailboxId,
    );
    const receivedRow = integrated.rankings.mostReceived.rows.find(
      (row) => row.mailboxId === difference.mailboxId,
    );
    observations.push({
      observationId: 'sent-received-rank-divergence',
      statement:
        'One exact mailbox ranks substantially differently across the non-composite definitions, so sent and received volume answer different questions.',
      metrics: {
        mailboxId: difference.mailboxId,
        sentRank: difference.ranks.mostSent,
        receivedRank: difference.ranks.mostReceived,
        rankDifference: Math.abs(
          difference.ranks.mostSent - difference.ranks.mostReceived,
        ),
        ...(sentRow === undefined ? {} : { sentCount: sentRow.metrics.sent }),
        ...(receivedRow === undefined
          ? {}
          : { receivedCount: receivedRow.metrics.received }),
      },
    });
  }
  const longestRows = integrated.rankings.longestObservedSpan.rows;
  const longLowVolume = [...longestRows].sort((left, right) =>
    left.metrics.directed - right.metrics.directed
    || right.metrics.observedSpanMonths - left.metrics.observedSpanMonths
    || compareText(left.mailboxId, right.mailboxId))[0];
  if (longLowVolume !== undefined) {
    observations.push({
      observationId: 'long-duration-lower-volume',
      statement:
        'A mailbox can rank highly for observed duration while carrying much less directed volume than the volume leaders.',
      metrics: {
        mailboxId: longLowVolume.mailboxId,
        spanRank: longLowVolume.rank,
        observedSpanMonths: longLowVolume.metrics.observedSpanMonths,
        directedMessages: longLowVolume.metrics.directed,
        activeMonths: longLowVolume.metrics.activeMonthCount,
      },
    });
  }
  const outlookTotal = views.outlook.rankings.highestTotalDirected.rows
    .reduce((sum, row) => sum + row.metrics.directed, 0);
  const gmailTotal = views.gmail.rankings.highestTotalDirected.rows
    .reduce((sum, row) => sum + row.metrics.directed, 0);
  observations.push({
    observationId: 'top-twenty-source-volume',
    statement:
      'The source-specific top-twenty volume tables contain different directed-message totals; this is a bounded ranking comparison, not a complete source-volume estimate.',
    metrics: {
      outlookTopTwentyDirectedMessages: outlookTotal,
      gmailTopTwentyDirectedMessages: gmailTotal,
    },
  });
  const totalRows = integrated.rankings.highestTotalDirected.rows;
  const topTen = totalRows.slice(0, 10).reduce(
    (sum, row) => sum + row.metrics.directed,
    0,
  );
  const topTwenty = totalRows.reduce(
    (sum, row) => sum + row.metrics.directed,
    0,
  );
  if (topTwenty > 0) {
    observations.push({
      observationId: 'top-ranking-concentration',
      statement:
        'The first ten rows account for a large share of directed volume inside the bounded integrated top twenty.',
      metrics: {
        topTenDirectedMessages: topTen,
        topTwentyDirectedMessages: topTwenty,
        topTenShareOfTopTwenty: topTen / topTwenty,
      },
    });
  }
  const fragmentedTop = totalRows.find((row) => row.possibleFragmentation);
  if (fragmentedTop !== undefined) {
    observations.push({
      observationId: 'top-result-fragmentation-caution',
      statement:
        'At least one high-volume exact mailbox participates in an unresolved alias-signal group, so one natural person may occupy another row.',
      metrics: {
        mailboxId: fragmentedTop.mailboxId,
        totalDirectedRank: fragmentedTop.rank,
        directedMessages: fragmentedTop.metrics.directed,
        aliasSignalGroupCount: fragmentedTop.aliasSignalGroupIds.length,
      },
    });
  }
  return observations.slice(0, 5);
}

export function calculateCorrespondenceRankings(options: {
  entities: MailboxEntity[];
  aliasSignalGroups: DisplayNameAliasSignalGroup[];
  topN?: number;
}): CorrespondenceRankingResults {
  const topN = options.topN ?? 20;
  if (!Number.isSafeInteger(topN) || topN < 1) throw new Error('invalid-top-n');
  const mailboxIds = new Set(options.entities.map((entity) => entity.mailboxId));
  const addresses = new Set(options.entities.map((entity) => entity.normalizedAddress));
  if (mailboxIds.size !== options.entities.length) throw new Error('duplicate-mailbox-id');
  if (addresses.size !== options.entities.length) {
    throw new Error('duplicate-normalized-mailbox-address');
  }
  const aliasGroupsByMailbox = new Map<string, string[]>();
  for (const group of options.aliasSignalGroups) {
    for (const id of group.memberMailboxIds) {
      if (!mailboxIds.has(id)) throw new Error('alias-signal-mailbox-missing');
      const current = aliasGroupsByMailbox.get(id) ?? [];
      current.push(group.signalGroupId);
      aliasGroupsByMailbox.set(id, sortedUnique(current));
    }
  }
  let mismatchCount = 0;
  const sourceAppearanceTotals = { gmail: 0, outlook: 0 };
  const sourceDirectionTotals = {
    gmail: { sent: 0, received: 0, mixed: 0, unknown: 0, self: 0, directed: 0 },
    outlook: { sent: 0, received: 0, mixed: 0, unknown: 0, self: 0, directed: 0 },
  };
  for (const entity of options.entities) {
    for (const source of ['gmail', 'outlook'] as const) {
      const metrics = sourceMetrics(entity, source);
      sourceAppearanceTotals[source] += metrics.messageAppearances;
      for (const direction of [
        'sent',
        'received',
        'mixed',
        'unknown',
        'self',
        'directed',
      ] as const) {
        sourceDirectionTotals[source][direction] += metrics[direction];
      }
      if (
        metrics.messageAppearances
        !== metrics.sent + metrics.received + metrics.mixed + metrics.unknown + metrics.self
      ) mismatchCount += 1;
    }
  }
  const external = options.entities.filter((entity) => !entity.authoritativeSelf);
  const risk = external.filter(isHighRisk);
  const views = {
    integrated: buildView(external, 'integrated', aliasGroupsByMailbox, topN),
    outlook: buildView(external, 'outlook', aliasGroupsByMailbox, topN),
    gmail: buildView(external, 'gmail', aliasGroupsByMailbox, topN),
  };
  const riskViews = Object.fromEntries(
    (['integrated', 'outlook', 'gmail'] as const).map((view) => {
      const present = risk.filter((entity) =>
        view === 'integrated' || entity.sources[view].present);
      const rows = present.map((entity) =>
        makeRow(entity, view, aliasGroupsByMailbox));
      return [view, selectRanking(rows, 'highestTotalDirected', topN)];
    }),
  ) as Record<CorrespondenceViewName, RankingSelection>;
  const eligibleIds = new Set(
    external.filter((entity) => !isHighRisk(entity)).map((entity) => entity.mailboxId),
  );
  const rankedDistinctMailboxCountByView = Object.fromEntries(
    (['integrated', 'outlook', 'gmail'] as const).map((view) => [
      view,
      new Set(allRankedRows(views[view])
        .filter((row) => row.possibleFragmentation)
        .map((row) => row.mailboxId)).size,
    ]),
  ) as Record<CorrespondenceViewName, number>;
  const rankedOccurrenceCountByView = Object.fromEntries(
    (['integrated', 'outlook', 'gmail'] as const).map((view) => [
      view,
      allRankedRows(views[view]).filter((row) => row.possibleFragmentation).length,
    ]),
  ) as Record<CorrespondenceViewName, number>;
  return {
    version: 1,
    identityUnit: 'exact-normalized-mailbox',
    naturalPersonMayOccupyMultipleRows: true,
    crossSourceAlignment: 'exact-normalized-address-equality-only',
    topN,
    tieBoundaryExpansion: false,
    counts: {
      inputMailboxEntities: options.entities.length,
      authoritativeSelfExcluded: options.entities.length - external.length,
      afterSelfExclusion: external.length,
      serviceOrOrganizationRiskCount: external.filter(
        (entity) => entity.riskSignals.serviceOrOrganization,
      ).length,
      sharedOrRoleRiskCount: external.filter(
        (entity) => entity.riskSignals.sharedOrRoleMailbox,
      ).length,
      anyExcludedRiskCount: risk.length,
      eligibleIntegratedMailboxCount: external.length - risk.length,
    },
    views,
    excludedHighRiskAppendix: {
      bounded: true,
      topN,
      views: riskViews,
    },
    fragmentation: {
      aliasSignalGroupCount: options.aliasSignalGroups.length,
      participatingMailboxCount: aliasGroupsByMailbox.size,
      eligibleParticipatingMailboxCount: [...aliasGroupsByMailbox.keys()]
        .filter((id) => eligibleIds.has(id)).length,
      rankedDistinctMailboxCountByView,
      rankedOccurrenceCountByView,
    },
    reconciliation: {
      uniqueMailboxIdCount: mailboxIds.size,
      uniqueNormalizedAddressCount: addresses.size,
      sourceAppearanceTotals,
      sourceDirectionTotals,
      sourceRowsWithAppearanceDirectionMismatch: mismatchCount,
      passed: mismatchCount === 0
        && mailboxIds.size === options.entities.length
        && addresses.size === options.entities.length,
    },
    observations: evidenceBackedObservations(views),
  };
}
