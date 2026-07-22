import { resolve } from 'node:path';
import { createActivityReport } from '../lib/activity-report.js';

try {
  const result = await createActivityReport(
    resolve('working/activity-summary.json'),
    resolve('working/archive-family-summary.json'),
  );
  console.log(JSON.stringify({
    outputPath: 'working/mail-activity-report.html',
    sizeBytes: result.sizeBytes,
    folderMaskingDefault: result.folderMaskingDefault,
    externalResources: result.externalResources,
  }));
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Activity report generation failed: ${message}`);
  process.exitCode = 1;
}

