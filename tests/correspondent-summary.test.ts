import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { summarizeCorrespondents, writeCorrespondentOutputs } from '../src/lib/correspondent-summary.js';
import type { MessageCorrespondentRecord } from '../src/model/correspondent-metadata.js';

function record(path: string, month: string, key: string, direction: MessageCorrespondentRecord['direction'] = 'unknown'): MessageCorrespondentRecord {
  const sender = key.startsWith('name:') ? { name: 'Display Only' } : { name: 'Fictional Person', address: key, normalizedAddress: key, domain: key.slice(key.indexOf('@') + 1) };
  return { sourceEntryPath: path, folderPath: 'fixture.invalid/Inbox', recordedAt: { value: `${month}-02T03:04:05`, year: Number(month.slice(0, 4)), timezone: 'unknown' }, sender, to: [], cc: [], bcc: [], direction, correspondentKeys: [key], parseStatus: 'complete', warnings: [] };
}

async function fixture(records: MessageCorrespondentRecord[], run: (path: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'correspondents-'));
  try { const path = join(directory, 'records.ndjson'); await writeFile(path, `${records.map((row) => JSON.stringify(row)).join('\n')}\n`); await run(path); } finally { await rm(directory, { recursive: true, force: true }); }
}

void test('timeline observations, 12-month revival, confidence, and totals reconcile', async () => {
  await fixture([record('one', '2020-01', 'person@example.invalid', 'received'), record('two', '2021-02', 'person@example.invalid', 'sent'), record('three', '2021-02', 'name:display only')], async (path) => {
    const result = await summarizeCorrespondents(path);
    const summary = result.summary as { coverage: { totalMessageRows: number; directionCounts: Record<string, number>; uniqueNormalizedAddressKeys: number; uniqueLowConfidenceNameOnlyKeys: number }; correspondentTimelines: Array<{ key: string; revivalCount: number; longestInactivityGapMonths: number; activeMonthCount: number; activeYearCount: number }> };
    assert.equal(summary.coverage.totalMessageRows, 3);
    assert.equal(summary.coverage.directionCounts.sent, 1);
    assert.equal(summary.coverage.uniqueNormalizedAddressKeys, 1);
    assert.equal(summary.coverage.uniqueLowConfidenceNameOnlyKeys, 1);
    const person = summary.correspondentTimelines.find((row) => row.key === 'person@example.invalid');
    assert.ok(person);
    assert.equal(person.revivalCount, 1);
    assert.equal(person.longestInactivityGapMonths, 12);
    assert.equal(person.activeMonthCount, 2);
    assert.equal(person.activeYearCount, 2);
  });
});

void test('duplicate source path fails closed', async () => {
  await fixture([record('same', '2020-01', 'one@example.invalid'), record('same', '2020-02', 'two@example.invalid')], async (path) => assert.rejects(summarizeCorrespondents(path), /Duplicate source entry paths/));
});

void test('all direction categories aggregate deterministically', async () => {
  const directions: MessageCorrespondentRecord['direction'][] = ['sent', 'received', 'self', 'mixed', 'unknown'];
  await fixture(directions.map((direction, index) => record(String(index), `2020-0${String(index + 1)}`, `${String(index)}@example.invalid`, direction)), async (path) => {
    const result = await summarizeCorrespondents(path);
    const summary = result.summary as { coverage: { directionCounts: Record<string, number> } };
    for (const direction of directions) assert.equal(summary.coverage.directionCounts[direction], 1);
  });
});

void test('alias candidates are reviewed but never merged and outputs are private JSON', async () => {
  const first = record('one', '2020-01', 'one@example.invalid');
  const second = record('two', '2020-02', 'two@example.invalid');
  await fixture([first, second], async (path) => {
    const result = await summarizeCorrespondents(path);
    const review = result.aliasReview as { automaticMergesApplied: boolean; candidates: unknown[] };
    assert.equal(review.automaticMergesApplied, false);
    assert.equal(review.candidates.length, 1);
    const directory = await mkdtemp(join(tmpdir(), 'correspondent-output-'));
    try { const summaryPath = join(directory, 'summary.json'); await writeCorrespondentOutputs(result, summaryPath, join(directory, 'aliases.json'), join(directory, 'identities.json')); assert.match(await readFile(summaryPath, 'utf8'), /"passed": true/); } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
