import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseSourceDateParts } from './source-date-parts.js';
import { MAX_PLAUSIBLE_YEAR, MIN_PLAUSIBLE_YEAR } from './year-summary.js';
import type { ActivitySummary } from '../model/activity-summary.js';
import type { MessageMetadataRecord } from '../model/message-metadata.js';

type FolderAccumulator = {
  totalMessages: number;
  monthCounts: Map<number, number>;
  yearCounts: Map<number, number>;
};

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function monthIndex(year: number, month: number): number {
  return year * 12 + month - 1;
}

function monthKey(index: number): string {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const midpoint = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  if (sorted.length % 2 === 1) return sorted[midpoint] ?? 0;
  return ((sorted[midpoint - 1] ?? 0) + (sorted[midpoint] ?? 0)) / 2;
}

function parseRecord(line: string, lineNumber: number): MessageMetadataRecord {
  let value: unknown;
  try {
    value = JSON.parse(line) as unknown;
  } catch {
    throw new Error(`Invalid NDJSON at line ${String(lineNumber)}.`);
  }
  if (
    typeof value !== 'object' || value === null ||
    !('sourceEntryPath' in value) || typeof value.sourceEntryPath !== 'string' ||
    !('folderPath' in value) || typeof value.folderPath !== 'string' ||
    !('parseStatus' in value) || !['complete', 'partial', 'failed'].includes(String(value.parseStatus))
  ) {
    throw new Error(`Invalid metadata record at line ${String(lineNumber)}.`);
  }
  return value as MessageMetadataRecord;
}

