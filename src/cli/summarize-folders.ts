import { resolve } from 'node:path';
import {
  listZipEntries,
  summarizeOlmEntries,
  writePrivateFolderSummary,
} from '../lib/folder-summary.js';

const archivePath = process.argv[2];
if (archivePath === undefined) {
  console.error('Usage: npm run archive:folders -- <path-to-archive>');
  process.exitCode = 1;
} else {
  try {
    const entries = await listZipEntries(archivePath);
    const summary = summarizeOlmEntries(archivePath, entries);
    if (summary.totalFolders === 0 || summary.totalMessages === 0) {
      throw new Error('No OLM mailbox folders or messages matched the proven archive layout.');
    }
    const outputPath = resolve('working/folder-summary.json');
    await writePrivateFolderSummary(summary, outputPath);
    console.log(
      JSON.stringify({
        outputPath: 'working/folder-summary.json',
        totalFolders: summary.totalFolders,
        totalMessages: summary.totalMessages,
      }),
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Folder enumeration failed: ${message}`);
    process.exitCode = 1;
  }
}
