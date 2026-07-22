import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { summarizeActivity } from '../src/lib/activity-summary.js';

async function fixture(context: test.TestContext, mutate?: (records: Array<Record<string, unknown>>) => void) {
  const directory = await mkdtemp(join(tmpdir(), 'activity-summary-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  const records: Array<Record<string, unknown>> = [
    { sourceEntryPath: 'entry-1', folderPath: 'fixture/Alpha', sourceMessageNumber: 1, sentAt: { value: '2020-01-01T01:00:00', year: 2020, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
    { sourceEntryPath: 'entry-2', folderPath: 'fixture/Beta', sourceMessageNumber: 2, sentAt: { value: '2020-03-01', year: 2020, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
    { sourceEntryPath: 'entry-3', folderPath: 'fixture/Alpha', sourceMessageNumber: 3, sentAt: { value: '2021-02-01T02:00:00', year: 2021, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
    { sourceEntryPath: 'entry-4', folderPath: 'fixture/Beta', sourceMessageNumber: 4, parseStatus: 'partial', warnings: ['missing-sent-time'] },
    { sourceEntryPath: 'entry-5', folderPath: 'fixture/Beta', sourceMessageNumber: 5, sentAt: { value: '2020-99-01', year: 2020, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
  ];
  mutate?.(records);
  const metadataPath = join(directory, 'metadata.ndjson');
  const folderPath = join(directory, 'folders.json');
  const archivePath = join(directory, 'archive.json');
  await writeFile(metadataPath, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`);
  await writeFile(folderPath, JSON.stringify({ totalFolders: 3, totalMessages: records.length, folders: [
    { path: 'fixture/Alpha', messageCount: records.filter((record) => record.folderPath === 'fixture/Alpha').length },
    { path: 'fixture/Beta', messageCount: records.filter((record) => record.folderPath === 'fixture/Beta').length },
    { path: 'fixture/Empty', messageCount: 0 },
  ] }));
  await writeFile(archivePath, JSON.stringify({ totalEntries: 12 }));
  return { metadataPath, folderPath, archivePath };
}

void test('activity inserts zero months and reconciles annual and monthly totals', async (context) => {
  const paths = await fixture(context);
  const summary = await summarizeActivity(paths.metadataPath, paths.folderPath, paths.archivePath);
  assert.equal(summary.overview.totalRecords, 5);
  assert.equal(summary.overview.recordsWithAcceptedDateParts, 3);
  assert.equal(summary.overview.recordsWithoutTimestamp, 1);
  assert.equal(summary.overview.recordsWithInvalidTimestamp, 1);
  assert.equal(summary.monthlyActivity.length, 14);
  assert.equal(summary.monthlyActivity.find((month) => month.yearMonth === '2020-02')?.messageCount, 0);
  assert.equal(summary.reconciliation.annualMessageTotal, 3);
  assert.equal(summary.reconciliation.monthlyMessageTotal, 3);
  assert.equal(summary.reconciliation.passed, true);
});

void test('activity computes folder observations, gaps, revivals, and deterministic ties', async (context) => {
  const paths = await fixture(context);
  const first = await summarizeActivity(paths.metadataPath, paths.folderPath, paths.archivePath);
  const second = await summarizeActivity(paths.metadataPath, paths.folderPath, paths.archivePath);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  const alpha = first.folderLifecycles.find((folder) => folder.folderPath === 'fixture/Alpha');
  assert.ok(alpha);
  assert.equal(alpha.firstObservedYearMonth, '2020-01');
  assert.equal(alpha.lastObservedYearMonth, '2021-02');
  assert.equal(alpha.longestInactivityGapMonths, 12);
  assert.equal(alpha.revivalCount, 1);
  assert.deepEqual(first.busiestPeriods.topYearMonths.slice(0, 3).map((month) => month.yearMonth), ['2020-01', '2020-03', '2021-02']);
});

void test('duplicate source paths fail closed', async (context) => {
  const paths = await fixture(context, (records) => { records[1] = { ...records[1], sourceEntryPath: 'entry-1' }; });
  await assert.rejects(summarizeActivity(paths.metadataPath, paths.folderPath, paths.archivePath), /Duplicate source entry paths/);
});

void test('folder mismatch fails closed', async (context) => {
  const paths = await fixture(context);
  await writeFile(paths.folderPath, JSON.stringify({ totalFolders: 1, totalMessages: 999, folders: [{ path: 'fixture/Alpha', messageCount: 999 }] }));
  await assert.rejects(summarizeActivity(paths.metadataPath, paths.folderPath, paths.archivePath), /folder totals do not reconcile/);
});
