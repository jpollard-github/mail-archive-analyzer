import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCorrespondenceRankings,
} from '../src/analysis/correspondence-rankings.js';
import type {
  DisplayNameAliasSignalGroup,
  MailboxEntity,
  MailboxSourceEvidence,
  MailSource,
} from '../src/identity/model.js';

function source(options: Partial<MailboxSourceEvidence> & {
  sent?: number;
  received?: number;
  mixed?: number;
  unknown?: number;
  self?: number;
} = {}): MailboxSourceEvidence {
  const sent = options.sent ?? 0;
  const received = options.received ?? 0;
  const mixed = options.mixed ?? 0;
  const unknown = options.unknown ?? 0;
  const self = options.self ?? 0;
  const messageAppearances = sent + received + mixed + unknown + self;
  return {
    present: options.present ?? messageAppearances > 0,
    messageAppearances,
    directionCounts: { sent, received, mixed, unknown, self },
    activeMonths: options.activeMonths ?? [],
    displayNameVariants: options.displayNameVariants ?? [],
    folderOrLabelEvidence: [],
    parseUncertaintyRows: 0,
    ...(options.firstObservedDate === undefined
      ? {}
      : { firstObservedDate: options.firstObservedDate }),
    ...(options.lastObservedDate === undefined
      ? {}
      : { lastObservedDate: options.lastObservedDate }),
  };
}

function entity(options: {
  id: string;
  outlook?: MailboxSourceEvidence;
  gmail?: MailboxSourceEvidence;
  self?: boolean;
  service?: boolean;
  shared?: boolean;
}): MailboxEntity {
  const sources: Record<MailSource, MailboxSourceEvidence> = {
    outlook: options.outlook ?? source(),
    gmail: options.gmail ?? source(),
  };
  const present = (['outlook', 'gmail'] as const)
    .filter((name) => sources[name].present);
  return {
    mailboxId: options.id,
    normalizedAddress: `${options.id.toLocaleLowerCase('en-US')}@example.invalid`,
    sourcePresence: present.length === 2
      ? 'shared'
      : present[0] === 'gmail'
        ? 'gmail-only'
        : 'outlook-only',
    sources,
    contactEvidence: {
      recordCount: 0,
      sourceRecordCounts: { gmail: 0, outlook: 0 },
      coMemberMailboxIds: [],
      displayNameContexts: [],
      organizationContextCount: 0,
    },
    calendarEvidence: {
      organizerCount: 0,
      attendeeCount: 0,
      sourceCounts: { gmail: 0, outlook: 0 },
    },
    signatureEvidence: {
      addressObservationCount: 0,
      senderEnvelopeMatchCount: 0,
      boundedSampleRiskFlags: [],
    },
    riskSignals: {
      serviceOrOrganization: options.service ?? false,
      sharedOrRoleMailbox: options.shared ?? false,
      signals: [],
    },
    authoritativeSelf: options.self ?? false,
    authoritativeManualPersonMap: false,
    authoritativeManualPersonIds: [],
    sourceDigests: {},
    reconciliation: {
      sourceCountsKeptSeparate: true,
      mailboxEqualityClaimsNaturalPerson: false,
    },
  };
}

const months = (...values: string[]): string[] => values;
const dated = (
  values: string[],
  sent: number,
  received: number,
  displayName: string,
): MailboxSourceEvidence => source({
  sent,
  received,
  activeMonths: values,
  firstObservedDate: `${values[0] ?? '2020-01'}-01`,
  lastObservedDate: `${values.at(-1) ?? '2020-01'}-28`,
  displayNameVariants: [{ value: displayName, count: sent + received }],
});

