/* Synthetic mutation cases use indexed fixture rows whose lengths are asserted by construction. */
/* eslint-disable @typescript-eslint/no-non-null-assertion */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  ACCEPTANCE_SEMANTICS,
  AUTHORIZATION_WARNING,
  SAFETY_ACKNOWLEDGEMENT_KEYS,
  applyIntegrityDecisions,
  prepareIntegrityDecisions,
  validateCloseoutPacket,
  type IntegrityDecisionPaths,
  type IntegrityDecisionTemplate,
} from '../src/lib/deep-context-integrity-decisions.js';
import { exportPrivateAnalysisReview } from '../src/lib/private-analysis-review.js';

const CLOSEOUT_PACKET_FILES = [
  'deep-context/outlook/extraction-summary.json',
  'deep-context/outlook/body-representation-audit.json',
  'deep-context/outlook/contacts-summary.json',
  'deep-context/outlook/contact-field-coverage-audit.json',
  'deep-context/outlook/calendar-summary.json',
  'deep-context/outlook/attachment-reference-reconciliation.json',
  'deep-context/gmail/extraction-summary.json',
  'deep-context/gmail/contacts-summary.json',
  'deep-context/gmail/google-contacts-property-reconciliation.json',
  'deep-context/gmail/calendar-summary.json',
  'deep-context/gmail/google-calendar-line-audit.json',
  'deep-context/failed-representation-audit.json',
  'deep-context/failed-representation-review.html',
  'deep-context/canonical-markup-residue-audit.json',
  'deep-context/quality-selection-coverage.json',
  'deep-context/deep-extraction-quality-samples.json',
  'deep-context/deep-extraction-storage-manifest.json',
  'deep-context/deep-context-quality-report.html',
  'deep-context/segmentation-validation.json',
  'deep-context/thread-header-evidence-summary.json',
  'deep-context/thread-evidence-before-after.json',
  'deep-context/identity-evidence-summary.json',
  'deep-context/identity-evidence-before-after.json',
  'deep-context/identity-evidence-review.json',
  'deep-context/person-resolution-evidence-quality-report.html',
  'deep-context/deep-context-reconciliation.json',
  'deep-context/message-coverage-exceptions.json',
  'deep-context/message-coverage-exceptions-report.html',
  'deep-context/integrity-closeout.review.json',
  'deep-context/integrity-closeout-report.html',
  'self-identities.deep-review.json',
  'person-resolution-preflight.json',
] as const;

const sha256 = (value: Buffer): string => createHash('sha256').update(value).digest('hex');
const writeJson = async (path: string, value: unknown): Promise<void> => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
};

const itemIds = [
  ...Array.from({ length: 16 }, (_, index) => `phase5a1-${String(index + 1).padStart(2, '0')}`),
  ...Array.from({ length: 12 }, (_, index) => `phase5a2-${String(index + 1).padStart(2, '0')}`),
];

type Fixture = {
  root: string;
  paths: IntegrityDecisionPaths;
  packetPath: string;
  baseTemplate: IntegrityDecisionTemplate;
};

