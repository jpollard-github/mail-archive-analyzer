import type { MailboxMetricSpecification } from './model.js';

export const mailboxMetricSpecification = (
  authoritativeManualMapMailboxEntityCount = 0,
): MailboxMetricSpecification => ({
  version: 1,
  identityUnits: {
    exactMailbox:
      'One exact normalized address represented by one stable opaque mailbox ID across sources; not a natural-person claim.',
    explicitMappedPerson:
      'One existing explicit private human mapping present before Phase 5C; this phase creates or modifies no map.',
    unresolvedFragmentationSignal:
      'A non-decision alias signal or unresolved indication that may add a limitation flag but cannot merge rows or totals.',
    authoritativeManualMapMailboxEntityCount,
  },
  commonTimeDefinitions: {
    calendarMonthKey: 'YYYY-MM from preserved source date parts.',
    activeMonth: 'A calendar month with at least one qualifying message observation.',
    inclusiveObservedSpanMonths:
      'Month distance from first through last observed month, inclusive.',
    activeMonthDensity: 'activeMonthCount / inclusiveObservedSpanMonths.',
    emptyWholeMonthGap:
      'Complete calendar months strictly between two active months.',
  },
  question1: {
    minimumQualifyingMessages: 10,
    minimumActiveMonths: 4,
    minimumSent: 2,
    minimumReceived: 2,
    reciprocityFormula: '2 * min(sentCount, receivedCount) / (sentCount + receivedCount)',
    ordering: [
      'activeMonthCount descending',
      'qualifyingMessageCount descending',
      'reciprocity descending',
      'stableOpaqueIdentityId ascending',
    ],
    supportCountsDisplayedBesideReciprocity: true,
    opaqueCompositeScoreCreated: false,
  },
  question2: {
    longGapMinimumEmptyWholeMonths: 12,
    revivalMinimumEmptyWholeMonths: 6,
    windowMonths: 6,
    cliffMinimumPreWindowMessages: 8,
    cliffMaximumPostToPreRatio: 0.25,
    cliffMinimumFurtherObservableMonths: 6,
    fadeWindowCount: 3,
    fadeMinimumFirstWindowMessages: 8,
    fadeMaximumThirdToFirstRatio: 0.5,
    fadeRequiresStrictlyDecreasingWindows: true,
    fadeDisallowedWhenCliffBoundaryPresent: true,
    archiveBoundaryCautionRequired: true,
    archiveBoundaryAloneMayCreateCliffOrRevival: false,
    activityPatternLabelsAssertCauseOrRelationshipMeaning: false,
  },
  question3: {
    terminalFolderExactMatch: 'friends',
    normalization: ['Unicode NFC', 'trim', 'case fold', 'terminal component only'],
    substringMatchingAllowed: false,
    fuzzyMatchingAllowed: false,
    displayNameMatchingAllowed: false,
    semanticMatchingAllowed: false,
  },
  question4: {
    minimumDistinctExactContexts: 2,
    fixedOntologyInvented: false,
    rawContextValuesRemainInIgnoredPrivateOutputs: true,
    configuredArchaeologyCategoriesAreSecondaryEvidenceOnly: true,
    sourceFolderOrLabelProvenanceRequired: true,
  },
  question5: {
    calendarYears: [2016, 2017, 2018, 2019],
    sourceAggregation: 'separate',
    humanLookingClassifierInvented: false,
    separatelyReportedDimensions: [
      'all Gmail rows',
      'unread-labeled rows',
      'promotional/category-like rows with exact label evidence',
      'incoming human-risk-filtered rows',
      'outgoing human-risk-filtered rows',
      'personal and house exact-label evidence',
      'important and receipt exact-label evidence',
      'exact-mailbox participation',
      'explicit-mapped-person participation',
      'unresolved fragmentation warnings',
    ],
    humanRiskFilteredSubmetricsRequireExistingDeterministicModelWithProvenance: true,
    unavailableSubmetricsRemainExplicitlyUnavailable: true,
  },
  laterBoundedTextCaps: {
    maximumStoredExcerptCharacters: 800,
    maximumRenderedExcerptCharacters: 400,
    maximumEvidenceCardsPerResultRow: 3,
    maximumResultRowsPerQuestionSection: 30,
    maximumEvidenceCardsAcrossFinalPacket: 400,
    maximumCompressedPrivatePacketBytes: 25 * 1024 * 1024,
    completeMessageBodyAllowed: false,
    completeCorrespondenceHistoryAllowed: false,
    activeHtmlAllowed: false,
  },
  alignmentPolicy: {
    allowedMethods: ['exact-mailbox', 'explicit-person-map'],
    candidateMerges: 'forbidden',
    aliasSignalMerges: 'forbidden',
    sourceAggregation: 'separate',
  },
  resultScope: 'contract-only',
});

