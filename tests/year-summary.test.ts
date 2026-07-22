import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { summarizeMetadataYears } from '../src/lib/year-summary.js';

void test('year summary streams NDJSON and sorts years and folders', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'year-summary-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  const inputPath = join(directory, 'metadata.ndjson');
  const records = [
    { sourceEntryPath: 'entry-1', folderPath: 'fixture/Second', sourceMessageNumber: 1, sentAt: { value: '2021-01-01', year: 2021, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
    { sourceEntryPath: 'entry-2', folderPath: 'fixture/First', sourceMessageNumber: 2, sentAt: { value: '2020-01-01', year: 2020, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
    { sourceEntryPath: 'entry-3', folderPath: 'fixture/First', sourceMessageNumber: 3, sentAt: { value: '2021-02-01', year: 2021, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
  ];
  await writeFile(inputPath, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`);
  const summary = await summarizeMetadataYears(inputPath);
  const repeatedSummary = await summarizeMetadataYears(inputPath);
  assert.equal(JSON.stringify(summary), JSON.stringify(repeatedSummary));
  assert.equal(summary.totalRecords, 3);
  assert.equal(summary.earliestYear, 2020);
  assert.equal(summary.latestYear, 2021);
  assert.deepEqual(summary.years.map(({ year }) => year), [2020, 2021]);
  assert.deepEqual(summary.years[1]?.folders, [
    { path: 'fixture/First', messageCount: 1 },
    { path: 'fixture/Second', messageCount: 1 },
  ]);
});

void test('year summary separates missing and implausible years', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'year-summary-invalid-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  const inputPath = join(directory, 'metadata.ndjson');
  const records = [
    { sourceEntryPath: 'entry-1', folderPath: 'fixture/Inbox', sourceMessageNumber: 1, parseStatus: 'partial', warnings: ['missing-sent-time'] },
    { sourceEntryPath: 'entry-2', folderPath: 'fixture/Inbox', sourceMessageNumber: 2, sentAt: { value: '1800-01-01', year: 1800, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
    { sourceEntryPath: 'entry-3', folderPath: 'fixture/Inbox', sourceMessageNumber: 3, sentAt: { value: '2200-01-01', year: 2200, timezone: 'unknown' }, parseStatus: 'complete', warnings: [] },
  ];
  await writeFile(inputPath, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`);
  const summary = await summarizeMetadataYears(inputPath);
  assert.equal(summary.recordsWithoutYear, 1);
  assert.equal(summary.recordsWithInvalidYear, 2);
  assert.deepEqual(summary.invalidYears, [
    { year: 1800, messageCount: 1 },
    { year: 2200, messageCount: 1 },
  ]);
  assert.equal(summary.totalRecords, summary.recordsWithYear + summary.recordsWithoutYear + summary.recordsWithInvalidYear);
});

void test('year summary rejects malformed NDJSON without exposing values', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'year-summary-malformed-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  const inputPath = join(directory, 'metadata.ndjson');
  await writeFile(inputPath, '{private malformed content}\n');
  await assert.rejects(summarizeMetadataYears(inputPath), /Invalid NDJSON at line 1/);
});
