import { inspectArchive } from '../lib/archive-inspection.js';

const archivePath = process.argv[2];
if (archivePath === undefined) {
  console.error('Usage: npm run archive:inspect -- <path-to-archive>');
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(await inspectArchive(archivePath), null, 2));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Archive inspection failed: ${message}`);
    process.exitCode = 1;
  }
}