type SyntheticPointer = {
  version: number;
  profile: string;
  packetPath: string;
  archiveEntryCount: number;
  hashedPayloadEntryCount: number;
  sizeBytes: number;
  sha256: string;
};
let packetMutationOrdinal = 0;

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'integrity-decisions-'));
  const workingRoot = join(root, 'working');
  const deepRoot = join(workingRoot, 'deep-context');
  const pending = {
    version: 2,
    decisionCount: 28,
    pendingDecisionCount: 28,
    acceptedDecisionCount: 0,
    rejectedDecisionCount: 0,
    phase5BBlocked: true,
    decisions: itemIds.map((itemId, index) => ({
      itemId,
      label: `Synthetic closeout item ${String(index + 1)}`,
      decision: 'pending',
      reviewerNote: null,
      decidedAt: null,
      evidenceArtifactPaths: index === 15
        ? ['repository-review ZIP']
        : ['deep-context/failed-representation-audit.json'],
    })),
  };
  const bounded = {
    version: 3,
    bounded: true,
    containsAllMailboxIdentities: false,
    containsFullPrivateLookup: false,
    containsAllMessages: false,
    containsFullBodies: false,
    containsAttachmentBytes: false,
    containsFullContacts: false,
    containsFullCalendar: false,
    selectionRules: ['synthetic bounded selection'],
    rowCountsBySection: { messages: { synthetic: 1 } },
    truncatedSections: ['messages'],
  };
  const storage = {
    rowAndExcerptCaps: {
      messageSamplesPerSource: 60,
      contactSamplesPerSource: 30,
      calendarSamplesPerSource: 30,
      attachmentSamplesPerSource: 40,
      bodyExcerptUnicodeCharacters: 2000,
      compressedPacketBytes: 25 * 1024 * 1024,
    },
    selectionRules: ['synthetic bounded selection'],
    truncationIndicators: ['messages'],
    sourceCounts: { outlook: 2, gmail: 3 },
    archiveAndPayloadByteCounts: { compressedBytes: 10, uncompressedBytes: 20 },
  };
  for (const relativePath of CLOSEOUT_PACKET_FILES) {
    let value: unknown = { version: 1, passed: true, fixtureOnly: true };
    if (relativePath === 'deep-context/deep-extraction-quality-samples.json') value = bounded;
    if (relativePath === 'deep-context/deep-extraction-storage-manifest.json') value = storage;
    if (relativePath === 'deep-context/integrity-closeout.review.json') value = pending;
    if (relativePath === 'deep-context/identity-evidence-summary.json') {
      value = { acceptedPersonMapCreated: false, addressesMerged: false };
    }
    if (relativePath === 'person-resolution-preflight.json') {
      value = { acceptedPersonMapCreated: false, addressesMerged: false };
    }
    if (relativePath === 'deep-context/thread-header-evidence-summary.json') {
      value = { canonicalConversationsConstructed: false };
    }
    if (relativePath === 'deep-context/deep-context-reconciliation.json') {
      value = { passed: true, requiredProbeFamilyCoverage: { passed: true } };
    }
    const absolute = join(workingRoot, relativePath);
    await mkdir(dirname(absolute), { recursive: true, mode: 0o700 });
    if (relativePath.endsWith('.html')) {
      await writeFile(absolute, '<!doctype html><p>Synthetic masked fixture.</p>\n', { mode: 0o600 });
    } else {
      await writeJson(absolute, value);
    }
  }
  const packet = await exportPrivateAnalysisReview({
    workingRoot,
    outputDirectory: join(workingRoot, 'review-packets'),
    profile: 'deep-context-integrity-closeout',
    now: new Date('2026-07-23T12:00:00Z'),
  });
  const packetBytes = await readFile(packet.packetPath);
  const pointer = {
    version: 1,
    profile: 'deep-context-integrity-closeout',
    packetPath: packet.packetPath,
    archiveEntryCount: packet.archiveEntryCount,
    hashedPayloadEntryCount: packet.hashedPayloadEntryCount,
    sizeBytes: packet.sizeBytes,
    sha256: sha256(packetBytes),
  };
  const packetPointer = join(deepRoot, 'deep-context-integrity-closeout-packet.json');
  await writeJson(packetPointer, pointer);
  const runState = join(deepRoot, 'run-state.json');
  await writeJson(runState, { version: 1, stages: { synthetic: { status: 'complete' } } });
  const repositoryReviewDirectory = join(root, 'repo-reviews');
  await mkdir(repositoryReviewDirectory, { mode: 0o700 });
  await writeFile(
    join(repositoryReviewDirectory, 'mail-archive-analyzer-repo-review-synthetic.zip'),
    'synthetic listing fixture',
    { mode: 0o600 },
  );
  const paths: IntegrityDecisionPaths = {
    workingRoot,
    pendingArtifact: join(deepRoot, 'integrity-closeout.review.json'),
    packetPointer,
    runState,
    decisions: join(deepRoot, 'integrity-closeout.decisions.json'),
    completed: join(deepRoot, 'integrity-closeout.completed.json'),
    completedReport: join(deepRoot, 'integrity-closeout-completed-report.html'),
    repositoryReviewDirectory,
    personMap: join(root, 'private-data/person-email-map.json'),
    personSummary: join(workingRoot, 'person-summary.json'),
  };
  const baseTemplate = await prepareIntegrityDecisions(paths);
  return { root, paths, packetPath: packet.packetPath, baseTemplate };
}

