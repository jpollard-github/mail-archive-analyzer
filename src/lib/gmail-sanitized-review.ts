import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { generateGmailCoverageReport } from './gmail-coverage-report.js';
import { privacyScan } from './sanitized-review.js';

type PrivateValue = { kind: 'label' | 'other'; value: string };
const privateKeys = new Set(['path', 'folderPath', 'sourceEntryPath', 'name', 'rawName', 'address', 'normalizedAddress', 'domain', 'messageId', 'sourceArchiveId', 'sourceMemberId', 'raw', 'label']);
const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;

export function collectGmailPrivateValues(source: unknown): PrivateValue[] {
  if (Array.isArray(source)) return source.flatMap(collectGmailPrivateValues);
  if (typeof source !== 'object' || source === null) return [];
  return Object.entries(source).flatMap(([key, value]) => privateKeys.has(key) && typeof value === 'string' && value.length >= 3 ? [{ kind: key === 'label' ? 'label' as const : 'other' as const, value }] : collectGmailPrivateValues(value));
}

const occurrences = (content: string, value: string): number => value ? content.split(value).length - 1 : 0;

export function privacyScanGmailOutputs(outputs: Record<string, string>, privateValues: PrivateValue[], allowedHtmlLabelBaseline: Record<string, string> = {}): void {
  const other = [...new Set(privateValues.filter((item) => item.kind === 'other').map((item) => item.value))];
  const labels = [...new Set(privateValues.filter((item) => item.kind === 'label').map((item) => item.value))];
  privacyScan(outputs, other);
  const nonHtml = Object.fromEntries(Object.entries(outputs).filter(([name]) => !name.endsWith('.html')));
  privacyScan(nonHtml, labels);
  for (const [name, content] of Object.entries(outputs).filter(([file]) => file.endsWith('.html'))) {
    const baseline = allowedHtmlLabelBaseline[name] ?? '';
    for (const label of labels) if (occurrences(content, label) > occurrences(baseline, label)) throw new Error(`Sanitized privacy scan failed for ${name}.`);
  }
}

export async function exportSanitizedGmailReview(paths: { inventory: string; coverage: string; overlap: string; diagnostics: string; output: string }): Promise<{ outputDirectory: string; files: number; sizeBytes: number; privacyScan: 'passed' }> {
  const inventoryRaw = await json(paths.inventory); const coverageRaw = await json(paths.coverage); const overlap = await json(paths.overlap); const diagnostics = await json(paths.diagnostics);
  const archives = (inventoryRaw.archives as Array<Record<string, unknown>>).map((archive, index) => ({ partId: `Part-${String(index + 1).padStart(3, '0')}`, sizeBytes: archive.sizeBytes, entryCount: archive.entryCount, directoryCount: archive.directoryCount, fileCount: archive.fileCount, summedCompressedMemberBytes: archive.summedCompressedMemberBytes, summedUncompressedMemberBytes: archive.summedUncompressedMemberBytes, crcMetadataPresentCount: archive.crcMetadataPresentCount, families: archive.families }));
  const inventory = { version: 1, archiveCount: inventoryRaw.archiveCount, archives, totalEntries: inventoryRaw.totalEntries, totalDirectoryEntries: inventoryRaw.totalDirectoryEntries, totalFileEntries: inventoryRaw.totalFileEntries, summedCompressedMemberBytes: inventoryRaw.summedCompressedMemberBytes, summedUncompressedMemberBytes: inventoryRaw.summedUncompressedMemberBytes, duplicateMemberPathCount: inventoryRaw.duplicateMemberPathCount, families: inventoryRaw.families, safety: inventoryRaw.safety };
  const gmail = coverageRaw.gmail as Record<string, unknown>; const labels = gmail.labels as Array<Record<string, unknown>>; const safeLabels = labels.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'label'))); const coverage = { ...coverageRaw, gmail: { ...gmail, labels: safeLabels } };
  if (safeLabels.some((row) => Object.hasOwn(row, 'label'))) throw new Error('Sanitized Gmail label removal failed.');
  const html = generateGmailCoverageReport(coverage as never, false, diagnostics as never);
  if (/decodeBase64Utf8|data-labels-revealed|Reveal Gmail label/i.test(html)) throw new Error('Sanitized Gmail report contains reveal data.');
  const outputs: Record<string, string> = {
    'takeout-inventory.sanitized.json': `${JSON.stringify(inventory, null, 2)}\n`,
    'gmail-coverage-summary.sanitized.json': `${JSON.stringify(coverage, null, 2)}\n`,
    'gmail-outlook-overlap.sanitized.json': `${JSON.stringify(overlap, null, 2)}\n`,
    'gmail-closeout-diagnostics.sanitized.json': `${JSON.stringify(diagnostics, null, 2)}\n`,
    'gmail-coverage-report.masked.html': html,
    'README.md': '# Sanitized Gmail coverage review\n\nCounts, year/month coverage, direction totals, exact-overlap aggregates, closeout diagnostics, and stable masked labels only. No reveal payload or private source values are included.\n',
  };
  const privateValues = [...collectGmailPrivateValues(inventoryRaw), ...collectGmailPrivateValues(coverageRaw)];
  privacyScanGmailOutputs(outputs, privateValues, { 'gmail-coverage-report.masked.html': html });
  await mkdir(paths.output, { recursive: true, mode: 0o700 });
  for (const [name, content] of Object.entries(outputs)) await writeFile(join(paths.output, name), content, { mode: 0o600 });
  return { outputDirectory: paths.output, files: Object.keys(outputs).length, sizeBytes: Object.values(outputs).reduce((sum, content) => sum + Buffer.byteLength(content), 0), privacyScan: 'passed' };
}

export const defaultSanitizedGmailPaths = { inventory: resolve('working/google-takeout-inventory.json'), coverage: resolve('working/gmail-coverage-summary.json'), overlap: resolve('working/gmail-outlook-overlap.json'), diagnostics: resolve('working/gmail-closeout-diagnostics.json'), output: resolve('working/sanitized-review/gmail') };
