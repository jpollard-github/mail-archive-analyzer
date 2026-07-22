import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { formatBytes, inspectArchive } from '../src/lib/archive-inspection.js';
import { summarizeOlmEntries } from '../src/lib/folder-summary.js';

void test('inspectArchive returns metadata and only the leading bytes', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'archive-inspection-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  const fixturePath = join(directory, 'synthetic.olm');
  const contents = Buffer.from(Array.from({ length: 64 }, (_, index) => index));
  await writeFile(fixturePath, contents);
  const inventory = await inspectArchive(fixturePath, directory);
  assert.equal(inventory.path, 'synthetic.olm');
  assert.equal(inventory.fileName, 'synthetic.olm');
  assert.equal(inventory.extension, '.olm');
  assert.equal(inventory.sizeBytes, 64);
  assert.equal(inventory.sizeHuman, '64 B');
  assert.equal(inventory.isRegularFile, true);
  assert.equal(inventory.leadingBytesHex, contents.subarray(0, 32).toString('hex'));
  assert.match(inventory.modifiedAt, /^\d{4}-\d{2}-\d{2}T/);
});

void test('inspectArchive fails for an absent path', async () => {
  await assert.rejects(inspectArchive('does-not-exist.olm'), /ENOENT/);
});

void test('formatBytes uses decimal units', () => {
  assert.equal(formatBytes(1_670_787_186), '1.67 GB');
});

void test('summarizeOlmEntries includes empty and nested folders deterministically', () => {
  const entries = [
    'Accounts/synthetic@example.invalid/com.microsoft.__Messages/Empty/',
    'Accounts/synthetic@example.invalid/com.microsoft.__Messages/Inbox/',
    'Accounts/synthetic@example.invalid/com.microsoft.__Messages/Inbox/message_00002.xml',
    'Accounts/synthetic@example.invalid/com.microsoft.__Messages/Inbox/Subfolder/',
    'Accounts/synthetic@example.invalid/com.microsoft.__Messages/Inbox/Subfolder/message_00001.xml',
    'Local/com.microsoft.__Messages/Local Empty/',
    'Categories.xml',
  ];
  const summary = summarizeOlmEntries('fixture.olm', entries, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(summary, {
    archiveFileName: 'fixture.olm',
    generatedAt: '2026-01-01T00:00:00.000Z',
    totalFolders: 4,
    totalMessages: 2,
    folders: [
      { path: 'Local/Local Empty', messageCount: 0 },
      { path: 'synthetic@example.invalid/Empty', messageCount: 0 },
      { path: 'synthetic@example.invalid/Inbox', messageCount: 1 },
      { path: 'synthetic@example.invalid/Inbox/Subfolder', messageCount: 1 },
    ],
  });
});
