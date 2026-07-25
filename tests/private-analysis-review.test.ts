import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  assertPrivatePacketAllowlisted,
  exportPrivateAnalysisReview,
} from '../src/lib/private-analysis-review.js';

const copiedPaths = [
  'deep-context/human-questions/phase5c-entry-gate.json',
  'deep-context/human-questions/phase5c-input-contract.json',
  'deep-context/human-questions/phase5c-metric-spec.json',
  'deep-context/human-questions/phase5c-input-contract-report.html',
  'deep-context/human-questions/phase5c-input-contract.completed.json',
  'deep-context/human-questions/diagnostic-privacy-review.json',
];
const summaryPath =
  'deep-context/human-questions/mailbox-analysis-run-state-summary.json';

async function writeFixture(root: string, oversized = false): Promise<string> {
  const workingRoot = join(root, 'working');
  for (const [index, path] of copiedPaths.entries()) {
    const absolute = join(workingRoot, path);
    await mkdir(dirname(absolute), { recursive: true, mode: 0o700 });
    const content = oversized && index === 1
      ? randomBytes(2_300_000).toString('base64')
      : path.endsWith('.html')
        ? '<!doctype html><title>Fictional contract</title>'
        : `${JSON.stringify({ version: 1, fixture: `contract-${String(index)}` })}\n`;
    await writeFile(absolute, content, { mode: 0o600 });
  }
  const outputPath = join(
    workingRoot,
    'deep-context/human-questions/phase5c-entry-gate.json',
  );
  const outputBytes = await readFile(outputPath);
  const outputHash = createHash('sha256').update(outputBytes).digest('hex');
  const runStatePath = join(
    workingRoot,
    'deep-context/human-questions/phase5c-run-state.json',
  );
  await writeFile(runStatePath, `${JSON.stringify({
    version: 1,
    stateScope: 'phase5c-only',
    phase5BRunStatePathIncluded: false,
    stages: {
      'phase5c-entry-gate': {
        stageId: 'phase5c-entry-gate',
        status: 'complete',
        outputPaths: [outputPath],
        outputSizes: { [outputPath]: outputBytes.length },
        outputDigests: { [outputPath]: outputHash },
        aggregateRecordCounts: { fixtureRows: 0 },
      },
    },
  }, null, 2)}\n`, { mode: 0o600 });
  const privateConfig = join(root, 'private-data/mail-identities.json');
  await mkdir(dirname(privateConfig), { recursive: true, mode: 0o700 });
  await writeFile(privateConfig, `${JSON.stringify({
    version: 1,
    identities: [{
      label: 'Fictional Secret Label',
      addresses: ['fictional-secret-address@invalid.test'],
      aliases: [],
    }],
  })}\n`, { mode: 0o600 });
  return workingRoot;
}

void test('mailbox-analysis contract packet is allowlisted, relative, hashed, and CRC-valid', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'contract-packet-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const workingRoot = await writeFixture(root);
  const outputDirectory = join(workingRoot, 'review-packets');
  const result = await exportPrivateAnalysisReview({
    workingRoot,
    outputDirectory,
    profile: 'mailbox-analysis-contract',
    now: new Date('2026-07-24T12:00:00Z'),
  });
  assert.equal(result.archiveEntryCount, 9);
  assert.equal(result.hashedPayloadEntryCount, 8);
  assert.ok(result.sizeBytes <= 2 * 1024 * 1024);

  const listingResult = spawnSync('unzip', ['-Z1', result.packetPath], {
    encoding: 'utf8',
  });
  assert.equal(listingResult.status, 0, listingResult.stderr);
  const listing = listingResult.stdout.trim().split('\n').sort();
  const expected = [...copiedPaths, summaryPath, 'NOT-SANITIZED.md', 'manifest.json'].sort();
  assert.deepEqual(listing, expected);
  assert.equal(listing.includes(
    'deep-context/human-questions/phase5c-run-state.json',
  ), false);

  const manifestResult = spawnSync(
    'unzip',
    ['-p', result.packetPath, 'manifest.json'],
    { encoding: 'utf8' },
  );
  assert.equal(manifestResult.status, 0, manifestResult.stderr);
  const manifest = JSON.parse(manifestResult.stdout) as {
    archiveEntryCount: number;
    hashedPayloadEntryCount: number;
    sourceArchivesIncluded: boolean;
    containsAttachmentBytes: boolean;
    containsExcerpts: boolean;
    containsEvidenceCards: boolean;
    containsPersonDecisionContents: boolean;
    containsPrivateSelfConfiguration: boolean;
    files: Array<{ packetPath: string; sha256: string }>;
  };
  assert.equal(manifest.archiveEntryCount, 9);
  assert.equal(manifest.hashedPayloadEntryCount, 8);
  assert.equal(manifest.sourceArchivesIncluded, false);
  assert.equal(manifest.containsAttachmentBytes, false);
  assert.equal(manifest.containsExcerpts, false);
  assert.equal(manifest.containsEvidenceCards, false);
  assert.equal(manifest.containsPersonDecisionContents, false);
  assert.equal(manifest.containsPrivateSelfConfiguration, false);
  for (const file of manifest.files) {
    const payload = spawnSync('unzip', ['-p', result.packetPath, file.packetPath], {
      maxBuffer: 10 * 1024 * 1024,
    });
    assert.equal(payload.status, 0, payload.stderr.toString());
    assert.equal(createHash('sha256').update(payload.stdout).digest('hex'), file.sha256);
  }

  const summaryResult = spawnSync(
    'unzip',
    ['-p', result.packetPath, summaryPath],
    { encoding: 'utf8' },
  );
  assert.equal(summaryResult.status, 0, summaryResult.stderr);
  assert.equal(summaryResult.stdout.includes(root), false);
  assert.equal(summaryResult.stdout.includes('@'), false);
  assert.match(summaryResult.stdout, /"path": "working\//u);
  const crc = spawnSync('unzip', ['-tqq', result.packetPath], { encoding: 'utf8' });
  assert.equal(crc.status, 0, crc.stderr);
  for (const path of [...copiedPaths, summaryPath]) {
    assert.doesNotThrow(() =>
      assertPrivatePacketAllowlisted(path, 'mailbox-analysis-contract'));
  }
});

void test('mailbox-analysis contract packet enforces its fixed 2 MiB cap', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'contract-packet-cap-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const workingRoot = await writeFixture(root, true);
  await assert.rejects(
    exportPrivateAnalysisReview({
      workingRoot,
      outputDirectory: join(workingRoot, 'review-packets'),
      profile: 'mailbox-analysis-contract',
      allowOversize: true,
    }),
    /no oversize override/u,
  );
  await assert.rejects(
    exportPrivateAnalysisReview({
      workingRoot,
      outputDirectory: join(workingRoot, 'review-packets'),
      profile: 'mailbox-analysis-contract',
    }),
    /above the 2097152 byte cap/u,
  );
});
