import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertSafeReviewPath, validateReviewFiles } from '../scripts/repo-review.js';

void test('privacy boundary rejects private and mail archive paths', () => {
  const rejected = ['private-data/jason.olm', 'private-data/takeout.zip', 'private-data/mail-identities.json', 'private-data/correspondent-aliases.json', 'private-data/person-email-map.json', 'working/folder-summary.json', 'working/message-metadata.ndjson', 'working/message-correspondents.ndjson', 'working/message-correspondents-normalized.ndjson', 'working/message-correspondents-directed.ndjson', 'working/correspondent-summary.json', 'working/correspondent-unicode-audit.json', 'working/correspondent-alias-review.json', 'working/identity-candidates.json', 'working/person-summary.json', 'working/deep-context/integrity-closeout.decisions.json', 'working/deep-context/integrity-closeout.completed.json', 'working/deep-context/integrity-closeout-completed-report.html', 'working/deep-context/integrity-closeout.review.json', 'working/deep-context/integrity-closeout-report.html', 'working/sanitized-review/README.md', 'working/sanitized-review/gmail/README.md', 'working/sanitized-review/gmail-correspondents/README.md', 'working/sanitized-review/correspondence-archaeology/README.md', 'working/gmail-message-metadata.ndjson', 'working/gmail-message-directed.ndjson', 'working/gmail-correspondent-summary.json', 'working/gmail-outlook-correspondent-coverage.json', 'working/correspondence-archaeology-summary.json', 'working/ghostlynks-correspondence-candidates.json', 'working/mail-correspondence-archaeology-report.html', 'working/gmail-coverage-summary.json', 'working/gmail-outlook-overlap.json', 'working/gmail-closeout-diagnostics.json', 'working/gmail-coverage-report.html', 'working/mail-correspondent-source-report.html', 'working/gmail-identity-candidates.json', 'working/google-takeout-inventory.json', 'working/mail-correspondent-report.html', 'working/year-summary.json', 'working/archive-family-summary.json', 'working/activity-summary.json', 'working/mail-activity-report.html', 'working/.mail-activity-report.html.tmp', 'repo-reviews/old.zip', 'reports/mail.json', 'data/messages.ndjson', 'archive.PST', 'fixture/mail.mbox', 'fixture/calendar.ics', 'fixture/contacts.vcf', 'fixture/contacts.vcard', 'fixture/takeout.zip', 'fixture/message_00001.xml', 'fixture/com.microsoft.__Messages/Inbox/file.xml', 'tests/__pycache__/test.pyc', 'data/private.tmp', '../outside.txt', '/absolute/file.txt'];
  for (const path of rejected) assert.throws(() => assertSafeReviewPath(path), path);
});

void test('privacy boundary allows ordinary repository files', () => {
  for (const path of ['README.md', 'src/cli/inspect-archive.ts', 'package.json', 'private-data/mail-identities.example.json', 'private-data/correspondent-aliases.example.json', 'private-data/person-email-map.example.json']) assert.doesNotThrow(() => assertSafeReviewPath(path), path);
});

void test('repository review excludes private analysis review packets', () => {
  assert.throws(() => assertSafeReviewPath('working/review-packets/mail-analysis-private-phase4-fixture.zip'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/message-content.ndjson.gz'));
  assert.throws(() => assertSafeReviewPath('working/review-packets/mail-analysis-private-deep-extraction-quality-fixture.zip'));
  assert.throws(() => assertSafeReviewPath('working/review-packets/mail-analysis-private-deep-context-integrity-fixture.zip'));
});

void test('selection is unique, sorted, and limited to regular files', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'repo-review-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'b.txt'), 'b');
  await writeFile(join(directory, 'a.txt'), 'a');
  assert.deepEqual(await validateReviewFiles(directory, ['b.txt', 'a.txt', 'b.txt']), ['a.txt', 'b.txt']);
});
