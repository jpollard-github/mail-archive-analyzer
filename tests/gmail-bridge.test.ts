import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { analyzeGmailCoverage } from '../src/lib/gmail-coverage.js';
import { generateGmailCoverageReport } from '../src/lib/gmail-coverage-report.js';
import { analyzeGmailDirection } from '../src/lib/gmail-direction.js';
import { analyzeGmailOutlookOverlap, normalizeMessageId } from '../src/lib/gmail-overlap.js';
import { exportSanitizedGmailReview } from '../src/lib/gmail-sanitized-review.js';
import { decodeBase64Utf8 } from '../src/lib/correspondent-report.js';
import type { GmailDirectedRecord, GmailMessageMetadataRecord } from '../src/model/gmail-metadata.js';
import type { MessageCorrespondentRecord } from '../src/model/correspondent-metadata.js';

const mailbox = (address: string, name = 'Fixture Person') => ({ rawName: name, name, address, normalizedAddress: address.toLowerCase(), domain: 'example.invalid' });
const gmail = (ordinal: number, overrides: Partial<GmailMessageMetadataRecord> = {}): GmailMessageMetadataRecord => ({ source: 'gmail-takeout', sourceArchiveId: 'takeout-part-001', sourceMemberId: 'mail-member-001', sourceOrdinal: ordinal, recordedAt: { raw: 'Mon, 1 Jan 2018 00:00:00 -0500', year: 2018, month: 1, day: 1, hour: 0, minute: 0, second: 0, timezone: 'explicit-offset' }, sender: mailbox('other@example.invalid'), to: [mailbox('owner@example.invalid')], cc: [], bcc: [], gmailLabels: ['Secret Label'], parseStatus: 'complete', warnings: [], ...overrides });
const outlook = (path: string, messageId: string | undefined): MessageCorrespondentRecord => ({ sourceEntryPath: path, folderPath: 'Fixture/Folder', ...(messageId ? { messageId } : {}), recordedAt: { value: '2018-01-01T00:00:00', year: 2018, timezone: 'unknown' }, sender: mailbox('other@example.invalid'), to: [mailbox('owner@example.invalid')], cc: [], bcc: [], direction: 'received', correspondentKeys: ['other@example.invalid'], parseStatus: 'complete', warnings: [] });

void test('Message-ID normalization is conservative and preserves local-part case', () => {
  assert.equal(normalizeMessageId(' \r\n <Case.Local@EXAMPLE.INVALID> '), 'Case.Local@example.invalid');
  assert.equal(normalizeMessageId('<case.local@EXAMPLE.INVALID>'), 'case.local@example.invalid');
  assert.equal(normalizeMessageId('<broken>'), undefined); assert.equal(normalizeMessageId('<a@b><c@d>'), undefined); assert.equal(normalizeMessageId(undefined), undefined);
});

