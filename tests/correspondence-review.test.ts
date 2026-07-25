import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCorrespondenceRankings,
  CORRESPONDENCE_RANKING_NAMES,
  type CorrespondenceRankingName,
} from '../src/analysis/correspondence-rankings.js';
import {
  applyCorrespondenceCorrectionOverlay,
  applyQuestion1SupplementalCorrections,
  applyReviewedPrivateLabels,
  compareCorrespondenceRankings,
  type Question1SupplementalCorrections,
} from '../src/analysis/correspondence-overlay.js';
import {
  prepareCorrespondenceHumanCorrections,
} from '../src/analysis/correspondence-review.js';
import type {
  DisplayNameAliasSignalGroup,
  MailboxEntity,
  MailboxSourceEvidence,
} from '../src/identity/model.js';
import {
  correspondenceCorrectionsInstructions,
  generateFinalSupplementalAnswerHtml,
  generateFinalSupplementalAnswerMarkdown,
  generateCorrespondenceCorrectionsReview,
  generateReviewedAppendicesHtml,
  generateReviewedExecutiveSummaryHtml,
  generateReviewedExecutiveSummaryMarkdown,
} from '../src/reporting/corresponded-most-report.js';

function evidence(
  sent: number,
  received: number,
  name: string,
  activeMonths: string[],
): MailboxSourceEvidence {
  return {
    present: true,
    messageAppearances: sent + received,
    directionCounts: { sent, received, mixed: 0, unknown: 0, self: 0 },
    firstObservedDate: `${activeMonths[0] ?? '2020-01'}-01`,
    lastObservedDate: `${activeMonths.at(-1) ?? '2020-01'}-28`,
    activeMonths,
    displayNameVariants: [{ value: name, count: sent + received }],
    folderOrLabelEvidence: [],
    parseUncertaintyRows: 0,
  };
}

function mailbox(index: number, name = `Fictional Person ${String(index)}`): MailboxEntity {
  const id = `Mailbox-${String(index).padStart(3, '0')}`;
  const outlook = evidence(
    30 - index,
    20 + index,
    name,
    ['2020-01', '2020-02', '2020-03', '2020-04'],
  );
  const gmail: MailboxSourceEvidence = {
    present: false,
    messageAppearances: 0,
    directionCounts: { sent: 0, received: 0, mixed: 0, unknown: 0, self: 0 },
    activeMonths: [],
    displayNameVariants: [],
    folderOrLabelEvidence: [],
    parseUncertaintyRows: 0,
  };
  return {
    mailboxId: id,
    normalizedAddress: `${id.toLocaleLowerCase('en-US')}@example.invalid`,
    sourcePresence: 'outlook-only',
    sources: { outlook, gmail },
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
      serviceOrOrganization: false,
      sharedOrRoleMailbox: false,
      signals: [],
    },
    authoritativeSelf: false,
    authoritativeManualPersonMap: false,
    authoritativeManualPersonIds: [],
    sourceDigests: {},
    reconciliation: {
      sourceCountsKeptSeparate: true,
      mailboxEqualityClaimsNaturalPerson: false,
    },
  };
}

function alias(
  id: string,
  members: string[],
  status: DisplayNameAliasSignalGroup['suggestedSignalStatus'],
): DisplayNameAliasSignalGroup {
  return {
    signalGroupId: id,
    memberMailboxIds: members,
    mailboxCount: members.length,
    sourcePresenceDistribution: {
      'gmail-only': 0,
      'outlook-only': members.length,
      shared: 0,
    },
    totalMessageAppearances: 100,
    timelineOverlap: {
      anyOverlapObserved: true,
      overlappingMailboxPairCount: 1,
    },
    sharedUserCreatedContextCount: 0,
    riskFlags: [],
    independentContactCoMembershipExists: false,
    suggestedSignalStatus: status,
    candidateDecisionRequired: false,
  };
}

