import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

type PrivateSummary = {
  coverage: Record<string, unknown>; methodology: Record<string, unknown>;
  mostCorrespondence: { gmail: Record<string, Array<{ privateId: string; [key: string]: unknown }>>; outlook: Record<string, Array<{ privateId: string; [key: string]: unknown }>>; sharedExactAddresses: Array<{ privateId: string; key: string; displayLabel: string; [key: string]: unknown }> };
  focus2016To2019: Record<string, unknown>;
  lostContactCandidates: Array<{ privateId: string; key: string; displayLabel: string; [key: string]: unknown }>;
  surprisesInsideThisArchive: Array<{ privateId: string; [key: string]: unknown }>;
  privateLookup: Record<string, Array<{ privateId: string; key: string; displayLabel: string }>>;
  reconciliation: Record<string, unknown>;
};
type SanitizedSummary = { coverage: Record<string, unknown>; methodology: Record<string, unknown>; focus2016To2019: Record<string, unknown>; rankings: { gmail: Record<string, unknown[]>; outlook: Record<string, unknown[]>; sharedExactAddresses: unknown[] }; lostContactCandidates: unknown[]; surprisesInsideThisArchive: unknown[]; omittedRows: Record<string, number>; reconciliation: Record<string, unknown> };
const MAX_RANKING_ROWS = 15; const MAX_SHARED_ROWS = 20; const MAX_CANDIDATES = 40; const MAX_SURPRISES = 12;
const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const opaque = (index: number): string => `Mailbox-${String(index + 1).padStart(4, '0')}`;

function mapping(summary: PrivateSummary): Map<string, string> {
  const ids = new Set<string>(); for (const rows of Object.values(summary.privateLookup)) for (const row of rows) ids.add(row.privateId); for (const row of summary.lostContactCandidates) ids.add(row.privateId); for (const row of summary.surprisesInsideThisArchive) ids.add(row.privateId); return new Map([...ids].sort().map((id, index) => [id, opaque(index)]));
}
const replaceId = <T extends { privateId: string }>(row: T, ids: Map<string, string>): Omit<T, 'privateId'> & { opaqueId: string } => { const { privateId, ...rest } = row; return { ...rest, opaqueId: ids.get(privateId) ?? 'Mailbox-unknown' }; };
const stripPrivate = (value: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([key]) => !['key', 'displayLabel', 'privateId', 'evidence'].includes(key)));
const safeWithId = (value: { privateId: string; [key: string]: unknown }): { privateId: string; [key: string]: unknown } => ({ privateId: value.privateId, ...Object.fromEntries(Object.entries(value).filter(([key]) => !['key', 'displayLabel', 'privateId'].includes(key))) });

export function sanitizeCorrespondenceArchaeology(summary: PrivateSummary): SanitizedSummary {
  const ids = mapping(summary); const rankings = (source: Record<string, Array<{ privateId: string; [key: string]: unknown }>>): Record<string, unknown[]> => Object.fromEntries(Object.entries(source).map(([name, rows]) => [name, rows.slice(0, MAX_RANKING_ROWS).map((row) => replaceId(safeWithId(row), ids))]));
  const candidates = summary.lostContactCandidates.slice(0, MAX_CANDIDATES).map((row) => ({ ...stripPrivate(row), opaqueId: ids.get(row.privateId) })); const surprises = summary.surprisesInsideThisArchive.slice(0, MAX_SURPRISES).map((row) => ({ ...stripPrivate(row), opaqueId: ids.get(row.privateId) }));
  return { coverage: summary.coverage, methodology: summary.methodology, focus2016To2019: summary.focus2016To2019, rankings: { gmail: rankings(summary.mostCorrespondence.gmail), outlook: rankings(summary.mostCorrespondence.outlook), sharedExactAddresses: summary.mostCorrespondence.sharedExactAddresses.slice(0, MAX_SHARED_ROWS).map((row) => ({ ...stripPrivate(row), opaqueId: ids.get(row.privateId) })) }, lostContactCandidates: candidates, surprisesInsideThisArchive: surprises, omittedRows: { sharedExactAddresses: Math.max(0, summary.mostCorrespondence.sharedExactAddresses.length - MAX_SHARED_ROWS), lostContactCandidates: Math.max(0, summary.lostContactCandidates.length - MAX_CANDIDATES), surprises: Math.max(0, summary.surprisesInsideThisArchive.length - MAX_SURPRISES) }, reconciliation: { ...summary.reconciliation, sanitizedIdsAreExportLocal: true, detailedMonthlyHistoriesIncluded: false, revealPayloadIncluded: false } };
}

