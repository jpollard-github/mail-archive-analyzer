import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { generateGmailCoverageReport } from './gmail-coverage-report.js';
import { privacyScan } from './sanitized-review.js';

const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;

function sensitiveStrings(source: unknown): string[] {
  if (Array.isArray(source)) return source.flatMap(sensitiveStrings);
  if (typeof source !== 'object' || source === null) return [];
  return Object.entries(source).flatMap(([key, value]) => ['path', 'name', 'address', 'domain', 'messageId', 'sourceArchiveId', 'sourceMemberId', 'raw'].includes(key) && typeof value === 'string' && value.length >= 3 ? [value] : sensitiveStrings(value));
}

export async function exportSanitizedGmailReview(paths: { inventory: string; coverage: string; overlap: string; output: string }): Promise<{ outputDirectory: string; files: number; sizeBytes: number; privacyScan: 'passed' }> {
  const inventoryRaw = await json(paths.inventory); const coverageRaw = await json(paths.coverage); const overlap = await json(paths.overlap);
  const archives = (inventoryRaw.archives as Array<Record<string, unknown>>).map((archive, index) => ({ partId: `Part-${String(index + 1).padStart(3, '0')}`, sizeBytes: archive.sizeBytes, entryCount: archive.entryCount, directoryCount: archive.directoryCount, fileCount: archive.fileCount, summedCompressedMemberBytes: archive.summedCompressedMemberBytes, summedUncompressedMemberBytes: archive.summedUncompressedMemberBytes, crcMetadataPresentCount: archive.crcMetadataPresentCount, families: archive.families }));
  const inventory = { version: 1, archiveCount: inventoryRaw.archiveCount, archives, totalEntries: inventoryRaw.totalEntries, totalDirectoryEntries: inventoryRaw.totalDirectoryEntries, totalFileEntries: inventoryRaw.totalFileEntries, summedCompressedMemberBytes: inventoryRaw.summedCompressedMemberBytes, summedUncompressedMemberBytes: inventoryRaw.summedUncompressedMemberBytes, duplicateMemberPathCount: inventoryRaw.duplicateMemberPathCount, families: inventoryRaw.families, safety: inventoryRaw.safety };
  const gmail = coverageRaw.gmail as Record<string, unknown>; const labels = gmail.labels as Array<Record<string, unknown>>; const safeLabels = labels.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'label'))); const coverage = { ...coverageRaw, gmail: { ...gmail, labels: safeLabels } };
  if (safeLabels.some((row) => Object.hasOwn(row, 'label'))) throw new Error('Sanitized Gmail label removal failed.');
  const html = generateGmailCoverageReport(coverage as never, false);
  if (/decodeBase64Utf8|data-labels-revealed|Reveal Gmail label/i.test(html)) throw new Error('Sanitized Gmail report contains reveal data.');
  const outputs: Record<string, string> = { 'takeout-inventory.sanitized.json': `${JSON.stringify(inventory, null, 2)}\n`, 'gmail-coverage-summary.sanitized.json': `${JSON.stringify(coverage, null, 2)}\n`, 'gmail-outlook-overlap.sanitized.json': `${JSON.stringify(overlap, null, 2)}\n`, 'gmail-coverage-report.masked.html': html, 'README.md': '# Sanitized Gmail coverage review\n\nCounts, year/month coverage, direction totals, exact-overlap aggregates, and stable masked labels only. No reveal payload or private source values are included.\n' };
  privacyScan(outputs, [...sensitiveStrings(inventoryRaw), ...sensitiveStrings(coverageRaw)]); await mkdir(paths.output, { recursive: true, mode: 0o700 }); for (const [name, content] of Object.entries(outputs)) await writeFile(join(paths.output, name), content, { mode: 0o600 }); return { outputDirectory: paths.output, files: Object.keys(outputs).length, sizeBytes: Object.values(outputs).reduce((sum, content) => sum + Buffer.byteLength(content), 0), privacyScan: 'passed' };
}

export const defaultSanitizedGmailPaths = { inventory: resolve('working/google-takeout-inventory.json'), coverage: resolve('working/gmail-coverage-summary.json'), overlap: resolve('working/gmail-outlook-overlap.json'), output: resolve('working/sanitized-review/gmail') };