async function writeTemplate(f: Fixture, mutate: (value: IntegrityDecisionTemplate) => void): Promise<void> {
  const value = structuredClone(f.baseTemplate);
  mutate(value);
  await writeJson(f.paths.decisions, value);
}

async function rewritePacketManifest(
  f: Fixture,
  mutate: (manifest: Record<string, unknown>, staging: string) => Promise<void> | void,
): Promise<SyntheticPointer> {
  const staging = await mkdtemp(join(f.root, 'packet-staging-'));
  const extracted = spawnSync('unzip', ['-q', f.packetPath, '-d', staging], { encoding: 'utf8' });
  assert.equal(extracted.status, 0, extracted.stderr);
  const manifestPath = join(staging, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
  await mutate(manifest, staging);
  const files = (manifest.files as Array<{ packetPath: string }>).map((row) => row.packetPath);
  packetMutationOrdinal += 1;
  const archivePath = join(f.root, `mutated-${String(packetMutationOrdinal)}.zip`);
  let converged = false;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await writeJson(manifestPath, manifest);
    await rm(archivePath, { force: true });
    const payloadZip = spawnSync('zip', ['-q', archivePath, '--', ...files], {
      cwd: staging,
      encoding: 'utf8',
    });
    assert.equal(payloadZip.status, 0, payloadZip.stderr);
    const manifestZip = spawnSync('zip', ['-0', '-q', archivePath, '--', 'manifest.json'], {
      cwd: staging,
      encoding: 'utf8',
    });
    assert.equal(manifestZip.status, 0, manifestZip.stderr);
    const sizeBytes = (await stat(archivePath)).size;
    if (manifest.archiveBytes === sizeBytes) {
      converged = true;
      break;
    }
    manifest.archiveBytes = sizeBytes;
  }
  assert.equal(converged, true);
  const bytes = await readFile(archivePath);
  return {
    version: 1,
    profile: 'deep-context-integrity-closeout',
    packetPath: archivePath,
    archiveEntryCount: Number(manifest.archiveEntryCount),
    hashedPayloadEntryCount: Number(manifest.hashedPayloadEntryCount),
    sizeBytes: bytes.length,
    sha256: sha256(bytes),
  };
}

function acceptAll(value: IntegrityDecisionTemplate): void {
  for (const decision of value.decisions) {
    decision.decision = 'accepted';
    decision.evidenceReviewed = true;
    decision.decidedAt = '2026-07-23T13:00:00Z';
  }
}

void test('integrity decision preparation is exact, private, and refuses replacement', async (context) => {
  const f = await fixture();
  context.after(async () => rm(f.root, { recursive: true, force: true }));
  assert.equal(f.baseTemplate.decisions.length, 28);
  assert.ok(f.baseTemplate.decisions.every((row) => row.decision === 'pending' && !row.evidenceReviewed));
  assert.deepEqual(f.baseTemplate.acceptanceSemantics, ACCEPTANCE_SEMANTICS);
  assert.equal(f.baseTemplate.authorizationWarning, AUTHORIZATION_WARNING);
  assert.equal(f.baseTemplate.authorizePhase5B, false);
  assert.deepEqual(Object.values(f.baseTemplate.safetyAcknowledgements), Array(7).fill(false));
  await assert.rejects(prepareIntegrityDecisions(f.paths), /EEXIST/u);
  assert.equal((await stat(f.paths.decisions)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(f.paths.decisions))).mode & 0o777, 0o700);
});

