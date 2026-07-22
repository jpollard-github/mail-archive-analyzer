import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

type Timeline = Record<string, unknown> & { key: string; totalMessages: number };
const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;

function safeHtml(title: string, heading: string, body: string): string { return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';img-src 'none';font-src 'none';connect-src 'none'"><title>${title}</title><style>:root{color-scheme:dark;font-family:ui-monospace,monospace;background:#141512;color:#e8e2d2}body{margin:0}main{max-width:1100px;margin:auto;padding:40px 20px}h1{font-weight:500}p{color:#aaa38f}table{border-collapse:collapse;width:100%;font-size:.8rem}th,td{border-bottom:1px solid #3a3d32;padding:8px;text-align:right}th:first-child{text-align:left}</style></head><body><main><h1>${heading}</h1><p>Sanitized counts-only review. No reveal data is embedded.</p>${body}</main></body></html>\n`; }

export function sanitizeCorrespondentSummary(source: Record<string, unknown>): Record<string, unknown> {
  const timelines = source.correspondentTimelines as Timeline[]; const sorted = [...timelines].sort((a, b) => a.key.localeCompare(b.key)); const masks = new Map(sorted.map((row, index) => [row.key, `Contact-${String(index + 1).padStart(3, '0')}`]));
  const safeRows = sorted.map((row) => ({ contactId: masks.get(row.key), ...Object.fromEntries(Object.entries(row).filter(([key]) => !['key', 'displayLabel', 'maskedIdentifier'].includes(key))) }));
  const change = source.changeOverTime as { byYear?: Array<Record<string, unknown>>; monthlyUniqueCorrespondentCounts?: unknown[] };
  const byYear = (change.byYear ?? []).map((year) => ({ year: year.year, uniqueActiveCorrespondents: year.uniqueActiveCorrespondents, firstObservedCorrespondents: year.firstObservedCorrespondents, lastObservedCorrespondents: year.lastObservedCorrespondents, correspondentOccurrences: year.correspondentOccurrences, topCorrespondents: ((year.topCorrespondents ?? []) as Array<{ key: string; messageCount: number }>).map((row) => ({ contactId: masks.get(row.key), messageCount: row.messageCount })) }));
  const bulk = (source.bulkSourceCandidates as Timeline[]).map((row) => ({ contactId: masks.get(row.key), totalMessages: row.totalMessages, bulkSourceReasons: row.bulkSourceReasons }));
  return { version: 1, coverage: source.coverage, correspondentTimelines: safeRows, changeOverTime: { byYear, monthlyUniqueCorrespondentCounts: change.monthlyUniqueCorrespondentCounts }, bulkSourceCandidates: bulk, reconciliation: source.reconciliation };
}

export function sanitizeActivitySummary(source: Record<string, unknown>): Record<string, unknown> {
  const folders = source.folderLifecycles as Array<Record<string, unknown> & { folderPath: string }>; const masks = new Map([...folders].sort((a, b) => a.folderPath.localeCompare(b.folderPath)).map((row, index) => [row.folderPath, `Folder-${String(index + 1).padStart(3, '0')}`]));
  return { overview: source.overview, annualActivity: source.annualActivity, monthlyActivity: source.monthlyActivity, busiestPeriods: source.busiestPeriods, folderLifecycles: folders.map(({ folderPath, ...metrics }) => ({ folderId: masks.get(folderPath), ...metrics })), activityPulses: source.activityPulses, reconciliation: source.reconciliation };
}

function collectSensitive(source: unknown, parent = ''): string[] { if (Array.isArray(source)) return source.flatMap((value) => collectSensitive(value, parent)); if (typeof source !== 'object' || source === null) return []; return Object.entries(source).flatMap(([key, value]) => { const sensitive = ['key', 'displayLabel', 'folderPath', 'path', 'domain', 'address', 'normalizedAddress', 'rawName', 'name', 'messageId', 'sourceEntryPath', 'notes'].includes(key); return sensitive && typeof value === 'string' && value.length >= 4 ? [value] : collectSensitive(value, key); }); }

function stringValues(source: unknown): string[] {
  if (typeof source === 'string') return [source];
  if (Array.isArray(source)) return source.flatMap(stringValues);
  if (typeof source !== 'object' || source === null) return [];
  return Object.values(source).flatMap(stringValues);
}

export function privacyScan(outputs: Record<string, string>, forbidden: string[]): void {
  for (const [path, content] of Object.entries(outputs)) {
    if (/https?:\/\//i.test(content) || /data-(?:contacts|folders)-revealed|Reveal names|Reveal folder/i.test(content)) throw new Error(`Sanitized privacy scan failed for ${path}.`);
    let searchable = [content];
    if (path.endsWith('.json')) {
      try { searchable = stringValues(JSON.parse(content) as unknown); } catch { throw new Error(`Sanitized privacy scan failed for ${path}.`); }
    }
    for (const value of forbidden) if (value && searchable.some((candidate) => candidate.includes(value))) throw new Error(`Sanitized privacy scan failed for ${path}.`);
  }
}

export async function exportSanitizedReview(paths: { activity: string; archive: string; correspondent: string; unicode: string; output: string }): Promise<{ outputDirectory: string; files: number; sizeBytes: number; privacyScan: 'passed' }> {
  const activityRaw = await json(paths.activity); const archiveRaw = await json(paths.archive); const archive = Object.fromEntries(Object.entries(archiveRaw).filter(([key]) => key !== 'archiveFileName')); const correspondentRaw = await json(paths.correspondent); const unicode = await json(paths.unicode); const activity = sanitizeActivitySummary(activityRaw); const correspondent = sanitizeCorrespondentSummary(correspondentRaw);
  const timeline = correspondent.correspondentTimelines as Array<Record<string, unknown>>; const folderRows = activity.folderLifecycles as Array<Record<string, unknown>>;
  const correspondentHtml = safeHtml('Sanitized Correspondent Review', 'Correspondent timeline', `<table><thead><tr><th>Contact</th><th>Messages</th><th>Active years</th><th>Revivals</th></tr></thead><tbody>${timeline.map((row) => `<tr><th>${String(row.contactId)}</th><td>${String(row.totalMessages)}</td><td>${String(row.activeYearCount)}</td><td>${String(row.revivalCount)}</td></tr>`).join('')}</tbody></table>`);
  const activityHtml = safeHtml('Sanitized Activity Review', 'Mail activity', `<table><thead><tr><th>Folder</th><th>Messages</th><th>Active months</th></tr></thead><tbody>${folderRows.map((row) => `<tr><th>${String(row.folderId)}</th><td>${String(row.totalMessages)}</td><td>${String(row.activeMonthCount)}</td></tr>`).join('')}</tbody></table>`);
  const outputs: Record<string, string> = { 'activity-summary.sanitized.json': `${JSON.stringify(activity, null, 2)}\n`, 'archive-family-summary.sanitized.json': `${JSON.stringify(archive, null, 2)}\n`, 'correspondent-summary.sanitized.json': `${JSON.stringify(correspondent, null, 2)}\n`, 'correspondent-unicode-audit.sanitized.json': `${JSON.stringify(unicode, null, 2)}\n`, 'mail-activity-report.masked.html': activityHtml, 'mail-correspondent-report.masked.html': correspondentHtml, 'README.md': '# Sanitized mail archive review\n\nCounts, year/month observations, and stable masked identifiers only. No reveal payloads or private configuration are included.\n' };
  privacyScan(outputs, [...collectSensitive(activityRaw), ...collectSensitive(correspondentRaw)]); await mkdir(paths.output, { recursive: true, mode: 0o700 }); for (const [name, content] of Object.entries(outputs)) await writeFile(join(paths.output, name), content, { mode: 0o600 }); return { outputDirectory: paths.output, files: Object.keys(outputs).length, sizeBytes: Object.values(outputs).reduce((sum, content) => sum + Buffer.byteLength(content), 0), privacyScan: 'passed' };
}

export const defaultSanitizedPaths = { activity: resolve('working/activity-summary.json'), archive: resolve('working/archive-family-summary.json'), correspondent: resolve('working/correspondent-summary.json'), unicode: resolve('working/correspondent-unicode-audit.sanitized.json'), output: resolve('working/sanitized-review') };