export function generateSanitizedArchaeologyReport(summary: SanitizedSummary): string {
  const candidates = summary.lostContactCandidates as Array<Record<string, unknown>>; const surprises = summary.surprisesInsideThisArchive as Array<Record<string, unknown>>;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';img-src 'none';font-src 'none';connect-src 'none'"><title>Sanitized Correspondence Archaeology</title><style>:root{color-scheme:dark;background:#11130f;color:#eee7d5;font-family:ui-monospace,monospace}body{max-width:1000px;margin:auto;padding:32px;line-height:1.5}p{color:#aaa48f}.card{border:1px solid #3e4335;padding:14px;margin:12px 0}table{width:100%;border-collapse:collapse;font-size:.82rem}th,td{padding:8px;border-bottom:1px solid #3e4335;text-align:right}th:first-child{text-align:left}.wrap{overflow:auto}</style></head><body><main><h1>Sanitized correspondence archaeology</h1><p>Reveal-free, bounded, source-separated aggregates. Opaque IDs are export-local and may change between exports.</p><h2>Coverage</h2><pre>${escapeHtml(JSON.stringify(summary.coverage, null, 2))}</pre><h2>Lost-contact candidates</h2><div class="wrap"><table><thead><tr><th>Opaque mailbox</th><th>Class</th><th>Presence</th><th>Score</th><th>First</th><th>Last</th></tr></thead><tbody>${candidates.map((row) => `<tr><th>${escapeHtml(String(row.opaqueId))}</th><td>${escapeHtml(String(row.candidateClass))}</td><td>${escapeHtml(String(row.sourcePresence))}</td><td>${escapeHtml(String(row.score))}</td><td>${escapeHtml(String(row.firstObservedYearMonth))}</td><td>${escapeHtml(String(row.lastObservedYearMonth))}</td></tr>`).join('')}</tbody></table></div><h2>Surprises inside this archive</h2>${surprises.map((row) => `<article class="card"><strong>${escapeHtml(String(row.type))}</strong> · ${escapeHtml(String(row.opaqueId))}<pre>${escapeHtml(JSON.stringify(row.metrics, null, 2))}</pre></article>`).join('')}<h2>Limitations</h2><ul><li>No names, addresses, domains, folders, labels, source paths, Message-IDs, or reveal payloads are included.</li><li>Gmail and Outlook counts remain separate.</li><li>Mailbox observations do not identify people or relationship meaning.</li></ul></main></body></html>\n`;
}