void test('integrity decision validation blocks malformed, stale, or unauthorized closeouts', async (context) => {
  const f = await fixture();
  context.after(async () => rm(f.root, { recursive: true, force: true }));

  await writeTemplate(f, (value) => value.decisions.pop());
  let result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('decision-item-count-or-duplicate-invalid'));
  assert.equal(result.phase5BReady, false);

  await writeTemplate(f, (value) => { value.decisions[1]!.itemId = value.decisions[0]!.itemId; });
  result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('decision-item-count-or-duplicate-invalid'));
  assert.ok(result.boundedReasonCodes.includes('decision-item-id-set-mismatch'));

  await writeTemplate(f, (value) => {
    (value.decisions[0] as { decision: string }).decision = 'invalid';
  });
  result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('decision-value-invalid'));

  await writeTemplate(f, (value) => {
    value.decisions[0]!.decision = 'accepted';
    value.decisions[0]!.decidedAt = '2026-07-23T13:00:00Z';
  });
  result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('nonpending-decision-evidence-not-reviewed'));

  for (const decisionValue of ['rejected', 'deferred'] as const) {
    await writeTemplate(f, (value) => {
      value.decisions[0]!.decision = decisionValue;
      value.decisions[0]!.evidenceReviewed = true;
      value.decisions[0]!.decidedAt = '2026-07-23T13:00:00Z';
    });
    result = await applyIntegrityDecisions(f.paths);
    assert.ok(result.boundedReasonCodes.includes('rejected-or-deferred-note-missing'));
  }

  await writeFile(f.paths.pendingArtifact, `${await readFile(f.paths.pendingArtifact, 'utf8')} `);
  result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('pending-artifact-hash-mismatch'));
  assert.ok(result.boundedReasonCodes.includes('current-artifact-fingerprint-mismatch'));
});

void test('packet and run-state bindings fail closed with bounded status codes', async (context) => {
  const f = await fixture();
  context.after(async () => rm(f.root, { recursive: true, force: true }));
  await writeTemplate(f, (value) => {
    value.sourceCloseoutPacket.archiveSha256 = '0'.repeat(64);
    value.sourceCloseoutPacket.rootManifestSha256 = '1'.repeat(64);
  });
  let result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('packet-archive-hash-mismatch'));
  assert.ok(result.boundedReasonCodes.includes('packet-root-manifest-hash-mismatch'));

  await writeTemplate(f, (value) => {
    value.sourceRunState.sha256 = '2'.repeat(64);
  });
  result = await applyIntegrityDecisions(f.paths);
  assert.ok(result.boundedReasonCodes.includes('run-state-fingerprint-mismatch'));

  const pointer = JSON.parse(await readFile(f.paths.packetPointer, 'utf8')) as {
    version: number; profile: string; packetPath: string; archiveEntryCount: number;
    hashedPayloadEntryCount: number; sizeBytes: number; sha256: string;
  };
  const validation = await validateCloseoutPacket(pointer, {
    archiveSha256: '3'.repeat(64),
    rootManifestSha256: '4'.repeat(64),
  });
  assert.ok(validation.reasonCodes.includes('packet-archive-hash-mismatch'));
  assert.ok(validation.reasonCodes.includes('packet-root-manifest-hash-mismatch'));
  assert.equal(validation.payloadHashFailures, 0);
  assert.equal(validation.payloadSizeFailures, 0);
});

