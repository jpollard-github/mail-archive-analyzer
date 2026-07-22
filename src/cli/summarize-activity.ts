import { resolve } from 'node:path';
import { summarizeActivity, writePrivateActivitySummary } from '../lib/activity-summary.js';

try {
  const summary = await summarizeActivity(
    resolve('working/message-metadata.ndjson'),
    resolve('working/folder-summary.json'),
    resolve('working/archive-family-summary.json'),
  );
  await writePrivateActivitySummary(summary);
  console.log(JSON.stringify({
    outputPath: 'working/activity-summary.json',
    totalRecords: summary.overview.totalRecords,
    recordsWithAcceptedDateParts: summary.overview.recordsWithAcceptedDateParts,
    recordsWithoutUsableDates: summary.overview.recordsWithoutUsableDates,
    earliestYearMonth: summary.overview.earliestYearMonth,
    latestYearMonth: summary.overview.latestYearMonth,
    distinctYears: summary.overview.distinctYears,
    distinctYearMonths: summary.overview.distinctYearMonths,
    foldersContainingMessages: summary.overview.foldersContainingMessages,
    emptyFolders: summary.overview.emptyFolders,
    activityPulseMonths: summary.activityPulses.flaggedMonths.length,
    reconciliation: summary.reconciliation.passed ? 'passed' : 'failed',
  }));
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Activity analysis failed: ${message}`);
  process.exitCode = 1;
}