function parseMonth(value: string): number {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/u.exec(value);
  if (!match?.[1] || !match[2]) throw new Error('invalid-calendar-month');
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}
export function inclusiveObservedSpanMonths(firstMonth: string, lastMonth: string): number {
  const first = parseMonth(firstMonth);
  const last = parseMonth(lastMonth);
  if (last < first) throw new Error('reversed-calendar-month-span');
  return last - first + 1;
}
export function activeMonthDensity(
  activeMonthCount: number,
  inclusiveSpanMonths: number,
): number {
  if (activeMonthCount < 0 || inclusiveSpanMonths <= 0 || activeMonthCount > inclusiveSpanMonths) {
    throw new Error('invalid-active-month-density-input');
  }
  return activeMonthCount / inclusiveSpanMonths;
}
export function emptyWholeMonthGap(leftMonth: string, rightMonth: string): number {
  const left = parseMonth(leftMonth);
  const right = parseMonth(rightMonth);
  if (right <= left) throw new Error('month-gap-not-forward');
  return Math.max(0, right - left - 1);
}
export function volumeAwareReciprocity(sentCount: number, receivedCount: number): number {
  if (sentCount < 0 || receivedCount < 0) throw new Error('negative-direction-count');
  const total = sentCount + receivedCount;
  return total === 0 ? 0 : (2 * Math.min(sentCount, receivedCount)) / total;
}
export function question1Eligible(values: {
  qualifyingMessageCount: number;
  activeMonthCount: number;
  sentCount: number;
  receivedCount: number;
}): boolean {
  return values.qualifyingMessageCount >= 10
    && values.activeMonthCount >= 4
    && values.sentCount >= 2
    && values.receivedCount >= 2;
}
export function gapPattern(emptyMonths: number): {
  longGap: boolean;
  revival: boolean;
} {
  if (emptyMonths < 0) throw new Error('negative-empty-month-gap');
  return { longGap: emptyMonths >= 12, revival: emptyMonths >= 6 };
}
export function abruptCliffCandidate(values: {
  preWindowCount: number;
  postWindowCount: number;
  furtherObservableMonths: number;
  archiveBoundaryCaution: boolean;
}): boolean {
  return !values.archiveBoundaryCaution
    && values.preWindowCount >= 8
    && values.postWindowCount <= values.preWindowCount * 0.25
    && values.furtherObservableMonths >= 6;
}
export function gradualFadeCandidate(values: {
  sixMonthWindowCounts: [number, number, number];
  abruptBoundaryPresent: boolean;
  archiveBoundaryCaution: boolean;
}): boolean {
  const [first, second, third] = values.sixMonthWindowCounts;
  return !values.abruptBoundaryPresent
    && !values.archiveBoundaryCaution
    && first >= 8
    && first > second
    && second > third
    && third <= first * 0.5;
}
export function exactTerminalFriendsFolder(value: string): boolean {
  const terminal = value.normalize('NFC').trim().split(/[\\/]/u).at(-1)?.trim() ?? '';
  return terminal.toLocaleLowerCase('en-US') === 'friends';
}
export function recurringExactContext(values: string[]): boolean {
  return new Set(values).size >= 2;
}
export const gmailTransitionYears = [2016, 2017, 2018, 2019] as const;
