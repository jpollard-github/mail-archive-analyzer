import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertSafeReviewPath, isLocalUntrackedReviewNote, validateReviewFiles } from '../scripts/repo-review.js';

void test('privacy boundary rejects private and mail archive paths', () => {
  const rejected = ['private-data/jason.olm', 'private-data/takeout.zip', 'private-data/mail-identities.json', 'private-data/correspondent-aliases.json', 'private-data/person-email-map.json', 'working/folder-summary.json', 'working/message-metadata.ndjson', 'working/message-correspondents.ndjson', 'working/message-correspondents-normalized.ndjson', 'working/message-correspondents-directed.ndjson', 'working/correspondent-summary.json', 'working/correspondent-unicode-audit.json', 'working/correspondent-alias-review.json', 'working/identity-candidates.json', 'working/person-summary.json', 'working/deep-context/integrity-closeout.decisions.json', 'working/deep-context/integrity-closeout.completed.json', 'working/deep-context/integrity-closeout-completed-report.html', 'working/deep-context/integrity-closeout.review.json', 'working/deep-context/integrity-closeout-report.html', 'working/deep-context/phase5b-self-identity-delta.json', 'working/deep-context/person-resolution/mailbox-entities.ndjson.gz', 'working/deep-context/person-resolution/mailbox-entity-summary.json', 'working/deep-context/person-resolution/person-resolution-candidates.json', 'working/deep-context/person-resolution/person-resolution-candidate-evidence.ndjson.gz', 'working/deep-context/person-resolution/person-resolution.decisions.json', 'working/deep-context/person-resolution/person-resolution-review-report.html', 'working/deep-context/person-resolution/person-resolution-reconciliation.json', 'working/deep-context/correspondent-atlas-preview.json', 'working/deep-context/correspondent-atlas-preview-report.html', 'working/sanitized-review/README.md', 'working/sanitized-review/gmail/README.md', 'working/sanitized-review/gmail-correspondents/README.md', 'working/sanitized-review/correspondence-archaeology/README.md', 'working/gmail-message-metadata.ndjson', 'working/gmail-message-directed.ndjson', 'working/gmail-correspondent-summary.json', 'working/gmail-outlook-correspondent-coverage.json', 'working/correspondence-archaeology-summary.json', 'working/ghostlynks-correspondence-candidates.json', 'working/mail-correspondence-archaeology-report.html', 'working/gmail-coverage-summary.json', 'working/gmail-outlook-overlap.json', 'working/gmail-closeout-diagnostics.json', 'working/gmail-coverage-report.html', 'working/mail-correspondent-source-report.html', 'working/gmail-identity-candidates.json', 'working/google-takeout-inventory.json', 'working/mail-correspondent-report.html', 'working/year-summary.json', 'working/archive-family-summary.json', 'working/activity-summary.json', 'working/mail-activity-report.html', 'working/.mail-activity-report.html.tmp', 'repo-reviews/old.zip', 'reports/mail.json', 'data/messages.ndjson', 'archive.PST', 'fixture/mail.mbox', 'fixture/calendar.ics', 'fixture/contacts.vcf', 'fixture/contacts.vcard', 'fixture/takeout.zip', 'fixture/message_00001.xml', 'fixture/com.microsoft.__Messages/Inbox/file.xml', 'tests/__pycache__/test.pyc', 'data/private.tmp', '../outside.txt', '/absolute/file.txt'];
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
  assert.throws(() => assertSafeReviewPath('working/review-packets/mail-analysis-private-phase5b-person-resolution-fixture.zip'));
  assert.throws(() => assertSafeReviewPath('working/review-packets/mail-analysis-private-mailbox-analysis-contract-fixture.zip'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/person-resolution/candidate-inflation-audit.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/person-resolution/display-name-alias-signals.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/person-resolution/display-name-alias-signals-report.html'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/person-resolution/phase5b-mailbox-first.completed.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/person-resolution/phase5b-mailbox-first-completed-report.html'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/person-resolution/superseded/person-resolution.decisions.fixture.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/phase5c-entry-gate.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/phase5c-input-contract.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/phase5c-metric-spec.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/phase5c-input-contract-report.html'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/phase5c-input-contract.completed.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/phase5c-run-state.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/diagnostic-privacy-review.json'));
  assert.throws(() => assertSafeReviewPath('working/deep-context/human-questions/mailbox-analysis-run-state-summary.json'));
});

void test('tracked semantic mailbox-analysis implementation is repository-review safe', () => {
  for (const path of [
    'src/identity/model.ts',
    'src/identity/mailbox-index.ts',
    'src/analysis/contract/model.ts',
    'src/analysis/contract/run-state.ts',
    'src/cli/mailbox-analysis-contract.ts',
    'tests/mailbox-analysis-contract.test.ts',
    'docs/architecture/domain-language.md',
    'docs/architecture/module-map.md',
  ]) assert.doesNotThrow(() => assertSafeReviewPath(path), path);
});

void test('selection is unique, sorted, and limited to regular files', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'repo-review-'));
  context.after(async () => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'b.txt'), 'b');
  await writeFile(join(directory, 'a.txt'), 'a');
  assert.deepEqual(await validateReviewFiles(directory, ['b.txt', 'a.txt', 'b.txt']), ['a.txt', 'b.txt']);
});

void test('repository review script excludes tracked deletions from a dirty refactor', async () => {
  const source = await readFile('scripts/zip-repo-review.ts', 'utf8');
  assert.match(source, /git', \['ls-files', '--deleted', '-z'/u);
  assert.match(source, /!deletedPaths\.has\(path\)/u);
});

void test('local untracked phase review notes are excluded from source-review selection', () => {
  assert.equal(isLocalUntrackedReviewNote('docs/mail-archive-phase-5a-local-review.md'), true);
  assert.equal(isLocalUntrackedReviewNote('docs/phase5b-person-resolution.md'), false);
  assert.equal(isLocalUntrackedReviewNote('README.md'), false);
});
