import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { analyzeCorrespondenceArchaeology, comparisonWindowEligible, notableRelativeChange, NOTABLE_CONCENTRATION_POINT_CHANGE, NOTABLE_RATE_CHANGE } from '../src/lib/correspondence-archaeology.js';
import { generateCorrespondenceArchaeologyReport } from '../src/lib/correspondence-archaeology-report.js';
import { exportSanitizedCorrespondenceArchaeology, sanitizeCorrespondenceArchaeology, scanSanitizedArchaeology } from '../src/lib/correspondence-archaeology-sanitized.js';
import { decodeBase64Utf8 } from '../src/lib/correspondent-report.js';
import type { GmailDirectedRecord } from '../src/model/gmail-metadata.js';
import type { MessageCorrespondentRecord, MessageDirection } from '../src/model/correspondent-metadata.js';

const mailbox = (address: string | undefined, name: string) => ({ rawName: name, name, ...(address ? { address, normalizedAddress: address, domain: address.split('@')[1] } : {}) });
const gmail = (ordinal: number, key: string, year: number, month: number, direction: MessageDirection, name = 'Fixture Contact'): GmailDirectedRecord => ({ source: 'gmail-takeout', sourceArchiveId: 'fixture', sourceMemberId: 'mail', sourceOrdinal: ordinal, recordedAt: { raw: 'synthetic', year, month, day: 1, timezone: 'unknown' }, sender: mailbox(key.startsWith('name:') ? undefined : key, name), to: [mailbox('owner@example.invalid', 'Owner')], cc: [], bcc: [], gmailLabels: [], parseStatus: 'complete', warnings: [], direction, correspondentKeys: [key] });
const outlook = (id: string, key: string, year: number, month: number, direction: MessageDirection, name = 'Fixture Contact'): MessageCorrespondentRecord => ({ sourceEntryPath: id, folderPath: 'Synthetic/Folder', recordedAt: { value: `${String(year)}-${String(month).padStart(2, '0')}-01T12:00:00`, year, timezone: 'unknown' }, sender: mailbox(key.startsWith('name:') ? undefined : key, name), to: [mailbox('owner@example.invalid', 'Owner')], cc: [], bcc: [], direction, correspondentKeys: [key], parseStatus: 'complete', warnings: [] });

async function fixture(root: string): Promise<{ summaryPath: string; result: Record<string, unknown> }> {
  const gmailRows: GmailDirectedRecord[] = []; let ordinal = 0;
  for (const [year, month, direction] of [[2016, 1, 'sent'], [2016, 6, 'received'], [2017, 1, 'sent'], [2018, 1, 'received'], [2018, 6, 'sent']] as Array<[number, number, MessageDirection]>) gmailRows.push(gmail(++ordinal, 'lost@example.invalid', year, month, direction, 'José Example'));
  gmailRows.push(gmail(++ordinal, 'shared@example.invalid', 2019, 1, 'received', 'Shared Example'), gmail(++ordinal, 'name:display only', 2019, 2, 'unknown', 'Display Only'));
  for (let index = 0; index < 20; index += 1) gmailRows.push(gmail(++ordinal, 'bulk@example.invalid', 2018, index % 12 + 1, 'received', 'Bulk Fixture'));
  const outlookRows: MessageCorrespondentRecord[] = []; let outlookId = 0;
  for (let year = 2012; year <= 2023; year += 1) for (let month = 1; month <= 12; month += 1) { outlookId += 1; outlookRows.push(outlook(`outlook-${String(outlookId)}`, 'shared@example.invalid', year, month, year % 2 ? 'sent' : 'received', 'Shared Example')); }
  outlookId += 1; outlookRows.push(outlook(`outlook-${String(outlookId)}`, 'outlook-only@example.invalid', 2015, 1, 'sent', 'Outlook Only')); outlookId += 1; outlookRows.push(outlook(`outlook-${String(outlookId)}`, 'name:display only', 2015, 2, 'unknown', 'Display Only'));
  const gmailPath = join(root, 'gmail.ndjson'); const outlookPath = join(root, 'outlook.ndjson'); const gmailSummary = join(root, 'gmail-summary.json'); const outlookSummary = join(root, 'outlook-summary.json'); const coverage = join(root, 'coverage.json'); const summaryPath = join(root, 'summary.json'); const ghost = join(root, 'ghost.json');
  await writeFile(gmailPath, `${gmailRows.map((row) => JSON.stringify(row)).join('\n')}\n`); await writeFile(outlookPath, `${outlookRows.map((row) => JSON.stringify(row)).join('\n')}\n`); await writeFile(gmailSummary, JSON.stringify({ coverage: { totalMessageRows: gmailRows.length } })); await writeFile(outlookSummary, JSON.stringify({ coverage: { totalMessageRows: outlookRows.length } })); await writeFile(coverage, JSON.stringify({ coverage: { sharedExactAddressKeyCount: 1 }, exactAddressRows: [] }));
  const result = await analyzeCorrespondenceArchaeology({ gmailDirected: gmailPath, outlookDirected: outlookPath, gmailSummary, outlookSummary, sourceCoverage: coverage, output: summaryPath, ghostOutput: ghost }); return { summaryPath, result };
}