void test('packet payload hashes, sizes, caps, allowlist, and exclusions fail closed', async (context) => {
  const f = await fixture();
  context.after(async () => rm(f.root, { recursive: true, force: true }));

  let pointer = await rewritePacketManifest(f, (manifest) => {
    const files = manifest.files as Array<{ packetPath: string; sizeBytes: number; sha256: string }>;
    files[0]!.sizeBytes += 1;
    files[0]!.sha256 = '0'.repeat(64);
  });
  let validation = await validateCloseoutPacket(pointer);
  assert.ok(validation.reasonCodes.includes('packet-payload-size-mismatch'));
  assert.ok(validation.reasonCodes.includes('packet-payload-hash-mismatch'));

  pointer = await rewritePacketManifest(f, (manifest) => {
    const caps = manifest.rowAndExcerptCaps as Record<string, number>;
    caps.bodyExcerptUnicodeCharacters = 2001;
  });
  validation = await validateCloseoutPacket(pointer);
  assert.ok(validation.reasonCodes.includes('packet-cap-failed'));

  pointer = await rewritePacketManifest(f, (manifest) => {
    manifest.containsAttachmentBytes = true;
  });
  validation = await validateCloseoutPacket(pointer);
  assert.ok(validation.reasonCodes.includes('packet-exclusion-failed'));

  pointer = await rewritePacketManifest(f, async (manifest, staging) => {
    const files = manifest.files as Array<{ packetPath: string }>;
    const row = files.find((file) => file.packetPath === 'deep-context/failed-representation-audit.json');
    assert.ok(row);
    const renamed = 'deep-context/not-allowlisted.json';
    await rename(join(staging, row.packetPath), join(staging, renamed));
    row.packetPath = renamed;
  });
  validation = await validateCloseoutPacket(pointer);
  assert.ok(validation.reasonCodes.includes('packet-allowlist-failed'));
});

void test('authorization requires all accepted, reviewed, acknowledged, explicit, and current', async (context) => {
  const f = await fixture();
  context.after(async () => rm(f.root, { recursive: true, force: true }));

  await writeTemplate(f, acceptAll);
  let result = await applyIntegrityDecisions(f.paths);
  assert.equal(result.validationPassed, true);
  assert.equal(result.phase5BReady, false);
  assert.ok(result.boundedReasonCodes.includes('phase5b-authorization-not-explicit'));

  await writeTemplate(f, (value) => {
    acceptAll(value);
    value.authorizePhase5B = true;
    for (const key of SAFETY_ACKNOWLEDGEMENT_KEYS) value.safetyAcknowledgements[key] = true;
    value.safetyAcknowledgements.sourceBoundariesRemainPreserved = false;
  });
  result = await applyIntegrityDecisions(f.paths);
  assert.equal(result.phase5BReady, false);
  assert.ok(result.boundedReasonCodes.includes('safety-acknowledgements-incomplete'));

  for (const decisionValue of ['pending', 'rejected', 'deferred'] as const) {
    await writeTemplate(f, (value) => {
      acceptAll(value);
      value.authorizePhase5B = true;
      for (const key of SAFETY_ACKNOWLEDGEMENT_KEYS) value.safetyAcknowledgements[key] = true;
      value.decisions[0]!.decision = decisionValue;
      value.decisions[0]!.evidenceReviewed = decisionValue !== 'pending';
      value.decisions[0]!.reviewerNote = decisionValue === 'pending' ? '' : 'Synthetic review note.';
      value.decisions[0]!.decidedAt = decisionValue === 'pending' ? null : '2026-07-23T13:00:00Z';
    });
    result = await applyIntegrityDecisions(f.paths);
    assert.equal(result.phase5BReady, false);
  }

  await writeTemplate(f, (value) => {
    acceptAll(value);
    value.authorizePhase5B = true;
    for (const key of SAFETY_ACKNOWLEDGEMENT_KEYS) value.safetyAcknowledgements[key] = true;
  });
  result = await applyIntegrityDecisions(f.paths);
  assert.equal(result.validationPassed, true);
  assert.equal(result.phase5BReady, true);
  assert.equal(result.phase5BAuthorizedByHuman, true);
  assert.equal(result.phase5BStartedAutomatically, false);
  assert.equal(result.decisions.length, 28);
  assert.equal(Object.values(result.safetyAcknowledgements).filter(Boolean).length, 7);
  assert.deepEqual(result.acceptanceSemantics, ACCEPTANCE_SEMANTICS);
  assert.notEqual(f.paths.pendingArtifact, f.paths.decisions);
  assert.notEqual(f.paths.decisions, f.paths.completed);
  assert.notEqual(f.paths.completed, f.paths.completedReport);
  assert.equal((await stat(f.paths.completed)).mode & 0o777, 0o600);
  assert.equal((await stat(f.paths.completedReport)).mode & 0o777, 0o600);
  assert.match(await readFile(f.paths.completedReport, 'utf8'), /data-private-revealed="false"/u);
});
