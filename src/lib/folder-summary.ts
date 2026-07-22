import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const MESSAGE_DIRECTORY = 'com.microsoft.__Messages';
const MESSAGE_FILE_PATTERN = /^message_\d{5}\.xml$/;

export type FolderSummary = {
  archiveFileName: string;
  generatedAt: string;
  totalFolders: number;
  totalMessages: number;
  folders: Array<{ path: string; messageCount: number }>;
};

function comparePaths(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function summarizeOlmEntries(
  archiveFileName: string,
  entries: readonly string[],
  generatedAt = new Date().toISOString(),
): FolderSummary {
  const folderCounts = new Map<string, number>();

  for (const entry of entries) {
    const components = entry.split('/');
    const messageDirectoryIndex = components.indexOf(MESSAGE_DIRECTORY);
    const accountName =
      messageDirectoryIndex >= 2 && components[messageDirectoryIndex - 2] === 'Accounts'
        ? components[messageDirectoryIndex - 1]
        : messageDirectoryIndex === 1 && components[0] === 'Local'
          ? 'Local'
          : undefined;
    const entryName = components.at(-1) ?? '';
    const isDirectory = entryName === '';
    const folderParts = components.slice(
      messageDirectoryIndex + 1,
      isDirectory ? -1 : MESSAGE_FILE_PATTERN.test(entryName) ? -1 : components.length,
    );
    if (accountName === undefined || accountName.length === 0 || folderParts.length === 0) continue;

    const normalizedPath = [accountName, ...folderParts].join('/').normalize('NFC');
    if (isDirectory) {
      if (!folderCounts.has(normalizedPath)) folderCounts.set(normalizedPath, 0);
    } else if (MESSAGE_FILE_PATTERN.test(entryName)) {
      folderCounts.set(normalizedPath, (folderCounts.get(normalizedPath) ?? 0) + 1);
    }
  }

  const folders = [...folderCounts.entries()]
    .map(([path, messageCount]) => ({ path, messageCount }))
    .sort((left, right) => comparePaths(left.path, right.path));

  return {
    archiveFileName: basename(archiveFileName),
    generatedAt,
    totalFolders: folders.length,
    totalMessages: folders.reduce((total, folder) => total + folder.messageCount, 0),
    folders,
  };
}

export async function listZipEntries(archivePath: string): Promise<string[]> {
  const child = spawn('unzip', ['-Z1', archivePath], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
  const [exitCode] = (await once(child, 'close')) as [number | null];
  if (exitCode !== 0) {
    const detail = Buffer.concat(stderrChunks).toString('utf8').trim();
    throw new Error(`Unable to list OLM ZIP structure${detail === '' ? '' : `: ${detail}`}`);
  }

  return Buffer.concat(stdoutChunks)
    .toString('utf8')
    .split('\n')
    .filter((entry) => entry.length > 0);
}

export async function writePrivateFolderSummary(
  summary: FolderSummary,
  outputPath = resolve('working/folder-summary.json'),
): Promise<void> {
  const outputDirectory = resolve(outputPath, '..');
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${outputPath}.${String(process.pid)}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, outputPath);
}