void test('bounded correction review selects material rows without applying suggestions', () => {
  const entities = Array.from({ length: 14 }, (_, index) =>
    mailbox(
      index + 1,
      index === 10 ? 'Fictional Newsletter Digest' : undefined,
    ));
  const aliases = [
    alias(
      'Alias-Fictional-Merge',
      ['Mailbox-001', 'Mailbox-014'],
      'possible-fragmentation',
    ),
    alias(
      'Alias-Fictional-Separate',
      ['Mailbox-002', 'Mailbox-013'],
      'likely-common-name-or-organization',
    ),
  ];
  const results = calculateCorrespondenceRankings({
    entities,
    aliasSignalGroups: aliases,
  });
  const privateLabels = new Map(entities.map((entity) => [
    entity.mailboxId,
    `${entity.sources.outlook.displayNameVariants[0]?.value ?? 'Fixture'} | ${entity.normalizedAddress}`,
  ]));
  const corrections = prepareCorrespondenceHumanCorrections({
    generatedAt: '2026-07-25T12:00:00.000Z',
    results,
    entities,
    aliasSignalGroups: aliases,
    privateLabels,
    sourceBinding: {
      baseResultsPath: 'working/questions/corresponded-most/results.json',
      baseResultsSha256: 'a'.repeat(64),
      baseProvenancePath: 'working/questions/corresponded-most/provenance.json',
      baseProvenanceSha256: 'b'.repeat(64),
      mailboxEntitiesPath:
        'working/deep-context/person-resolution/mailbox-entities.ndjson.gz',
      mailboxEntitiesSha256: 'c'.repeat(64),
      aliasSignalsPath:
        'working/deep-context/person-resolution/display-name-alias-signals.json',
      aliasSignalsSha256: 'd'.repeat(64),
    },
  });
  const items = [
    ...corrections.mergeGroups,
    ...corrections.leaveSeparate,
    ...corrections.classifications,
  ];
  assert.equal(corrections.mergeGroups.length, 1);
  assert.equal(corrections.leaveSeparate.length, 1);
  assert.ok(corrections.classifications.some((item) =>
    item.suggestedDecision === 'exclude-service-or-organization'));
  assert.ok(items.every((item) => item.decision === null));
  assert.ok(corrections.selection.reviewItemCount <= 30);
  assert.equal(
    Object.keys(corrections).some((key) => /authoriz/iu.test(key)),
    false,
  );
  assert.deepEqual(
    corrections.mergeGroups[0]?.mailboxIds,
    ['Mailbox-001', 'Mailbox-014'],
  );

  const html = generateCorrespondenceCorrectionsReview({
    corrections,
    privateLabels,
  });
  assert.match(html, /data-private-revealed="false"/u);
  assert.match(html, /default-src 'none'/u);
  assert.match(html, /Reveal private mailbox labels locally/u);
  assert.match(html, /Current decision/u);
  assert.doesNotMatch(html, /Fictional Newsletter Digest/u);
  assert.doesNotMatch(html, /mailbox-011@example\.invalid/u);

  const instructions = correspondenceCorrectionsInstructions();
  assert.match(instructions, /Do not add an authorization toggle/u);
  assert.match(instructions, /every object under `mergeGroups`/u);
  assert.match(instructions, /decision remains `null`/u);
  assert.match(instructions, /rerun the same Codex cleanup prompt/u);
});