void test('archaeology keeps sources separate, scopes names, ranks transparently, and reconciles windows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'archaeology-')); try {
    const { result } = await fixture(root); const coverage = result.coverage as Record<string, unknown>; const reconciliation = result.reconciliation as Record<string, unknown>; const most = result.mostCorrespondence as { gmail: Record<string, Array<{ messageAppearances: number; reciprocity?: number }>>; outlook: Record<string, Array<{ messageAppearances: number }>>; sharedExactAddresses: Array<{ gmail: { messageAppearances: number }; outlook: { messageAppearances: number }; rankingValue: number }> }; const focus = result.focus2016To2019 as { outlookSameSourceWindows: Record<string, { eligible: boolean; activeMonthCount: number }>; descriptiveComparisons: Array<{ eligible: boolean }> }; const lookup = result.privateLookup as { gmail: Array<{ privateId: string; key: string }>; outlook: Array<{ privateId: string; key: string }> };
    const sharedRow = most.sharedExactAddresses[0]; const gmailTop = most.gmail.totalMessageAppearances?.[0]; const gmailReciprocal = most.gmail.mostReciprocalNonBulk?.[0]; const previous = focus.outlookSameSourceWindows.previous; const focusWindow = focus.outlookSameSourceWindows.focus; const next = focus.outlookSameSourceWindows.next; assert.ok(sharedRow && gmailTop && gmailReciprocal && previous && focusWindow && next);
    assert.equal(coverage.gmailMessageRows, 27); assert.equal(coverage.outlookMessageRows, 146); assert.equal(coverage.sharedExactAddressKeys, 1); assert.equal(reconciliation.sourceCountsKeptSeparate, true); assert.equal(reconciliation.canonicalMergedTotalPresent, false); assert.equal(sharedRow.gmail.messageAppearances, 1); assert.equal(sharedRow.outlook.messageAppearances, 144); assert.equal(sharedRow.rankingValue, 144); assert.equal(gmailTop.messageAppearances, 20); assert.ok((gmailReciprocal.reciprocity ?? 0) > 0); assert.equal(previous.eligible, true); assert.equal(focusWindow.activeMonthCount, 48); assert.equal(next.eligible, true); assert.ok(focus.descriptiveComparisons.every((row) => row.eligible)); assert.notEqual(lookup.gmail.find((row) => row.key === 'name:display only')?.privateId, lookup.outlook.find((row) => row.key === 'name:display only')?.privateId);
  } finally { await rm(root, { recursive: true, force: true }); }
});

