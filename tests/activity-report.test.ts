import assert from 'node:assert/strict';
import test from 'node:test';
import { generateActivityReport } from '../src/lib/activity-report.js';
import type { ActivitySummary } from '../src/model/activity-summary.js';

const activity: ActivitySummary = {
  overview: {
    totalRecords: 2, recordsWithAcceptedDateParts: 2, recordsWithoutTimestamp: 0,
    recordsWithInvalidTimestamp: 0, recordsWithoutUsableDates: 0,
    earliestYearMonth: '2020-01', latestYearMonth: '2020-02', distinctYears: 1,
    distinctYearMonths: 2, totalFolders: 2, foldersContainingMessages: 1, emptyFolders: 1,
    archiveEntries: 4, metadataStatuses: { complete: 2, partial: 0, failed: 0 },
  },
  annualActivity: [{ year: 2020, messageCount: 2, percentageOfDatedMessages: 100, activeFolderCount: 1, newlyObservedFolderCount: 1, lastObservedFolderCount: 1 }],
  monthlyActivity: [
    { yearMonth: '2020-01', year: 2020, month: 1, messageCount: 1, activeFolderCount: 1 },
    { yearMonth: '2020-02', year: 2020, month: 2, messageCount: 1, activeFolderCount: 1 },
  ],
  busiestPeriods: { topYearMonths: [{ yearMonth: '2020-01', messageCount: 1 }], topYears: [{ year: 2020, messageCount: 2 }] },
  folderLifecycles: [{ folderPath: 'fixture@example.invalid/Inbox', totalMessages: 2, firstObservedYearMonth: '2020-01', lastObservedYearMonth: '2020-02', activeMonthCount: 2, observedSpanMonths: 2, peakYearMonth: '2020-01', peakMonthMessageCount: 1, longestInactivityGapMonths: 0, revivalCount: 0 }],
  folderChangeOverTime: {
    foldersFirstObservedByYear: [{ year: 2020, folderCount: 1 }], foldersLastObservedByYear: [{ year: 2020, folderCount: 1 }],
    activeFoldersByYear: [{ year: 2020, folderCount: 1 }], topFolderYearCombinations: [{ folderPath: 'fixture@example.invalid/Inbox', year: 2020, messageCount: 2 }],
    foldersWithLongestObservedSpans: [{ folderPath: 'fixture@example.invalid/Inbox', observedSpanMonths: 2 }], foldersWithMostRevivals: [{ folderPath: 'fixture@example.invalid/Inbox', revivalCount: 0 }],
  },
  activityPulses: { method: 'omitted', flaggedMonths: [] },
  reconciliation: { uniqueSourceEntryPaths: 2, duplicateSourceEntryPaths: 0, datedPlusUndatedPlusInvalid: 2, annualMessageTotal: 2, monthlyMessageTotal: 2, folderMessageTotal: 2, expectedFolderMessageTotal: 2, folderMismatchCount: 0, metadataStatusTotal: 2, passed: true },
};

const archive = {
  archiveSizeBytes: 1000, totalEntries: 4, summedCompressedMemberBytes: 800,
  summedUncompressedMemberBytes: 800, archiveStructuralOverheadBytes: 200,
  families: [{ family: 'messages', entryCount: 4, directoryCount: 1, fileCount: 3, compressedBytes: 800, uncompressedBytes: 800 }],
};

void test('report is self-contained, private by default, and deterministic', () => {
  const first = generateActivityReport(activity, archive);
  const second = generateActivityReport(activity, archive);
  assert.equal(first, second);
  assert.match(first, /<!doctype html>/);
  assert.doesNotMatch(first, /https?:\/\//i);
  assert.doesNotMatch(first, /<script\s+[^>]*src=|<link\s+[^>]*rel=["']stylesheet/i);
  assert.match(first, /data-reveal="false"/);
  assert.match(first, /Reveal folder names/);
  assert.match(first, /Folder 001/);
});

void test('report has required sections and excludes raw record fields', () => {
  const html = generateActivityReport(activity, archive);
  for (const id of ['annual-timeline', 'monthly-heatmap', 'busiest-periods', 'folder-lifecycles', 'archive-composition', 'methods-limitations']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /messageId|sourceEntryPath|OPFMessage|T\d{2}:\d{2}:\d{2}/);
  assert.doesNotMatch(html, /bodyText|htmlBody|attachmentNames/);
});