void test('reviewed overlay merges and excludes only explicit fictional decisions', () => {
  const entities = Array.from({ length: 14 }, (_, index) =>
    mailbox(
      index + 1,
      index === 10 ? 'Fictional Newsletter Digest' : undefined,
    ));
  const originalSnapshot = JSON.stringify(entities);
  const aliases = [
    alias(
      'Alias-Fictional-Merge',
      ['Mailbox-001', 'Mailbox-014'],
      'possible-fragmentation',
    ),
    alias(
      'Alias-Fictional-Uncertain',
      ['Mailbox-002', 'Mailbox-013'],
      'likely-common-name-or-organization',
    ),
  ];
  const before = calculateCorrespondenceRankings({
    entities,
    aliasSignalGroups: aliases,
  });
  const privateLabels = new Map(entities.map((entity) => [
    entity.mailboxId,
    `${entity.sources.outlook.displayNameVariants[0]?.value ?? 'Fixture'} | ${entity.normalizedAddress}`,
  ]));
  const prepared = prepareCorrespondenceHumanCorrections({
    generatedAt: '2026-07-25T12:00:00.000Z',
    results: before,
    entities,
    aliasSignalGroups: aliases,
    privateLabels,
    sourceBinding: {
      baseResultsPath: 'working/questions/corresponded-most/results.json',
      baseResultsSha256: 'a'.repeat(64),
      baseProvenancePath: 'working/questions/corresponded-most/provenance.json',
      baseProvenanceSha256: 'b'.repeat(64),
      mailboxEntitiesPath:
        'working/deep-context/person-resolution/mailbox-entities.ndjson.gz',
      mailboxEntitiesSha256: 'c'.repeat(64),
      aliasSignalsPath:
        'working/deep-context/person-resolution/display-name-alias-signals.json',
      aliasSignalsSha256: 'd'.repeat(64),
    },
  });
  const corrections = {
    ...prepared,
    mergeGroups: prepared.mergeGroups.map((item) => ({
      ...item,
      decision: 'merge' as const,
    })),
    leaveSeparate: prepared.leaveSeparate.map((item) => ({
      ...item,
      decision: 'leave-separate' as const,
    })),
    classifications: prepared.classifications.map((item) => ({
      ...item,
      decision: item.suggestedDecision === 'exclude-service-or-organization'
        ? 'exclude-service-or-organization' as const
        : 'leave-separate' as const,
    })),
  };
  const forcedGroup = corrections.mergeGroups[0];
  assert.ok(forcedGroup);
  const overlay = applyCorrespondenceCorrectionOverlay({
    entities,
    aliasSignalGroups: aliases,
    corrections,
    reviewHash: 'f'.repeat(64),
    forcedServiceMergeReviewItemIds: new Set([forcedGroup.reviewItemId]),
    forcedServiceSeparateReviewItemIds: new Set([
      corrections.leaveSeparate[0]?.reviewItemId ?? '',
    ]),
  });
  assert.equal(overlay.applied.merges.length, 1);
  assert.equal(overlay.applied.postMergeMailboxEntityCount, 13);
  assert.equal(overlay.applied.mergedMemberMailboxCount, 2);
  assert.equal(overlay.applied.aliasSignalGroupsResolvedByApprovedMerge, 1);
  assert.equal(overlay.aliasSignalGroups.length, 1);
  assert.equal(overlay.applied.serviceExcludedSeparateGroups.length, 1);
  assert.equal(
    overlay.applied.serviceExcludedSeparateGroups[0]?.memberMailboxIds.length,
    2,
  );
  const mergedId = overlay.applied.merges[0]?.resultingEntityId;
  assert.ok(mergedId);
  const merged = overlay.entities.find((entity) => entity.mailboxId === mergedId);
  assert.ok(merged);
  assert.equal(merged.riskSignals.serviceOrOrganization, true);
  assert.equal(
    merged.sources.outlook.messageAppearances,
    (entities[0]?.sources.outlook.messageAppearances ?? 0)
      + (entities[13]?.sources.outlook.messageAppearances ?? 0),
  );
  assert.equal(JSON.stringify(entities), originalSnapshot);

  const after = applyReviewedPrivateLabels(
    calculateCorrespondenceRankings({
      entities: overlay.entities,
      aliasSignalGroups: overlay.aliasSignalGroups,
    }),
    overlay.privateLabelOverrides,
  );
  const changes = compareCorrespondenceRankings({
    before,
    after,
    originalToReviewedEntityId: overlay.originalToReviewedEntityId,
  });
  assert.equal(
    after.views.integrated.rankings.highestTotalDirected.rows.some(
      (row) => row.mailboxId === mergedId,
    ),
    false,
  );
  assert.equal(after.reconciliation.passed, true);
  assert.ok(changes.some((change) => change.topEntityChanged));

  const summaryOptions = {
    before,
    after,
    changes,
    applied: overlay.applied,
  };
  const markdown = generateReviewedExecutiveSummaryMarkdown(summaryOptions);
  const html = generateReviewedExecutiveSummaryHtml(summaryOptions);
  const appendices = generateReviewedAppendicesHtml({
    results: after,
    changes,
    reviewedExclusions: [],
  });
  assert.match(markdown, /^## Direct answer$/mu);
  assert.ok((markdown.match(/^\| \d+ \|/gmu) ?? []).length <= 10);
  assert.match(html, /data-private-revealed="false"/u);
  assert.match(html, /default-src 'none'/u);
  assert.doesNotMatch(html, /Fictional Person 2/u);
  assert.match(appendices, /Outlook-only view/u);
  assert.match(appendices, /Gmail-only view/u);
  assert.match(appendices, /Before\/after ranking changes/u);
});

void test('supplemental overlay applies exactly one fictional merge and two exclusions', () => {
  const entities = Array.from({ length: 14 }, (_, index) =>
    mailbox(index + 1));
  const aliases = [
    alias(
      'Alias-Fictional-Merge',
      ['Mailbox-001', 'Mailbox-014'],
      'possible-fragmentation',
    ),
    alias(
      'Alias-Fictional-Supplemental',
      ['Mailbox-001', 'Mailbox-003'],
      'possible-fragmentation',
    ),
  ];
  const before = calculateCorrespondenceRankings({
    entities,
    aliasSignalGroups: aliases,
  });
  const privateLabels = new Map(entities.map((entity) => [
    entity.mailboxId,
    `${entity.sources.outlook.displayNameVariants[0]?.value ?? 'Fixture'} | ${entity.normalizedAddress}`,
  ]));
  const prepared = prepareCorrespondenceHumanCorrections({
    generatedAt: '2026-07-25T12:00:00.000Z',
    results: before,
    entities,
    aliasSignalGroups: aliases,
    privateLabels,
    sourceBinding: {
      baseResultsPath: 'working/questions/corresponded-most/results.json',
      baseResultsSha256: 'a'.repeat(64),
      baseProvenancePath: 'working/questions/corresponded-most/provenance.json',
      baseProvenanceSha256: 'b'.repeat(64),
      mailboxEntitiesPath:
        'working/deep-context/person-resolution/mailbox-entities.ndjson.gz',
      mailboxEntitiesSha256: 'c'.repeat(64),
      aliasSignalsPath:
        'working/deep-context/person-resolution/display-name-alias-signals.json',
      aliasSignalsSha256: 'd'.repeat(64),
    },
  });
  const corrections = {
    ...prepared,
    mergeGroups: prepared.mergeGroups.map((item) => ({
      ...item,
      decision: item.reviewItemId.includes('Alias-Fictional-Merge')
        ? 'merge' as const
        : 'uncertain' as const,
    })),
    leaveSeparate: prepared.leaveSeparate.map((item) => ({
      ...item,
      decision: 'uncertain' as const,
    })),
    classifications: prepared.classifications.map((item) => ({
      ...item,
      decision: 'leave-separate' as const,
    })),
  };
  const reviewed = applyCorrespondenceCorrectionOverlay({
    entities,
    aliasSignalGroups: aliases,
    corrections,
    reviewHash: 'f'.repeat(64),
    forcedServiceMergeReviewItemIds: new Set(),
    forcedServiceSeparateReviewItemIds: new Set(),
  });
  const targetId = reviewed.applied.merges[0]?.resultingEntityId;
  assert.ok(targetId);
  const targetLabel = reviewed.privateLabelOverrides[targetId];
  assert.ok(targetLabel);
  const supplemental: Question1SupplementalCorrections = {
    version: 1,
    scope: 'question-1-supplemental-corrections-only',
    question: 'Who did I correspond with most?',
    instructions: {
      applyToGlobalIdentityMap: false,
      applyToQuestion1OverlayOnly: true,
      replacePriorReviewedOutputs: true,
    },
    mergeIntoExistingReviewedEntity: [{
      mailboxId: 'Mailbox-003',
      normalizedAddress: 'mailbox-003@example.invalid',
      targetReviewedEntityLabel: targetLabel,
      decision: 'merge',
      humanReason: 'Explicit fictional human decision.',
    }],
    excludeServiceOrOrganization: [
      {
        mailboxId: 'Mailbox-004',
        normalizedAddress: 'mailbox-004@example.invalid',
        decision: 'exclude-service-or-organization',
        humanReason: 'Explicit fictional service decision.',
      },
      {
        mailboxId: 'Mailbox-005',
        normalizedAddress: 'mailbox-005@example.invalid',
        decision: 'exclude-service-or-organization',
        humanReason: 'Explicit fictional organization decision.',
      },
    ],
    preserve: {
      supplementalBoundary: true,
      noOtherMergesOrClassifications: true,
      originalQuestion1Outputs: true,
      globalIdentityArtifacts: true,
    },
  };
  const result = applyQuestion1SupplementalCorrections({
    overlay: reviewed,
    corrections: supplemental,
    supplementalHash: 'e'.repeat(64),
  });
  assert.equal(result.supplemental.decisionCount, 3);
  assert.equal(result.overlay.entities.length, reviewed.entities.length - 1);
  assert.equal(result.overlay.applied.merges.length, reviewed.applied.merges.length + 1);
  assert.equal(
    result.overlay.originalToReviewedEntityId['Mailbox-003'],
    targetId,
  );
  assert.equal(result.supplemental.aliasSignalGroupsResolved, 1);
  assert.equal(
    result.overlay.applied.reviewedServiceOrOrganizationEntityIds.length,
    reviewed.applied.reviewedServiceOrOrganizationEntityIds.length + 2,
  );
  const merged = result.overlay.entities.find((entity) =>
    entity.mailboxId === targetId);
  assert.ok(merged);
  assert.equal(
    merged.sources.outlook.messageAppearances,
    (reviewed.entities.find((entity) =>
      entity.mailboxId === targetId)?.sources.outlook.messageAppearances ?? 0)
      + (entities[2]?.sources.outlook.messageAppearances ?? 0),
  );
  for (const id of ['Mailbox-004', 'Mailbox-005']) {
    assert.equal(
      result.overlay.entities.find((entity) =>
        entity.mailboxId === id)?.riskSignals.serviceOrOrganization,
      true,
    );
  }
  const reviewedResults = applyReviewedPrivateLabels(
    calculateCorrespondenceRankings({
      entities: reviewed.entities,
      aliasSignalGroups: reviewed.aliasSignalGroups,
    }),
    reviewed.privateLabelOverrides,
  );
  const finalResults = applyReviewedPrivateLabels(
    calculateCorrespondenceRankings({
      entities: result.overlay.entities,
      aliasSignalGroups: result.overlay.aliasSignalGroups,
    }),
    result.overlay.privateLabelOverrides,
  );
  const changes = compareCorrespondenceRankings({
    before: reviewedResults,
    after: finalResults,
    originalToReviewedEntityId: result.overlay.originalToReviewedEntityId,
  });
  const beforeTarget = reviewedResults.views.integrated.rankings
    .highestTotalDirected.rows.find((row) => row.mailboxId === targetId);
  const afterTarget = finalResults.views.integrated.rankings
    .highestTotalDirected.rows.find((row) => row.mailboxId === targetId);
  assert.ok(beforeTarget);
  assert.ok(afterTarget);
  const rankMap = (
    results: typeof finalResults,
  ): Record<CorrespondenceRankingName, number | null> =>
    Object.fromEntries(CORRESPONDENCE_RANKING_NAMES.map((ranking) => [
      ranking,
      results.views.integrated.rankings[ranking].rows.find((row) =>
        row.mailboxId === targetId)?.rank ?? null,
    ])) as Record<CorrespondenceRankingName, number | null>;
  const finalOptions = {
    before: reviewedResults,
    after: finalResults,
    changes,
    applied: result.overlay.applied,
    delta: {
      targetMailboxId: targetId,
      targetLabel,
      beforeRow: beforeTarget,
      afterRow: afterTarget,
      beforeRanks: rankMap(reviewedResults),
      afterRanks: rankMap(finalResults),
      supplementalExclusions: [
        {
          mailboxId: 'Mailbox-004',
          privateLabel: 'Fictional Service One | service@example.invalid',
          sourcePresence: 'outlook-only',
          outlook: { sent: 1, received: 2 },
          gmail: { sent: 0, received: 0 },
          exclusion: 'service-or-organization' as const,
        },
        {
          mailboxId: 'Mailbox-005',
          privateLabel:
            'Fictional Organization Two | organization@example.invalid',
          sourcePresence: 'outlook-only',
          outlook: { sent: 3, received: 4 },
          gmail: { sent: 0, received: 0 },
          exclusion: 'service-or-organization' as const,
        },
      ],
      eligibleBefore: reviewedResults.counts.eligibleIntegratedMailboxCount,
      eligibleAfter: finalResults.counts.eligibleIntegratedMailboxCount,
    },
  };
  const finalMarkdown = generateFinalSupplementalAnswerMarkdown(finalOptions);
  const finalHtml = generateFinalSupplementalAnswerHtml(finalOptions);
  assert.ok((finalMarkdown.match(/^\| \d+ \|/gmu) ?? []).length <= 10);
  assert.match(finalMarkdown, /Fictional Service One/u);
  assert.match(finalMarkdown, /Fictional Organization Two/u);
  assert.match(finalHtml, /data-private-revealed="false"/u);
  assert.match(finalHtml, /default-src 'none'/u);
  assert.doesNotMatch(finalHtml, /Fictional Service One/u);
  assert.doesNotMatch(finalHtml, /Fictional Organization Two/u);
  assert.doesNotMatch(finalHtml, /https?:\/\//u);
  const invalid = structuredClone(supplemental);
  invalid.excludeServiceOrOrganization.push({
    mailboxId: 'Mailbox-006',
    normalizedAddress: 'mailbox-006@example.invalid',
    decision: 'exclude-service-or-organization',
    humanReason: 'Unexpected fourth decision.',
  });
  assert.throws(() => applyQuestion1SupplementalCorrections({
    overlay: reviewed,
    corrections: invalid,
    supplementalHash: 'e'.repeat(64),
  }), /invalid-question1-supplemental-correction-shape/u);
});
