import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertSafeReviewPath, validateReviewFiles } from '../scripts/repo-review.js';

void test('privacy boundary rejects private and mail archive paths', () => {
  const rejected = ['private-data/jason.olm', 'working/folder-summary.json', 'working/message-metadata.ndjson', 'working/year-summary.json', 'working/archive-family-summary.json', 'working/activity-summary.json', 'working/mail-activity-report.html', 'working/.mail-activity-report.html.tmp', 'repo-reviews/old.zip', 'reports/mail.json', 'data/messages.ndjson', 'archive.PST', 'fixture/message_00001.xml', 'fixture/com.microsoft.__Messages/Inbox/file.xml', 'tests/__pycache__/test.pyc', 'data/private.tmp', '../outside.txt', '/absolute/file.txt'];
  for (const path of rejected) assert.throws(() => assertSafeReviewPath(path), path);
});

void test('privacy boundary allows ordinary repository files', () => {
  for (const path of ['README.md', 'src/cli/inspect-archive.ts', 'package.json']) assert.doesNotThrow(() => assertSafeReviewPath(path), path);
});

void test('selection is unique, sorted, and limited to regular files', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'repo-review-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'b.txt'), 'b');
  await writeFile(join(directory, 'a.txt'), 'a');
  assert.deepEqual(await validateReviewFiles(directory, ['b.txt', 'a.txt', 'b.txt']), ['a.txt', 'b.txt']);
});
