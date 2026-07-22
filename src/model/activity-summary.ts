export type SourceDateParts = {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  second?: number;
  timezone: 'explicit-offset' | 'unknown';
};

export type ActivitySummary = {
  overview: {
    totalRecords: number;
    recordsWithAcceptedDateParts: number;
    recordsWithoutTimestamp: number;
    recordsWithInvalidTimestamp: number;
    recordsWithoutUsableDates: number;
    earliestYearMonth?: string;
    latestYearMonth?: string;
    distinctYears: number;
    distinctYearMonths: number;
    totalFolders: number;
    foldersContainingMessages: number;
    emptyFolders: number;
    archiveEntries: number;
    metadataStatuses: { complete: number; partial: number; failed: number };
  };
  annualActivity: Array<{
    year: number;
    messageCount: number;
    percentageOfDatedMessages: number;
    activeFolderCount: number;
    newlyObservedFolderCount: number;
    lastObservedFolderCount: number;
  }>;
  monthlyActivity: Array<{
    yearMonth: string;
    year: number;
    month: number;
    messageCount: number;
    activeFolderCount: number;
  }>;
  busiestPeriods: {
    topYearMonths: Array<{ yearMonth: string; messageCount: number }>;
    topYears: Array<{ year: number; messageCount: number }>;
  };
  folderLifecycles: Array<{
    folderPath: string;
    totalMessages: number;
    firstObservedYearMonth?: string;
    lastObservedYearMonth?: string;
    activeMonthCount: number;
    observedSpanMonths: number;
    peakYearMonth?: string;
    peakMonthMessageCount: number;
    longestInactivityGapMonths: number;
    revivalCount: number;
  }>;
  folderChangeOverTime: {
    foldersFirstObservedByYear: Array<{ year: number; folderCount: number }>;
    foldersLastObservedByYear: Array<{ year: number; folderCount: number }>;
    activeFoldersByYear: Array<{ year: number; folderCount: number }>;
    topFolderYearCombinations: Array<{ folderPath: string; year: number; messageCount: number }>;
    foldersWithLongestObservedSpans: Array<{ folderPath: string; observedSpanMonths: number }>;
    foldersWithMostRevivals: Array<{ folderPath: string; revivalCount: number }>;
  };
  activityPulses: {
    method: 'monthly-count-greater-than-median-plus-3-mad' | 'omitted';
    medianMonthlyCount?: number;
    medianAbsoluteDeviation?: number;
    threshold?: number;
    flaggedMonths: Array<{ yearMonth: string; messageCount: number }>;
  };
  reconciliation: {
    uniqueSourceEntryPaths: number;
    duplicateSourceEntryPaths: number;
    datedPlusUndatedPlusInvalid: number;
    annualMessageTotal: number;
    monthlyMessageTotal: number;
    folderMessageTotal: number;
    expectedFolderMessageTotal: number;
    folderMismatchCount: number;
    metadataStatusTotal: number;
    passed: boolean;
  };
};