void test('Gmail direction reuses identities, reconciles, and never auto-selects candidates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gmail-direction-')); try {
    const input = join(root, 'input.ndjson'); const identities = join(root, 'identities.json'); const output = join(root, 'output.ndjson'); const candidates = join(root, 'candidates.json');
    const missingSender = gmail(5, { to: [] }); delete missingSender.sender; const rows = [gmail(1, { sender: mailbox('owner@example.invalid'), to: [mailbox('other@example.invalid')] }), gmail(2), gmail(3, { sender: mailbox('owner@example.invalid'), to: [mailbox('owner@example.invalid')] }), gmail(4, { sender: mailbox('owner@example.invalid'), to: [mailbox('owner@example.invalid'), mailbox('other@example.invalid')] }), missingSender];
    await writeFile(input, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`); await writeFile(identities, JSON.stringify({ version: 1, identities: [{ addresses: ['owner@example.invalid'], aliases: [] }] }));
    const result = await analyzeGmailDirection(input, identities, output, candidates); const directed = (await readFile(output, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as GmailDirectedRecord); const review = JSON.parse(await readFile(candidates, 'utf8')) as { candidates: Array<{ selected: boolean }> };
    assert.deepEqual(result.directionCounts, { sent: 1, received: 1, self: 1, mixed: 1, unknown: 1 }); assert.ok(directed.every((row) => !row.correspondentKeys.includes('owner@example.invalid'))); assert.ok(review.candidates.every((row) => !row.selected));
  } finally { await rm(root, { recursive: true, force: true }); }
});

void test('exact overlap reports duplicates and collisions without merging', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gmail-overlap-')); try {
    const gmailPath = join(root, 'gmail.ndjson'); const outlookPath = join(root, 'outlook.ndjson'); const output = join(root, 'overlap.json');
    const gmailRows = [gmail(1, { messageId: '<One@EXAMPLE.INVALID>' }), gmail(2, { messageId: '<Many@example.invalid>' }), gmail(3, { messageId: '<Many@example.invalid>' }), gmail(4)].map((row) => ({ ...row, direction: 'received' as const, correspondentKeys: ['other@example.invalid'] }));
    const outlookRows = [outlook('one', '<One@example.invalid>'), outlook('many-a', '<Many@EXAMPLE.INVALID>'), outlook('many-b', '<Many@example.invalid>'), outlook('missing', undefined)];
    await writeFile(gmailPath, `${gmailRows.map((row) => JSON.stringify(row)).join('\n')}\n`); await writeFile(outlookPath, `${outlookRows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    const result = await analyzeGmailOutlookOverlap(gmailPath, outlookPath, output);
    assert.equal(result.exactNormalizedMessageIdMatches, 2); assert.equal(result.exactMatchedRecordPairs, 3); assert.deepEqual(result.duplicateMessageIds, { gmail: 1, outlook: 1 }); assert.deepEqual(result.collisions, { oneGmailToManyOutlook: 0, oneOutlookToManyGmail: 0, manyToMany: 1 }); assert.equal((result.reconciliation as { passed: boolean }).passed, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

void test('coverage computes lower-bound counts and fixed 2017-2019 months', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gmail-coverage-')); try {
    const gmailPath = join(root, 'gmail.ndjson'); const outlookPath = join(root, 'outlook.ndjson'); const overlapPath = join(root, 'overlap.json'); const inventoryPath = join(root, 'inventory.json'); const output = join(root, 'coverage.json');
    const gmailRows = [gmail(1), gmail(2, { recordedAt: { raw: 'Tue, 1 Jan 2019 00:00:00 -0500', year: 2019, month: 1, day: 1, timezone: 'explicit-offset' }, gmailLabels: ['Secret Label', 'Second Label'] })].map((row) => ({ ...row, direction: 'received' as const, correspondentKeys: ['other@example.invalid'] }));
    await writeFile(gmailPath, `${gmailRows.map((row) => JSON.stringify(row)).join('\n')}\n`); await writeFile(outlookPath, `${JSON.stringify(outlook('outlook', '<one@example.invalid>'))}\n`); await writeFile(overlapPath, JSON.stringify({ exactMatchedRecordPairs: 1, overlapByRecordedYearMonth: [{ yearMonth: '2018-01', count: 1 }] })); await writeFile(inventoryPath, JSON.stringify({ archiveCount: 2, families: [{ family: 'mail-mbox', entryCount: 1, compressedBytes: 1, uncompressedBytes: 2 }] }));
    const result = await analyzeGmailCoverage(gmailPath, outlookPath, overlapPath, inventoryPath, output); const focus = result.focus2017To2019 as { months: unknown[]; totalLowerBoundIncreaseFromGmail: number }; const comparison = result.comparison as { lowerBoundDeduplicatedCount: number };
    assert.equal(focus.months.length, 36); assert.equal(focus.totalLowerBoundIncreaseFromGmail, 1); assert.equal(comparison.lowerBoundDeduplicatedCount, 2); assert.equal((result.reconciliation as { passed: boolean }).passed, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

void test('Gmail report is deterministic, masked, UTF-8 safe, and sanitized export removes secrets', async () => {
  const summary = { gmail: { totalRows: 2, statuses: { complete: 2, partial: 0, failed: 0 }, dates: { earliestYearMonth: '2018-01', latestYearMonth: '2019-01' }, directionCounts: { sent: 0, received: 2, self: 0, mixed: 0, unknown: 0 }, distinctLabelCount: 1, labels: [{ maskedId: 'Label-001', label: 'José 李 Label', messageCount: 2, firstObservedYearMonth: '2018-01', lastObservedYearMonth: '2019-01', activeMonthCount: 2 }] }, outlook: { totalRows: 1 }, comparison: { years: [{ year: 2018, gmailCount: 1, outlookCount: 1, exactOverlapCount: 1 }], exactMatchedRecordPairs: 1, lowerBoundDeduplicatedCount: 2 }, focus2017To2019: { months: [{ yearMonth: '2018-01', outlookRawCount: 1, gmailRawCount: 1, exactOverlapCount: 1, lowerBoundDeduplicatedCount: 1 }], totalLowerBoundIncreaseFromGmail: 1 }, overlap: { exactNormalizedMessageIdMatches: 1, exactMatchedRecordPairs: 1, duplicateMessageIds: { gmail: 0, outlook: 0 }, collisions: { oneGmailToManyOutlook: 0, oneOutlookToManyGmail: 0, manyToMany: 0 } }, takeoutInventory: { archiveCount: 2, families: [{ family: 'mail-mbox', entryCount: 1, compressedBytes: 1, uncompressedBytes: 2 }, { family: 'calendar', entryCount: 1, compressedBytes: 1, uncompressedBytes: 2 }, { family: 'contacts', entryCount: 1, compressedBytes: 1, uncompressedBytes: 2 }] } };
  const html = generateGmailCoverageReport(summary, true); assert.equal(html, generateGmailCoverageReport(summary, true)); assert.match(html, /data-labels-revealed="false"/); assert.doesNotMatch(html, /José|李 Label|https?:\/\//); assert.doesNotMatch(html, /sourceArchiveId|sourceMemberId|Subject:|PRIVATE-BODY/); const payload = /decodeBase64Utf8\('([^']+)'\)/.exec(html)?.[1] ?? ''; assert.match(decodeBase64Utf8(payload), /José 李 Label/); assert.match(html, /TextDecoder\('utf-8',\{fatal:true\}\)/);
  const root = await mkdtemp(join(tmpdir(), 'gmail-sanitized-')); try { const inventory = join(root, 'inventory.json'); const coverage = join(root, 'coverage.json'); const overlap = join(root, 'overlap.json'); const output = join(root, 'output'); await writeFile(inventory, JSON.stringify({ version: 1, archiveCount: 2, archives: [{ sourceArchiveId: 'takeout-part-001', path: 'PRIVATE-ARCHIVE.zip', sizeBytes: 1, entryCount: 1, directoryCount: 0, fileCount: 1, summedCompressedMemberBytes: 1, summedUncompressedMemberBytes: 2, crcMetadataPresentCount: 1, families: [], members: [{ path: 'PRIVATE-MEMBER' }] }], totalEntries: 1, totalDirectoryEntries: 0, totalFileEntries: 1, summedCompressedMemberBytes: 1, summedUncompressedMemberBytes: 2, duplicateMemberPathCount: 0, families: [], safety: { passed: true } })); await writeFile(coverage, JSON.stringify(summary)); await writeFile(overlap, JSON.stringify(summary.overlap)); const result = await exportSanitizedGmailReview({ inventory, coverage, overlap, output }); const combined = (await Promise.all(['takeout-inventory.sanitized.json', 'gmail-coverage-summary.sanitized.json', 'gmail-coverage-report.masked.html'].map((name) => readFile(join(output, name), 'utf8')))).join('\n'); assert.equal(result.files, 5); assert.doesNotMatch(combined, /PRIVATE-ARCHIVE|PRIVATE-MEMBER|José|李 Label|decodeBase64Utf8|Reveal Gmail/); assert.doesNotMatch(combined, /https?:\/\//); } finally { await rm(root, { recursive: true, force: true }); }
});
