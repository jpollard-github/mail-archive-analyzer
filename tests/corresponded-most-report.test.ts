import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CORRESPONDENCE_RANKING_NAMES,
  type CorrespondenceRankingResults,
  type CorrespondenceRankingRow,
  type CorrespondenceViewName,
  type RankingSelection,
  type ViewRankings,
} from '../src/analysis/correspondence-rankings.js';
import { generateCorrespondedMostReport } from '../src/reporting/corresponded-most-report.js';

const sourceMetrics = {
  present: true,
  messageAppearances: 12,
  sent: 6,
  received: 6,
  mixed: 0,
  unknown: 0,
  self: 0,
  directed: 12,
  activeMonths: ['2020-01', '2020-02', '2020-03', '2020-04'],
  activeMonthCount: 4,
  firstObservedDate: '2020-01-01',
  lastObservedDate: '2020-04-30',
  observedSpanMonths: 4,
};
const row: CorrespondenceRankingRow = {
  rank: 1,
  mailboxId: 'Mailbox-Fictional',
  privateLabel: 'Fictional José | private-fixture@example.invalid',
  normalizedAddress: 'private-fixture@example.invalid',
  sourcePresence: 'shared',
  view: 'integrated',
  metrics: { ...sourceMetrics, reciprocity: 1 },
  sourceBreakdown: {
    outlook: sourceMetrics,
    gmail: sourceMetrics,
  },
  riskSignals: {
    serviceOrOrganization: false,
    sharedOrRoleMailbox: false,
    signals: [],
  },
  possibleFragmentation: true,
  aliasSignalGroupIds: ['Alias-Signal-Fictional'],
};

function selection(view: CorrespondenceViewName): RankingSelection {
  return {
    ranking: 'highestTotalDirected',
    availableRowCount: 1,
    selectedRowCount: 1,
    topN: 20,
    boundaryPrimaryMetricTieCount: 1,
    rowsOmittedWithBoundaryPrimaryTie: 0,
    tieHandling: 'Fixture tie handling.',
    rows: [{ ...row, view }],
  };
}

function view(viewName: CorrespondenceViewName): ViewRankings {
  const rankings = Object.fromEntries(
    CORRESPONDENCE_RANKING_NAMES.map((ranking) => [
      ranking,
      { ...selection(viewName), ranking },
    ]),
  ) as ViewRankings['rankings'];
  return {
    view: viewName,
    mailboxCountBeforeRiskExclusion: 1,
    riskExcludedMailboxCount: 0,
    eligibleMailboxCount: 1,
    rankings,
    rankIntersections: [],
    largeRankDifferences: [],
  };
}

const results: CorrespondenceRankingResults = {
  version: 1,
  identityUnit: 'exact-normalized-mailbox',
  naturalPersonMayOccupyMultipleRows: true,
  crossSourceAlignment: 'exact-normalized-address-equality-only',
  topN: 20,
  tieBoundaryExpansion: false,
  counts: {
    inputMailboxEntities: 1,
    authoritativeSelfExcluded: 0,
    afterSelfExclusion: 1,
    serviceOrOrganizationRiskCount: 0,
    sharedOrRoleRiskCount: 0,
    anyExcludedRiskCount: 0,
    eligibleIntegratedMailboxCount: 1,
  },
  views: {
    integrated: view('integrated'),
    outlook: view('outlook'),
    gmail: view('gmail'),
  },
  excludedHighRiskAppendix: {
    bounded: true,
    topN: 20,
    views: {
      integrated: { ...selection('integrated'), rows: [], selectedRowCount: 0 },
      outlook: { ...selection('outlook'), rows: [], selectedRowCount: 0 },
      gmail: { ...selection('gmail'), rows: [], selectedRowCount: 0 },
    },
  },
  fragmentation: {
    aliasSignalGroupCount: 1,
    participatingMailboxCount: 1,
    eligibleParticipatingMailboxCount: 1,
    rankedDistinctMailboxCountByView: { integrated: 1, outlook: 1, gmail: 1 },
    rankedOccurrenceCountByView: { integrated: 6, outlook: 6, gmail: 6 },
  },
  reconciliation: {
    uniqueMailboxIdCount: 1,
    uniqueNormalizedAddressCount: 1,
    sourceAppearanceTotals: { gmail: 12, outlook: 12 },
    sourceDirectionTotals: {
      gmail: {
        sent: 6,
        received: 6,
        mixed: 0,
        unknown: 0,
        self: 0,
        directed: 12,
      },
      outlook: {
        sent: 6,
        received: 6,
        mixed: 0,
        unknown: 0,
        self: 0,
        directed: 12,
      },
    },
    sourceRowsWithAppearanceDirectionMismatch: 0,
    passed: true,
  },
  observations: [],
};

void test('private report starts masked, reveals locally, and blocks network access', () => {
  const html = generateCorrespondedMostReport(results);
  assert.match(html, /data-private-revealed="false"/u);
  assert.match(html, /Reveal private mailbox labels locally/u);
  assert.match(html, /TextDecoder\('utf-8',\{fatal:true\}\)/u);
  assert.match(html, /default-src 'none'/u);
  assert.match(html, /connect-src 'none'/u);
  assert.match(html, /img-src 'none'/u);
  assert.match(html, /Who did I correspond with most\?/u);
  assert.match(html, /Integrated exact-mailbox view/u);
  assert.match(html, /Outlook-only view/u);
  assert.match(html, /Gmail-only view/u);
  assert.match(html, /possible-fragmentation/u);
  assert.match(html, /one natural person may still occupy multiple rows/iu);
  assert.doesNotMatch(html, /Fictional José/u);
  assert.doesNotMatch(html, /private-fixture@example\.invalid/u);
  assert.doesNotMatch(html, /https?:\/\//u);
});