void test('notable thresholds and zero denominators are explicit', () => {
  assert.equal(NOTABLE_RATE_CHANGE, 0.35); assert.equal(NOTABLE_CONCENTRATION_POINT_CHANGE, 0.10); assert.equal(notableRelativeChange(135, 100).notable, true); assert.equal(notableRelativeChange(134, 100).notable, false); assert.deepEqual(notableRelativeChange(4, 0), { notable: false, direction: 'increase', reason: 'zero-comparison-denominator' });
  assert.equal(comparisonWindowEligible('2012-01', '2023-12', 36, '2012-01', '2015-12'), true); assert.equal(comparisonWindowEligible('2013-01', '2023-12', 36, '2012-01', '2015-12'), false); assert.equal(comparisonWindowEligible('2012-01', '2023-12', 35, '2012-01', '2015-12'), false);
});

void test('lost-contact candidates are reciprocal, stale, deterministic, bulk-excluded, and retain last direction', async () => {
  const root = await mkdtemp(join(tmpdir(), 'archaeology-candidates-')); try {
    const { result } = await fixture(root); const candidates = result.lostContactCandidates as Array<{ key: string; score: number; lastObservedDirection: string; monthsSinceLastObservation: number }>; assert.equal(candidates.length, 1); const candidate = candidates[0]; assert.ok(candidate); assert.equal(candidate.key, 'lost@example.invalid'); assert.equal(candidate.lastObservedDirection, 'sent'); assert.ok(candidate.monthsSinceLastObservation >= 24); assert.ok(candidate.score > 0); assert.ok(!(result.lostContactCandidates as Array<{ key: string }>).some((row) => row.key === 'bulk@example.invalid')); assert.ok((result.surprisesInsideThisArchive as unknown[]).length > 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

void test('private report starts masked, reveals exact UTF-8, stays local, and preserves filters', async () => {
  const root = await mkdtemp(join(tmpdir(), 'archaeology-report-')); try {
    const { result } = await fixture(root); const html = generateCorrespondenceArchaeologyReport(result as never); assert.match(html, /data-mailboxes-revealed="false"/); assert.match(html, /TextDecoder\('utf-8',\{fatal:true\}\)/); assert.match(html, /row-filter/); assert.match(html, /presence-filter/); assert.doesNotMatch(html, /José Example|lost@example\.invalid|https?:\/\//); const payload = /decodeBase64Utf8\('([^']+)'\)/.exec(html)?.[1] ?? ''; assert.match(decodeBase64Utf8(payload), /José Example \| lost@example\.invalid/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

void test('GhostLynks evidence omits raw addresses and sanitized export is bounded, opaque, reveal-free, and fail-closed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'archaeology-sanitized-')); try {
    const { summaryPath, result } = await fixture(root); const ghostText = await readFile(join(root, 'ghost.json'), 'utf8'); assert.doesNotMatch(ghostText, /lost@example\.invalid|José Example/); assert.match(ghostText, /manualPersonId/);
    const sanitized = sanitizeCorrespondenceArchaeology(result as never) as unknown as { lostContactCandidates: Array<{ opaqueId: string }>; reconciliation: { detailedMonthlyHistoriesIncluded: boolean; revealPayloadIncluded: boolean } }; assert.match(sanitized.lostContactCandidates[0]?.opaqueId ?? '', /^Mailbox-\d{4}$/); assert.equal(sanitized.reconciliation.detailedMonthlyHistoriesIncluded, false); assert.equal(sanitized.reconciliation.revealPayloadIncluded, false);
    const output = join(root, 'sanitized'); const exported = await exportSanitizedCorrespondenceArchaeology(summaryPath, output); const html = await readFile(join(output, 'mail-correspondence-archaeology-report.masked.html'), 'utf8'); const combined = `${html}\n${await readFile(join(output, 'correspondence-archaeology-summary.sanitized.json'), 'utf8')}`; assert.equal(exported.files, 4); assert.doesNotMatch(combined, /lost@example\.invalid|José Example|<script|decodeBase64Utf8|Reveal private|https?:\/\//i); assert.throws(() => scanSanitizedArchaeology({ 'bad.html': '<p>José Example</p>' }, ['José Example']), /privacy scan failed/i);
  } finally { await rm(root, { recursive: true, force: true }); }
});
