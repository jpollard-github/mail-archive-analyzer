import { resolve } from 'node:path';
import { summarizeMetadataYears, writePrivateYearSummary } from '../lib/year-summary.js';

const inputPath = resolve(process.argv[2] ?? 'working/message-metadata.ndjson');
const outputPath = resolve('working/year-summary.json');
try {
  const summary = await summarizeMetadataYears(inputPath);
  await writePrivateYearSummary(summary, outputPath);
  console.log(
    JSON.stringify({
      outputPath: 'working/year-summary.json',
      totalRecords: summary.totalRecords,
      recordsWithYear: summary.recordsWithYear,
      recordsWithoutYear: summary.recordsWithoutYear,
      recordsWithInvalidYear: summary.recordsWithInvalidYear,
      earliestYear: summary.earliestYear,
      latestYear: summary.latestYear,
    }),
  );
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Year analysis failed: ${message}`);
  process.exitCode = 1;
}