void test('six rankings preserve exact-mailbox source rows, exclusions, and fragmentation cautions', () => {
  const entities = [
    entity({
      id: 'Mailbox-Alpha',
      outlook: dated(months('2020-01', '2020-02'), 6, 2, 'Fictional Alpha'),
      gmail: dated(months('2020-03', '2020-04'), 1, 6, 'Fictional Alpha'),
    }),
    entity({
      id: 'Mailbox-Beta',
      outlook: dated(months('2021-01', '2021-02', '2021-03', '2021-04'), 18, 2, 'Fictional Beta'),
    }),
    entity({
      id: 'Mailbox-Gamma',
      outlook: dated(months('2010-01', '2025-01'), 0, 30, 'Fictional Gamma'),
    }),
    entity({
      id: 'Mailbox-Delta',
      gmail: dated(months('2022-01', '2022-02', '2022-03', '2022-04', '2022-05'), 5, 5, 'Fictional Delta'),
    }),
    entity({
      id: 'Mailbox-Risk',
      outlook: dated(months('2023-01', '2023-02'), 100, 100, 'Fictional Service'),
      service: true,
    }),
    entity({
      id: 'Mailbox-Self',
      gmail: dated(months('2023-01'), 200, 200, 'Fictional Owner'),
      self: true,
    }),
  ];
  const aliasSignalGroups: DisplayNameAliasSignalGroup[] = [{
    signalGroupId: 'Alias-Signal-001',
    memberMailboxIds: ['Mailbox-Alpha', 'Mailbox-Other'],
    mailboxCount: 2,
    sourcePresenceDistribution: {
      'gmail-only': 0,
      'outlook-only': 1,
      shared: 1,
    },
    totalMessageAppearances: 15,
    timelineOverlap: {
      anyOverlapObserved: false,
      overlappingMailboxPairCount: 0,
    },
    sharedUserCreatedContextCount: 0,
    riskFlags: [],
    independentContactCoMembershipExists: false,
    suggestedSignalStatus: 'possible-fragmentation',
    candidateDecisionRequired: false,
  }];
  entities.push(entity({
    id: 'Mailbox-Other',
    outlook: dated(months('2018-01'), 1, 0, 'Fictional Alpha'),
  }));
  const result = calculateCorrespondenceRankings({
    entities,
    aliasSignalGroups,
    topN: 20,
  });
  assert.deepEqual(result.counts, {
    inputMailboxEntities: 7,
    authoritativeSelfExcluded: 1,
    afterSelfExclusion: 6,
    serviceOrOrganizationRiskCount: 1,
    sharedOrRoleRiskCount: 0,
    anyExcludedRiskCount: 1,
    eligibleIntegratedMailboxCount: 5,
  });
  const integrated = result.views.integrated.rankings;
  assert.equal(integrated.highestTotalDirected.rows[0]?.mailboxId, 'Mailbox-Gamma');
  assert.equal(integrated.mostSent.rows[0]?.mailboxId, 'Mailbox-Beta');
  assert.equal(integrated.mostReceived.rows[0]?.mailboxId, 'Mailbox-Gamma');
  assert.equal(integrated.mostActiveMonths.rows[0]?.mailboxId, 'Mailbox-Delta');
  assert.equal(integrated.longestObservedSpan.rows[0]?.mailboxId, 'Mailbox-Gamma');
  assert.equal(integrated.mostSustainedTwoWay.rows[0]?.mailboxId, 'Mailbox-Delta');
  const alpha = integrated.highestTotalDirected.rows.find(
    (row) => row.mailboxId === 'Mailbox-Alpha',
  );
  assert.ok(alpha);
  assert.equal(alpha.metrics.sent, 7);
  assert.equal(alpha.metrics.received, 8);
  assert.equal(alpha.metrics.activeMonthCount, 4);
  assert.equal(alpha.sourceBreakdown.outlook.sent, 6);
  assert.equal(alpha.sourceBreakdown.gmail.received, 6);
  assert.equal(alpha.possibleFragmentation, true);
  assert.deepEqual(alpha.aliasSignalGroupIds, ['Alias-Signal-001']);
  assert.equal(
    result.excludedHighRiskAppendix.views.integrated.rows[0]?.mailboxId,
    'Mailbox-Risk',
  );
  assert.equal(
    integrated.highestTotalDirected.rows.some((row) => row.mailboxId === 'Mailbox-Risk'),
    false,
  );
  assert.equal(
    integrated.highestTotalDirected.rows.some((row) => row.mailboxId === 'Mailbox-Self'),
    false,
  );
  assert.equal(result.views.gmail.eligibleMailboxCount, 2);
  assert.equal(result.views.outlook.eligibleMailboxCount, 4);
  assert.equal(result.reconciliation.passed, true);
  assert.equal(result.reconciliation.sourceRowsWithAppearanceDirectionMismatch, 0);
  assert.ok(result.observations.length <= 5);
});

void test('sustained ranking applies all thresholds and the specified deterministic ordering', () => {
  const make = (
    id: string,
    activeMonthCount: number,
    sent: number,
    received: number,
  ): MailboxEntity => entity({
    id,
    outlook: dated(
      Array.from(
        { length: activeMonthCount },
        (_, index) => `2020-${String(index + 1).padStart(2, '0')}`,
      ),
      sent,
      received,
      id,
    ),
  });
  const result = calculateCorrespondenceRankings({
    entities: [
      make('Mailbox-A', 5, 5, 5),
      make('Mailbox-B', 5, 8, 2),
      make('Mailbox-C', 4, 10, 10),
      make('Mailbox-TooFewMonths', 3, 10, 10),
      make('Mailbox-OneWay', 5, 19, 1),
      make('Mailbox-LowVolume', 5, 4, 4),
    ],
    aliasSignalGroups: [],
  });
  const sustained = result.views.integrated.rankings.mostSustainedTwoWay;
  assert.deepEqual(
    sustained.rows.map((row) => row.mailboxId),
    ['Mailbox-A', 'Mailbox-B', 'Mailbox-C'],
  );
  assert.equal(sustained.availableRowCount, 3);
  assert.match(sustained.tieHandling, /stable mailbox ID/u);
  assert.equal(result.tieBoundaryExpansion, false);
});