function privateValues(summary: PrivateSummary): string[] { const values = new Set<string>(); for (const rows of Object.values(summary.privateLookup)) for (const row of rows) { if (row.key.length >= 3) values.add(row.key); if (row.displayLabel.length >= 3) values.add(row.displayLabel); } return [...values]; }
const EMPTY: SanitizedSummary = { coverage: {}, methodology: {}, focus2016To2019: {}, rankings: { gmail: {}, outlook: {}, sharedExactAddresses: [] }, lostContactCandidates: [], surprisesInsideThisArchive: [], omittedRows: {}, reconciliation: {} };
const STATIC_BASELINE = generateSanitizedArchaeologyReport(EMPTY);
const STATIC_JSON_BASELINE = JSON.stringify(EMPTY);
const STATIC_CANDIDATE_BASELINE = JSON.stringify({ version: 1, candidates: [], omitted: 0 });
const STATIC_VOCABULARY = JSON.stringify({ sources: ['gmail', 'outlook', 'Gmail', 'Outlook'], presence: ['shared', 'gmail-only', 'outlook-only', 'source-scoped-name'], directions: ['sent', 'received', 'self', 'mixed', 'unknown'], classes: ['strong-dormant-reciprocal', 'once-frequent-now-silent', 'long-running-but-faded', 'gmail-only-buried-contact', 'outlook-only-buried-contact', 'returned-after-long-gap', 'brief-but-intense-correspondence'], reportTerms: ['Mailbox', 'Correspondence', 'GhostLynks'] });

export function scanSanitizedArchaeology(outputs: Record<string, string>, forbidden: string[]): void {
  const strings = (value: unknown): string[] => { if (typeof value === 'string') return [value]; if (Array.isArray(value)) return value.flatMap(strings); if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(strings); return []; };
  for (const [name, text] of Object.entries(outputs)) {
    if (/https?:\/\//iu.test(text) || /<script|decodeBase64Utf8|reveal (?:private|mailbox)|data-private/iu.test(text)) throw new Error(`Sanitized archaeology privacy scan failed for ${name}.`);
    const baseline = `${STATIC_BASELINE}\n${STATIC_JSON_BASELINE}\n${STATIC_CANDIDATE_BASELINE}\n${STATIC_VOCABULARY}`;
    const searchable = name.endsWith('.json') ? strings(JSON.parse(text) as unknown) : [text];
    for (const value of forbidden) if (searchable.some((item) => item.includes(value)) && !baseline.includes(value)) throw new Error(`Sanitized archaeology privacy scan failed for ${name}.`);
  }
}

export async function exportSanitizedCorrespondenceArchaeology(summaryPath: string, outputPath = resolve('working/sanitized-review/correspondence-archaeology')): Promise<{ outputDirectory: string; files: number; sizeBytes: number; privacyScan: 'passed' }> {
  const privateSummary = JSON.parse(await readFile(summaryPath, 'utf8')) as PrivateSummary; const sanitized = sanitizeCorrespondenceArchaeology(privateSummary); const json = `${JSON.stringify(sanitized, null, 2)}\n`; const candidates = `${JSON.stringify({ version: 1, candidates: sanitized.lostContactCandidates, omitted: sanitized.omittedRows.lostContactCandidates }, null, 2)}\n`; const html = generateSanitizedArchaeologyReport(sanitized); const readme = '# Sanitized correspondence archaeology\n\nReveal-free bounded aggregates with export-local opaque mailbox IDs. Gmail and Outlook remain separate. Detailed monthly histories and every private identifier are omitted.\n'; const outputs = { 'correspondence-archaeology-summary.sanitized.json': json, 'ghostlynks-candidates.sanitized.json': candidates, 'mail-correspondence-archaeology-report.masked.html': html, 'README.md': readme }; scanSanitizedArchaeology(outputs, privateValues(privateSummary));
  await mkdir(resolve(outputPath, '..'), { recursive: true, mode: 0o700 }); const temporary = `${outputPath}.${String(process.pid)}.tmp`; await rm(temporary, { recursive: true, force: true }); await mkdir(temporary, { recursive: true, mode: 0o700 }); for (const [name, text] of Object.entries(outputs)) await writeFile(join(temporary, name), text, { mode: 0o600 }); await rm(outputPath, { recursive: true, force: true }); await rename(temporary, outputPath); const sizes = await Promise.all(Object.keys(outputs).map((name) => stat(join(outputPath, name)).then((value) => value.size))); return { outputDirectory: outputPath, files: Object.keys(outputs).length, sizeBytes: sizes.reduce((sum, value) => sum + value, 0), privacyScan: 'passed' };
}