export async function summarizeActivity(
  metadataPath: string,
  folderSummaryPath: string,
  archiveSummaryPath: string,
): Promise<ActivitySummary> {
  const folderSummary = JSON.parse(await readFile(folderSummaryPath, 'utf8')) as {
    totalFolders: number;
    totalMessages: number;
    folders: Array<{ path: string; messageCount: number }>;
  };
  const archiveSummary = JSON.parse(await readFile(archiveSummaryPath, 'utf8')) as { totalEntries: number };
  const expectedFolderCounts = new Map(folderSummary.folders.map((folder) => [folder.path, folder.messageCount]));
  const folders = new Map<string, FolderAccumulator>();
  const sourcePaths = new Set<string>();
  const statuses = { complete: 0, partial: 0, failed: 0 };
  let duplicates = 0;
  let totalRecords = 0;
  let dated = 0;
  let undated = 0;
  let invalid = 0;
  let lineNumber = 0;
  let earliestMonth: number | undefined;
  let latestMonth: number | undefined;

  const lines = createInterface({ input: createReadStream(metadataPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const record = parseRecord(line, lineNumber);
    totalRecords += 1;
    if (sourcePaths.has(record.sourceEntryPath)) duplicates += 1;
    sourcePaths.add(record.sourceEntryPath);
    statuses[record.parseStatus] += 1;
    const folder: FolderAccumulator = folders.get(record.folderPath) ?? {
      totalMessages: 0,
      monthCounts: new Map<number, number>(),
      yearCounts: new Map<number, number>(),
    };
    folder.totalMessages += 1;
    folders.set(record.folderPath, folder);

    if (record.sentAt === undefined) {
      undated += 1;
      continue;
    }
    const parts = parseSourceDateParts(record.sentAt);
    if (parts === undefined || parts.year < MIN_PLAUSIBLE_YEAR || parts.year > MAX_PLAUSIBLE_YEAR) {
      invalid += 1;
      continue;
    }
    dated += 1;
    const index = monthIndex(parts.year, parts.month);
    earliestMonth = earliestMonth === undefined ? index : Math.min(earliestMonth, index);
    latestMonth = latestMonth === undefined ? index : Math.max(latestMonth, index);
    folder.monthCounts.set(index, (folder.monthCounts.get(index) ?? 0) + 1);
    folder.yearCounts.set(parts.year, (folder.yearCounts.get(parts.year) ?? 0) + 1);
  }

  if (duplicates > 0) throw new Error('Duplicate source entry paths detected.');
  const folderMismatchCount = folderSummary.folders.filter(
    (folder) => (folders.get(folder.path)?.totalMessages ?? 0) !== folder.messageCount,
  ).length + [...folders.keys()].filter((path) => !expectedFolderCounts.has(path)).length;
  if (folderMismatchCount > 0) throw new Error('Metadata folder totals do not reconcile with folder-summary.json.');
  if (dated + undated + invalid !== totalRecords) throw new Error('Date classification totals do not reconcile.');
  if (earliestMonth === undefined || latestMonth === undefined) throw new Error('No usable dates were found.');

  const monthlyMaps = new Map<number, { count: number; folders: Set<string> }>();
  const annualMaps = new Map<number, { count: number; folders: Set<string> }>();
  for (const [folderPath, folder] of folders) {
    for (const [index, count] of folder.monthCounts) {
      const monthly = monthlyMaps.get(index) ?? { count: 0, folders: new Set<string>() };
      monthly.count += count;
      monthly.folders.add(folderPath);
      monthlyMaps.set(index, monthly);
    }
    for (const [year, count] of folder.yearCounts) {
      const annual = annualMaps.get(year) ?? { count: 0, folders: new Set<string>() };
      annual.count += count;
      annual.folders.add(folderPath);
      annualMaps.set(year, annual);
    }
  }

  const lifecycles = [...folders.entries()]
    .filter(([, folder]) => folder.totalMessages > 0)
    .map(([folderPath, folder]) => {
      const activeMonths = [...folder.monthCounts.keys()].sort((left, right) => left - right);
      const first = activeMonths[0];
      const last = activeMonths.at(-1);
      let longestGap = 0;
      let revivals = 0;
      for (let index = 1; index < activeMonths.length; index += 1) {
        const inactiveGap = (activeMonths[index] ?? 0) - (activeMonths[index - 1] ?? 0) - 1;
        longestGap = Math.max(longestGap, inactiveGap);
        if (inactiveGap >= 12) revivals += 1;
      }
      const peak = [...folder.monthCounts.entries()].sort(
        ([leftMonth, leftCount], [rightMonth, rightCount]) => rightCount - leftCount || leftMonth - rightMonth,
      )[0];
      return {
        folderPath,
        totalMessages: folder.totalMessages,
        ...(first === undefined ? {} : { firstObservedYearMonth: monthKey(first) }),
        ...(last === undefined ? {} : { lastObservedYearMonth: monthKey(last) }),
        activeMonthCount: activeMonths.length,
        observedSpanMonths: first === undefined || last === undefined ? 0 : last - first + 1,
        ...(peak === undefined ? {} : { peakYearMonth: monthKey(peak[0]) }),
        peakMonthMessageCount: peak?.[1] ?? 0,
        longestInactivityGapMonths: longestGap,
        revivalCount: revivals,
      };
    })
    .sort((left, right) => compareText(left.folderPath, right.folderPath));

  const firstYears = new Map<number, number>();
  const lastYears = new Map<number, number>();
  for (const lifecycle of lifecycles) {
    if (lifecycle.firstObservedYearMonth !== undefined) {
      const year = Number(lifecycle.firstObservedYearMonth.slice(0, 4));
      firstYears.set(year, (firstYears.get(year) ?? 0) + 1);
    }
    if (lifecycle.lastObservedYearMonth !== undefined) {
      const year = Number(lifecycle.lastObservedYearMonth.slice(0, 4));
      lastYears.set(year, (lastYears.get(year) ?? 0) + 1);
    }
  }

  const annualActivity = [...annualMaps.entries()]
    .sort(([left], [right]) => left - right)
    .map(([year, value]) => ({
      year,
      messageCount: value.count,
      percentageOfDatedMessages: Number(((value.count / dated) * 100).toFixed(4)),
      activeFolderCount: value.folders.size,
      newlyObservedFolderCount: firstYears.get(year) ?? 0,
      lastObservedFolderCount: lastYears.get(year) ?? 0,
    }));

  const monthlyActivity = [];
  for (let index = earliestMonth; index <= latestMonth; index += 1) {
    const key = monthKey(index);
    const value = monthlyMaps.get(index);
    monthlyActivity.push({
      yearMonth: key,
      year: Number(key.slice(0, 4)),
      month: Number(key.slice(5, 7)),
      messageCount: value?.count ?? 0,
      activeFolderCount: value?.folders.size ?? 0,
    });
  }

  const monthCounts = monthlyActivity.map((month) => month.messageCount);
  const medianMonthlyCount = median(monthCounts);
  const medianAbsoluteDeviation = median(monthCounts.map((count) => Math.abs(count - medianMonthlyCount)));
  const threshold = medianMonthlyCount + 3 * medianAbsoluteDeviation;
  const pulseAvailable = monthlyActivity.length >= 24 && medianAbsoluteDeviation > 0;
  const flaggedMonths = pulseAvailable
    ? monthlyActivity.filter((month) => month.messageCount > threshold).map(({ yearMonth, messageCount }) => ({ yearMonth, messageCount }))
    : [];

  const annualTotal = annualActivity.reduce((total, year) => total + year.messageCount, 0);
  const monthlyTotal = monthlyActivity.reduce((total, month) => total + month.messageCount, 0);
  const folderTotal = lifecycles.reduce((total, folder) => total + folder.totalMessages, 0);
  const statusTotal = statuses.complete + statuses.partial + statuses.failed;
  const passed = annualTotal === dated && monthlyTotal === dated && folderTotal === folderSummary.totalMessages &&
    statusTotal === totalRecords && folderMismatchCount === 0 && sourcePaths.size === totalRecords;
  if (!passed) throw new Error('Activity reconciliation failed.');

  const topFolderYearCombinations = [...folders.entries()]
    .flatMap(([folderPath, folder]) => [...folder.yearCounts.entries()].map(([year, messageCount]) => ({ folderPath, year, messageCount })))
    .sort((left, right) => right.messageCount - left.messageCount || left.year - right.year || compareText(left.folderPath, right.folderPath))
    .slice(0, 20);

  return {
    overview: {
      totalRecords,
      recordsWithAcceptedDateParts: dated,
      recordsWithoutTimestamp: undated,
      recordsWithInvalidTimestamp: invalid,
      recordsWithoutUsableDates: undated + invalid,
      earliestYearMonth: monthKey(earliestMonth),
      latestYearMonth: monthKey(latestMonth),
      distinctYears: annualActivity.length,
      distinctYearMonths: monthlyMaps.size,
      totalFolders: folderSummary.totalFolders,
      foldersContainingMessages: folderSummary.folders.filter((folder) => folder.messageCount > 0).length,
      emptyFolders: folderSummary.folders.filter((folder) => folder.messageCount === 0).length,
      archiveEntries: archiveSummary.totalEntries,
      metadataStatuses: statuses,
    },
    annualActivity,
    monthlyActivity,
    busiestPeriods: {
      topYearMonths: [...monthlyActivity]
        .sort((left, right) => right.messageCount - left.messageCount || compareText(left.yearMonth, right.yearMonth))
        .slice(0, 12)
        .map(({ yearMonth, messageCount }) => ({ yearMonth, messageCount })),
      topYears: [...annualActivity]
        .sort((left, right) => right.messageCount - left.messageCount || left.year - right.year)
        .slice(0, 10)
        .map(({ year, messageCount }) => ({ year, messageCount })),
    },
    folderLifecycles: lifecycles,
    folderChangeOverTime: {
      foldersFirstObservedByYear: [...firstYears.entries()].sort(([left], [right]) => left - right).map(([year, folderCount]) => ({ year, folderCount })),
      foldersLastObservedByYear: [...lastYears.entries()].sort(([left], [right]) => left - right).map(([year, folderCount]) => ({ year, folderCount })),
      activeFoldersByYear: annualActivity.map(({ year, activeFolderCount }) => ({ year, folderCount: activeFolderCount })),
      topFolderYearCombinations,
      foldersWithLongestObservedSpans: lifecycles.map(({ folderPath, observedSpanMonths }) => ({ folderPath, observedSpanMonths }))
        .sort((left, right) => right.observedSpanMonths - left.observedSpanMonths || compareText(left.folderPath, right.folderPath)).slice(0, 20),
      foldersWithMostRevivals: lifecycles.map(({ folderPath, revivalCount }) => ({ folderPath, revivalCount }))
        .sort((left, right) => right.revivalCount - left.revivalCount || compareText(left.folderPath, right.folderPath)).slice(0, 20),
    },
    activityPulses: {
      method: pulseAvailable ? 'monthly-count-greater-than-median-plus-3-mad' : 'omitted',
      ...(pulseAvailable ? { medianMonthlyCount, medianAbsoluteDeviation, threshold } : {}),
      flaggedMonths,
    },
    reconciliation: {
      uniqueSourceEntryPaths: sourcePaths.size,
      duplicateSourceEntryPaths: duplicates,
      datedPlusUndatedPlusInvalid: dated + undated + invalid,
      annualMessageTotal: annualTotal,
      monthlyMessageTotal: monthlyTotal,
      folderMessageTotal: folderTotal,
      expectedFolderMessageTotal: folderSummary.totalMessages,
      folderMismatchCount,
      metadataStatusTotal: statusTotal,
      passed,
    },
  };
}

export async function writePrivateActivitySummary(
  summary: ActivitySummary,
  outputPath = resolve('working/activity-summary.json'),
): Promise<void> {
  const outputDirectory = resolve(outputPath, '..');
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${outputPath}.${String(process.pid)}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, outputPath);
}
