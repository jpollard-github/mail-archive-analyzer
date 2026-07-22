import { createReadStream } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { MessageMetadataRecord, YearSummary } from '../model/message-metadata.js';

export const MIN_PLAUSIBLE_YEAR = 1900;
export const MAX_PLAUSIBLE_YEAR = 2100;

function comparePaths(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function parseRecord(line: string, lineNumber: number): MessageMetadataRecord {
  let value: unknown;
  try {
    value = JSON.parse(line) as unknown;
  } catch {
    throw new Error(`Invalid NDJSON at line ${String(lineNumber)}.`);
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('folderPath' in value) ||
    typeof value.folderPath !== 'string' ||
    !('sourceEntryPath' in value) ||
    typeof value.sourceEntryPath !== 'string'
  ) {
    throw new Error(`Invalid metadata record at line ${String(lineNumber)}.`);
  }
  return value as MessageMetadataRecord;
}

export async function summarizeMetadataYears(inputPath: string): Promise<YearSummary> {
  const yearFolders = new Map<number, Map<string, number>>();
  const invalidYears = new Map<number, number>();
  let totalRecords = 0;
  let recordsWithYear = 0;
  let recordsWithoutYear = 0;
  let recordsWithInvalidYear = 0;
  let lineNumber = 0;

  const lines = createInterface({
    input: createReadStream(inputPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const record = parseRecord(line, lineNumber);
    totalRecords += 1;
    const year = record.sentAt?.year;
    if (year === undefined) {
      recordsWithoutYear += 1;
      continue;
    }
    if (!Number.isInteger(year) || year < MIN_PLAUSIBLE_YEAR || year > MAX_PLAUSIBLE_YEAR) {
      recordsWithInvalidYear += 1;
      invalidYears.set(year, (invalidYears.get(year) ?? 0) + 1);
      continue;
    }
    recordsWithYear += 1;
    const folders = yearFolders.get(year) ?? new Map<string, number>();
    folders.set(record.folderPath, (folders.get(record.folderPath) ?? 0) + 1);
    yearFolders.set(year, folders);
  }

  if (totalRecords !== recordsWithYear + recordsWithoutYear + recordsWithInvalidYear) {
    throw new Error('Year classification totals do not reconcile.');
  }

  const years = [...yearFolders.entries()]
    .sort(([left], [right]) => left - right)
    .map(([year, folderCounts]) => {
      const folders = [...folderCounts.entries()]
        .map(([path, messageCount]) => ({ path, messageCount }))
        .sort((left, right) => comparePaths(left.path, right.path));
      return {
        year,
        messageCount: folders.reduce((total, folder) => total + folder.messageCount, 0),
        folders,
      };
    });
  const acceptedTotal = years.reduce((total, year) => total + year.messageCount, 0);
  if (acceptedTotal !== recordsWithYear) throw new Error('Year and folder totals do not reconcile.');

  const summary: YearSummary = {
    totalRecords,
    recordsWithYear,
    recordsWithoutYear,
    recordsWithInvalidYear,
    invalidYears: [...invalidYears.entries()]
      .sort(([left], [right]) => left - right)
      .map(([year, messageCount]) => ({ year, messageCount })),
    years,
  };
  const firstYear = years[0];
  const lastYear = years.at(-1);
  if (firstYear !== undefined && lastYear !== undefined) {
    summary.earliestYear = firstYear.year;
    summary.latestYear = lastYear.year;
  }
  return summary;
}

export async function writePrivateYearSummary(
  summary: YearSummary,
  outputPath = resolve('working/year-summary.json'),
): Promise<void> {
  const outputDirectory = resolve(outputPath, '..');
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${outputPath}.${String(process.pid)}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, outputPath);
}
