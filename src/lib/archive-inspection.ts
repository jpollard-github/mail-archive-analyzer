import { open, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, resolve } from 'node:path';

const LEADING_BYTE_COUNT = 32;

export type ArchiveInventory = {
  path: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  sizeHuman: string;
  modifiedAt: string;
  isRegularFile: boolean;
  leadingBytesHex: string;
};

export function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1_000) return `${String(sizeBytes)} B`;
  const units = ['kB', 'MB', 'GB', 'TB'] as const;
  let value = sizeBytes;
  let unitIndex = -1;
  do {
    value /= 1_000;
    unitIndex += 1;
  } while (value >= 1_000 && unitIndex < units.length - 1);
  const unit = units[unitIndex];
  if (unit === undefined) throw new Error('Unable to select a byte-size unit.');
  return `${value.toFixed(2)} ${unit}`;
}

function shareablePath(inputPath: string, workingDirectory: string): string {
  const absolutePath = resolve(workingDirectory, inputPath);
  const relativePath = relative(workingDirectory, absolutePath);
  if (relativePath !== '' && !relativePath.startsWith('..') && !isAbsolute(relativePath)) return relativePath;
  return basename(absolutePath);
}

export async function inspectArchive(inputPath: string, workingDirectory = process.cwd()): Promise<ArchiveInventory> {
  const absolutePath = resolve(workingDirectory, inputPath);
  const metadata = await stat(absolutePath);
  const fileName = basename(absolutePath);
  let leadingBytesHex = '';
  if (metadata.isFile()) {
    const handle = await open(absolutePath, 'r');
    try {
      const buffer = Buffer.alloc(LEADING_BYTE_COUNT);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      leadingBytesHex = buffer.subarray(0, bytesRead).toString('hex');
    } finally {
      await handle.close();
    }
  }
  return {
    path: shareablePath(inputPath, workingDirectory),
    fileName,
    extension: extname(fileName).toLowerCase(),
    sizeBytes: metadata.size,
    sizeHuman: formatBytes(metadata.size),
    modifiedAt: metadata.mtime.toISOString(),
    isRegularFile: metadata.isFile(),
    leadingBytesHex,
  };
}
