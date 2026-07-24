/* Runtime checks intentionally revalidate untrusted, manually edited JSON values. */
/* eslint-disable @typescript-eslint/no-unnecessary-boolean-literal-compare, @typescript-eslint/no-unnecessary-condition */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  access,
  chmod,
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertPrivatePacketAllowlisted } from './private-analysis-review.js';

export const INTEGRITY_DECISION_COUNT = 28;
export const INTEGRITY_PACKET_PROFILE = 'deep-context-integrity-closeout';
export const ALLOWED_INTEGRITY_DECISIONS = ['pending', 'accepted', 'rejected', 'deferred'] as const;
export const SAFETY_ACKNOWLEDGEMENT_KEYS = [
  'signatureConfidenceIsSpanDetectionConfidenceOnly',
  'signatureEvidenceCannotIndependentlyMergePeople',
  'serviceAndOrganizationContactEvidenceRemainsDistinctFromPersonEvidence',
  'phoneOrFaxEvidenceCannotEstablishPersonIdentityAlone',
  'noncanonicalThreadEdgesRemainNoncanonical',
  'ambiguousAttachmentsRemainUnresolved',
  'sourceBoundariesRemainPreserved',
] as const;

export const ACCEPTANCE_SEMANTICS = {
  acceptedMeans: [
    'the item was reviewed',
    'the evidence and documented limitations are understood',
    'the artifact is adequate for the next controlled phase',
    'any candidate, heuristic, ambiguity, or warning remains subject to its documented constraints',
  ],
  acceptedDoesNotMean: [
    'every signature belongs to the sender',
    'every address or phone belongs to a person',
    'every weak thread edge is a real conversation',
    'every ambiguous attachment has been resolved',
    'a person merge or ownership decision has been made',
  ],
} as const;

export const AUTHORIZATION_WARNING =
  'Authorization and safety acknowledgements do not bypass item validation, evidence-currentness checks, packet validation, or the Phase 5B stop boundary.';

type PacketPointer = {
  version: number;
  profile: string;
  packetPath: string;
  archiveEntryCount: number;
  hashedPayloadEntryCount: number;
  sizeBytes: number;
  sha256: string;
};

type PacketManifestFile = {
  packetPath: string;
  sizeBytes: number;
  sha256: string;
};

type PacketManifest = {
  profile: string;
  archiveEntryCount: number;
  hashedPayloadEntryCount: number;
  uncompressedPayloadBytes: number;
  archiveBytes: number;
  sourceArchivesIncluded: boolean;
  fullDirectedIndexesIncluded: boolean;
  containsAllMailboxIdentities: boolean;
  containsFullPrivateLookup: boolean;
  containsAllMessages: boolean;
  containsFullBodies: boolean;
  containsAttachmentBytes: boolean;
  containsFullContacts: boolean;
  containsFullCalendar: boolean;
  rowAndExcerptCaps?: Record<string, unknown>;
  files: PacketManifestFile[];
};

type PendingDecision = {
  itemId: string;
  label: string;
  decision: string;
  evidenceArtifactPaths: string[];
};

type PendingArtifact = {
  decisionCount: number;
  pendingDecisionCount: number;
  acceptedDecisionCount: number;
  phase5BBlocked: boolean;
  decisions: PendingDecision[];
};

export type HumanIntegrityDecision = {
  itemId: string;
  label: string;
  decision: (typeof ALLOWED_INTEGRITY_DECISIONS)[number];
  evidenceReviewed: boolean;
  reviewerNote: string;
  decidedAt: string | null;
};

export type IntegrityDecisionTemplate = {
  schemaVersion: 1;
  sourcePendingArtifact: { path: string; sha256: string };
  sourceCloseoutPacket: {
    path: string;
    archiveSha256: string;
    rootManifestSha256: string;
    archiveEntryCount: number;
    hashedPayloadEntryCount: number;
    profile: string;
  };
  sourceRunState: { path: string; sha256: string };
  currentArtifactFingerprint: { algorithm: 'sha256'; sha256: string };
  acceptanceSemantics: typeof ACCEPTANCE_SEMANTICS;
  authorizationWarning: typeof AUTHORIZATION_WARNING;
  allowedDecisionValues: readonly string[];
  authorizePhase5B: boolean;
  safetyAcknowledgements: Record<(typeof SAFETY_ACKNOWLEDGEMENT_KEYS)[number], boolean>;
  decisions: HumanIntegrityDecision[];
};

export type IntegrityDecisionPaths = {
  workingRoot: string;
  pendingArtifact: string;
  packetPointer: string;
  runState: string;
  decisions: string;
  completed: string;
  completedReport: string;
  repositoryReviewDirectory: string;
  personMap: string;
  personSummary: string;
};

export type PacketValidation = {
  archiveSha256: string;
  rootManifestSha256: string;
  archiveEntryCount: number;
  hashedPayloadEntryCount: number;
  payloadHashFailures: number;
  payloadSizeFailures: number;
  manifest: PacketManifest | null;
  reasonCodes: string[];
};

export type CompletedIntegrityCloseout = {
  schemaVersion: 1;
  phase: '5A-human-closeout';
  decisionCount: number;
  decisionCounts: Record<string, number>;
  evidenceReviewedCount: number;
  safetyAcknowledgementCount: number;
  safetyAcknowledgedCount: number;
  authorizePhase5B: boolean;
  validationPassed: boolean;
  evidenceCurrent: boolean;
  packetValidationPassed: boolean;
  integrityAuditsPassed: boolean;
  phase5BReady: boolean;
  phase5BAuthorizedByHuman: boolean;
  phase5BStartedAutomatically: false;
  boundedReasonCodes: string[];
  acceptanceSemantics: typeof ACCEPTANCE_SEMANTICS;
  safetyAcknowledgements: Record<(typeof SAFETY_ACKNOWLEDGEMENT_KEYS)[number], boolean>;
  decisions: HumanIntegrityDecision[];
  sourceBindings: IntegrityDecisionTemplate['sourcePendingArtifact'] & {
    packetArchiveSha256: string;
    packetRootManifestSha256: string;
    runStateSha256: string;
    currentArtifactFingerprint: string;
  };
};

export const defaultIntegrityDecisionPaths = (): IntegrityDecisionPaths => {
  const workingRoot = resolve('working');
  return {
    workingRoot,
    pendingArtifact: join(workingRoot, 'deep-context/integrity-closeout.review.json'),
    packetPointer: join(workingRoot, 'deep-context/deep-context-integrity-closeout-packet.json'),
    runState: join(workingRoot, 'deep-context/run-state.json'),
    decisions: join(workingRoot, 'deep-context/integrity-closeout.decisions.json'),
    completed: join(workingRoot, 'deep-context/integrity-closeout.completed.json'),
    completedReport: join(workingRoot, 'deep-context/integrity-closeout-completed-report.html'),
    repositoryReviewDirectory: resolve('repo-reviews'),
    personMap: resolve('private-data/person-email-map.json'),
    personSummary: join(workingRoot, 'person-summary.json'),
  };
};

const sortedUnique = (values: string[]): string[] => [...new Set(values)].sort();

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

const sha256Buffer = (value: Buffer): string => createHash('sha256').update(value).digest('hex');

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

function runUnzip(path: string, args: string[]): Buffer {
  const result = spawnSync('unzip', [...args, path], {
    encoding: null,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0 || !Buffer.isBuffer(result.stdout)) {
    throw new Error('packet-unzip-failed');
  }
  return result.stdout;
}

function zipListing(path: string): string[] {
  return runUnzip(path, ['-Z1'])
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .sort();
}

function zipEntry(path: string, entry: string): Buffer {
  const result = spawnSync('unzip', ['-p', path, entry], {
    encoding: null,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0 || !Buffer.isBuffer(result.stdout)) {
    throw new Error('packet-entry-read-failed');
  }
  return result.stdout;
}

export async function validateCloseoutPacket(
  pointer: PacketPointer,
  expected?: { archiveSha256?: string; rootManifestSha256?: string },
): Promise<PacketValidation> {
  const reasons: string[] = [];
  let archiveSha256 = '';
  let rootManifestSha256 = '';
  let listing: string[] = [];
  let manifest: PacketManifest | null = null;
  let payloadHashFailures = 0;
  let payloadSizeFailures = 0;
  try {
    const metadata = await stat(pointer.packetPath);
    archiveSha256 = await sha256File(pointer.packetPath);
    if (metadata.size !== pointer.sizeBytes) reasons.push('packet-archive-size-mismatch');
    if (archiveSha256 !== pointer.sha256) reasons.push('packet-pointer-archive-hash-mismatch');
    if (expected?.archiveSha256 !== undefined && archiveSha256 !== expected.archiveSha256) {
      reasons.push('packet-archive-hash-mismatch');
    }
    listing = zipListing(pointer.packetPath);
    const manifestBytes = zipEntry(pointer.packetPath, 'manifest.json');
    rootManifestSha256 = sha256Buffer(manifestBytes);
    if (
      expected?.rootManifestSha256 !== undefined
      && rootManifestSha256 !== expected.rootManifestSha256
    ) {
      reasons.push('packet-root-manifest-hash-mismatch');
    }
    manifest = JSON.parse(manifestBytes.toString('utf8')) as PacketManifest;
    if (pointer.profile !== INTEGRITY_PACKET_PROFILE || manifest.profile !== INTEGRITY_PACKET_PROFILE) {
      reasons.push('packet-profile-mismatch');
    }
    if (
      listing.length !== pointer.archiveEntryCount
      || listing.length !== manifest.archiveEntryCount
    ) {
      reasons.push('packet-entry-count-mismatch');
    }
    if (
      manifest.files.length !== pointer.hashedPayloadEntryCount
      || manifest.files.length !== manifest.hashedPayloadEntryCount
    ) {
      reasons.push('packet-payload-count-mismatch');
    }
    const expectedListing = [...manifest.files.map((row) => row.packetPath), 'manifest.json'].sort();
    if (JSON.stringify(listing) !== JSON.stringify(expectedListing)) {
      reasons.push('packet-listing-mismatch');
    }
    let payloadBytes = 0;
    for (const file of manifest.files) {
      const bytes = zipEntry(pointer.packetPath, file.packetPath);
      payloadBytes += bytes.length;
      if (bytes.length !== file.sizeBytes) payloadSizeFailures += 1;
      if (sha256Buffer(bytes) !== file.sha256) payloadHashFailures += 1;
      if (file.packetPath !== 'NOT-SANITIZED.md') {
        try {
          assertPrivatePacketAllowlisted(file.packetPath, INTEGRITY_PACKET_PROFILE);
        } catch {
          reasons.push('packet-allowlist-failed');
        }
      }
    }
    if (payloadBytes !== manifest.uncompressedPayloadBytes) payloadSizeFailures += 1;
    if (payloadSizeFailures > 0) reasons.push('packet-payload-size-mismatch');
    if (payloadHashFailures > 0) reasons.push('packet-payload-hash-mismatch');
    if (metadata.size !== manifest.archiveBytes || metadata.size > 25 * 1024 * 1024) {
      reasons.push('packet-cap-failed');
    }
    const caps = manifest.rowAndExcerptCaps ?? {};
    if (
      typeof caps.bodyExcerptUnicodeCharacters !== 'number'
      || caps.bodyExcerptUnicodeCharacters > 2000
      || typeof caps.compressedPacketBytes !== 'number'
      || caps.compressedPacketBytes > 25 * 1024 * 1024
    ) {
      reasons.push('packet-cap-failed');
    }
    if (
      manifest.sourceArchivesIncluded !== false
      || manifest.fullDirectedIndexesIncluded !== false
      || manifest.containsAllMailboxIdentities !== false
      || manifest.containsFullPrivateLookup !== false
      || manifest.containsAllMessages !== false
      || manifest.containsFullBodies !== false
      || manifest.containsAttachmentBytes !== false
      || manifest.containsFullContacts !== false
      || manifest.containsFullCalendar !== false
    ) {
      reasons.push('packet-exclusion-failed');
    }
  } catch {
    reasons.push('packet-validation-failed');
  }
  return {
    archiveSha256,
    rootManifestSha256,
    archiveEntryCount: listing.length,
    hashedPayloadEntryCount: manifest?.files.length ?? 0,
    payloadHashFailures,
    payloadSizeFailures,
    manifest,
    reasonCodes: sortedUnique(reasons),
  };
}

function validatePendingArtifact(pending: PendingArtifact): void {
  const ids = pending.decisions.map((row) => row.itemId);
  if (
    pending.decisionCount !== INTEGRITY_DECISION_COUNT
    || pending.decisions.length !== INTEGRITY_DECISION_COUNT
    || new Set(ids).size !== INTEGRITY_DECISION_COUNT
    || pending.pendingDecisionCount !== INTEGRITY_DECISION_COUNT
    || pending.acceptedDecisionCount !== 0
    || pending.phase5BBlocked !== true
    || pending.decisions.some((row) => row.decision !== 'pending')
  ) {
    throw new Error('pending-artifact-is-not-an-exact-read-only-28-item-template');
  }
}

function currentArtifactFingerprint(values: {
  pendingSha256: string;
  packetSha256: string;
  manifestSha256: string;
  runStateSha256: string;
}): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

async function atomicPrivateText(path: string, value: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(dirname(path), 0o700);
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, value, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

async function atomicPrivateJsonNoReplace(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(dirname(path), 0o700);
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    await link(temporary, path);
    await chmod(path, 0o600);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

export async function prepareIntegrityDecisions(
  options: Partial<IntegrityDecisionPaths> & { now?: Date } = {},
): Promise<IntegrityDecisionTemplate> {
  const paths = { ...defaultIntegrityDecisionPaths(), ...options };
  const pending = await readJson<PendingArtifact>(paths.pendingArtifact);
  validatePendingArtifact(pending);
  const pointer = await readJson<PacketPointer>(paths.packetPointer);
  const packet = await validateCloseoutPacket(pointer);
  if (packet.reasonCodes.length > 0) {
    throw new Error(`current-closeout-packet-failed-validation:${packet.reasonCodes.join(',')}`);
  }
  const pendingSha256 = await sha256File(paths.pendingArtifact);
  const runStateSha256 = await sha256File(paths.runState);
  const fingerprint = currentArtifactFingerprint({
    pendingSha256,
    packetSha256: packet.archiveSha256,
    manifestSha256: packet.rootManifestSha256,
    runStateSha256,
  });
  const template: IntegrityDecisionTemplate = {
    schemaVersion: 1,
    sourcePendingArtifact: { path: paths.pendingArtifact, sha256: pendingSha256 },
    sourceCloseoutPacket: {
      path: pointer.packetPath,
      archiveSha256: packet.archiveSha256,
      rootManifestSha256: packet.rootManifestSha256,
      archiveEntryCount: packet.archiveEntryCount,
      hashedPayloadEntryCount: packet.hashedPayloadEntryCount,
      profile: INTEGRITY_PACKET_PROFILE,
    },
    sourceRunState: { path: paths.runState, sha256: runStateSha256 },
    currentArtifactFingerprint: { algorithm: 'sha256', sha256: fingerprint },
    acceptanceSemantics: ACCEPTANCE_SEMANTICS,
    authorizationWarning: AUTHORIZATION_WARNING,
    allowedDecisionValues: ALLOWED_INTEGRITY_DECISIONS,
    authorizePhase5B: false,
    safetyAcknowledgements: Object.fromEntries(
      SAFETY_ACKNOWLEDGEMENT_KEYS.map((key) => [key, false]),
    ) as IntegrityDecisionTemplate['safetyAcknowledgements'],
    decisions: pending.decisions.map((row) => ({
      itemId: row.itemId,
      label: row.label,
      decision: 'pending',
      evidenceReviewed: false,
      reviewerNote: '',
      decidedAt: null,
    })),
  };
  await atomicPrivateJsonNoReplace(paths.decisions, template);
  return template;
}

function validDecidedAt(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}

async function referencedEvidenceExists(
  pending: PendingArtifact,
  paths: IntegrityDecisionPaths,
): Promise<boolean> {
  for (const item of pending.decisions) {
    for (const evidencePath of item.evidenceArtifactPaths) {
      if (evidencePath === 'repository-review ZIP') {
        try {
          const names = await readdir(paths.repositoryReviewDirectory);
          if (!names.some((name) => /^mail-archive-analyzer-repo-review-.*\.zip$/u.test(name))) return false;
        } catch {
          return false;
        }
        continue;
      }
      if (isAbsolute(evidencePath) || evidencePath.includes('\\')) return false;
      const absolute = resolve(paths.workingRoot, evidencePath);
      const rel = relative(paths.workingRoot, absolute);
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
      try {
        if (!(await stat(absolute)).isFile()) return false;
      } catch {
        return false;
      }
    }
  }
  return true;
}

async function auditReasonCodes(paths: IntegrityDecisionPaths): Promise<string[]> {
  const reasons: string[] = [];
  const deepRoot = join(paths.workingRoot, 'deep-context');
  try {
    const [failed, residue, coverage, attachment, reconciliation, identity, preflight, thread] =
      await Promise.all([
        readJson<Record<string, unknown>>(join(deepRoot, 'failed-representation-audit.json')),
        readJson<Record<string, unknown>>(join(deepRoot, 'canonical-markup-residue-audit.json')),
        readJson<Record<string, unknown>>(join(deepRoot, 'quality-selection-coverage.json')),
        readJson<Record<string, unknown>>(join(deepRoot, 'outlook/attachment-reference-reconciliation.json')),
        readJson<Record<string, unknown>>(join(deepRoot, 'deep-context-reconciliation.json')),
        readJson<Record<string, unknown>>(join(deepRoot, 'identity-evidence-summary.json')),
        readJson<Record<string, unknown>>(join(paths.workingRoot, 'person-resolution-preflight.json')),
        readJson<Record<string, unknown>>(join(deepRoot, 'thread-header-evidence-summary.json')),
      ]);
    if (failed.passed !== true) reasons.push('failed-representation-audit-failed');
    if (residue.passed !== true) reasons.push('canonical-markup-residue-audit-failed');
    if (coverage.passed !== true) reasons.push('quality-selection-coverage-failed');
    if (attachment.passed !== true) reasons.push('attachment-reconciliation-failed');
    const probeCoverage = reconciliation.requiredProbeFamilyCoverage as Record<string, unknown> | undefined;
    if (reconciliation.passed !== true || probeCoverage?.passed !== true) {
      reasons.push('deep-context-reconciliation-failed');
    }
    if (identity.acceptedPersonMapCreated !== false || identity.addressesMerged !== false) {
      reasons.push('identity-boundary-failed');
    }
    if (preflight.acceptedPersonMapCreated !== false || preflight.addressesMerged !== false) {
      reasons.push('person-resolution-boundary-failed');
    }
    if (thread.canonicalConversationsConstructed !== false) {
      reasons.push('canonical-conversation-boundary-failed');
    }
  } catch {
    reasons.push('integrity-audit-read-failed');
  }
  if (await pathExists(paths.personMap)) reasons.push('person-map-already-exists');
  if (await pathExists(paths.personSummary)) reasons.push('person-summary-already-exists');
  return sortedUnique(reasons);
}

function maskedCompletedReport(value: CompletedIntegrityCloseout): string {
  const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';img-src 'none';connect-src 'none'"><title>Private integrity closeout completion</title><style>body{font:16px system-ui;max-width:1000px;margin:3rem auto;padding:1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}[data-private-revealed=false] #details{display:none}.warning{border-left:4px solid #a65;padding-left:1rem}</style></head><body><main id="report" data-private-revealed="false"><h1>Phase 5A integrity closeout completion</h1><p class="warning">Private, local, and masked by default. This report never starts Phase 5B.</p><p>Phase 5B ready: <strong>${String(value.phase5BReady)}</strong></p><label><input id="reveal" type="checkbox"> Reveal completed closeout details</label><pre id="details"></pre></main><script>(()=>{const bytes=Uint8Array.from(atob('${encoded}'),c=>c.charCodeAt(0));const decoded=new TextDecoder('utf-8',{fatal:true}).decode(bytes);const root=document.getElementById('report'),toggle=document.getElementById('reveal'),details=document.getElementById('details');toggle.addEventListener('change',()=>{root.dataset.privateRevealed=String(toggle.checked);details.textContent=toggle.checked?JSON.stringify(JSON.parse(decoded),null,2):''});})();</script></body></html>\n`;
}

export async function applyIntegrityDecisions(
  options: Partial<IntegrityDecisionPaths> = {},
): Promise<CompletedIntegrityCloseout> {
  const paths = { ...defaultIntegrityDecisionPaths(), ...options };
  const reasons: string[] = [];
  const authorizationReasons: string[] = [];
  const pending = await readJson<PendingArtifact>(paths.pendingArtifact);
  const decisions = await readJson<IntegrityDecisionTemplate>(paths.decisions);
  try {
    validatePendingArtifact(pending);
  } catch {
    reasons.push('pending-artifact-shape-invalid');
  }
  const pendingSha256 = await sha256File(paths.pendingArtifact);
  const runStateSha256 = await sha256File(paths.runState);
  const pointer = await readJson<PacketPointer>(paths.packetPointer);
  const packet = await validateCloseoutPacket(pointer, {
    archiveSha256: decisions.sourceCloseoutPacket?.archiveSha256,
    rootManifestSha256: decisions.sourceCloseoutPacket?.rootManifestSha256,
  });
  reasons.push(...packet.reasonCodes);
  const fingerprint = currentArtifactFingerprint({
    pendingSha256,
    packetSha256: packet.archiveSha256,
    manifestSha256: packet.rootManifestSha256,
    runStateSha256,
  });
  if (decisions.schemaVersion !== 1) reasons.push('decision-schema-version-invalid');
  if (JSON.stringify(decisions.acceptanceSemantics) !== JSON.stringify(ACCEPTANCE_SEMANTICS)) {
    reasons.push('acceptance-semantics-changed');
  }
  if (decisions.authorizationWarning !== AUTHORIZATION_WARNING) {
    reasons.push('authorization-warning-changed');
  }
  if (JSON.stringify(decisions.allowedDecisionValues) !== JSON.stringify(ALLOWED_INTEGRITY_DECISIONS)) {
    reasons.push('allowed-decision-values-changed');
  }
  if (
    decisions.sourcePendingArtifact?.path !== paths.pendingArtifact
    || decisions.sourcePendingArtifact?.sha256 !== pendingSha256
  ) {
    reasons.push('pending-artifact-hash-mismatch');
  }
  if (
    decisions.sourceCloseoutPacket?.path !== pointer.packetPath
    || decisions.sourceCloseoutPacket?.archiveSha256 !== packet.archiveSha256
    || decisions.sourceCloseoutPacket?.rootManifestSha256 !== packet.rootManifestSha256
    || decisions.sourceCloseoutPacket?.profile !== INTEGRITY_PACKET_PROFILE
    || decisions.sourceCloseoutPacket?.archiveEntryCount !== packet.archiveEntryCount
    || decisions.sourceCloseoutPacket?.hashedPayloadEntryCount !== packet.hashedPayloadEntryCount
  ) {
    reasons.push('packet-binding-mismatch');
  }
  if (
    decisions.sourceRunState?.path !== paths.runState
    || decisions.sourceRunState?.sha256 !== runStateSha256
  ) {
    reasons.push('run-state-fingerprint-mismatch');
  }
  if (decisions.currentArtifactFingerprint?.sha256 !== fingerprint) {
    reasons.push('current-artifact-fingerprint-mismatch');
  }
  if (decisions.currentArtifactFingerprint?.algorithm !== 'sha256') {
    reasons.push('current-artifact-fingerprint-algorithm-invalid');
  }
  if (!(await referencedEvidenceExists(pending, paths))) {
    reasons.push('referenced-evidence-missing');
  }

  const currentById = new Map(pending.decisions.map((row) => [row.itemId, row]));
  const humanRows = Array.isArray(decisions.decisions)
    ? decisions.decisions.filter(
      (row): row is HumanIntegrityDecision => typeof row === 'object' && row !== null,
    )
    : [];
  if (!Array.isArray(decisions.decisions) || humanRows.length !== decisions.decisions.length) {
    reasons.push('decision-row-shape-invalid');
  }
  const decisionIds = humanRows.map((row) => row.itemId);
  if (
    decisionIds.length !== INTEGRITY_DECISION_COUNT
    || new Set(decisionIds).size !== INTEGRITY_DECISION_COUNT
  ) {
    reasons.push('decision-item-count-or-duplicate-invalid');
  }
  if (
    currentById.size !== new Set(decisionIds).size
    || decisionIds.some((itemId) => !currentById.has(itemId))
  ) {
    reasons.push('decision-item-id-set-mismatch');
  }

  const decisionCounts: Record<string, number> = {
    pending: 0,
    accepted: 0,
    rejected: 0,
    deferred: 0,
  };
  let evidenceReviewedCount = 0;
  for (const row of humanRows) {
    const current = currentById.get(row.itemId);
    if (current?.label !== row.label) reasons.push('decision-label-mismatch');
    if (!ALLOWED_INTEGRITY_DECISIONS.includes(row.decision)) {
      reasons.push('decision-value-invalid');
      continue;
    }
    decisionCounts[row.decision] = (decisionCounts[row.decision] ?? 0) + 1;
    evidenceReviewedCount += intBoolean(row.evidenceReviewed);
    if (row.decision !== 'pending' && row.evidenceReviewed !== true) {
      reasons.push('nonpending-decision-evidence-not-reviewed');
    }
    if (row.decision !== 'pending' && !validDecidedAt(row.decidedAt)) {
      reasons.push('nonpending-decision-date-missing');
    }
    if (
      (row.decision === 'rejected' || row.decision === 'deferred')
      && (typeof row.reviewerNote !== 'string' || row.reviewerNote.trim().length === 0)
    ) {
      reasons.push('rejected-or-deferred-note-missing');
    }
  }

  const acknowledgementObject: Record<string, unknown> =
    typeof decisions.safetyAcknowledgements === 'object'
    && decisions.safetyAcknowledgements !== null
      ? decisions.safetyAcknowledgements
      : {};
  const acknowledgementKeys = decisions.safetyAcknowledgements === undefined
    ? []
    : Object.keys(acknowledgementObject).sort();
  if (
    JSON.stringify(acknowledgementKeys)
    !== JSON.stringify([...SAFETY_ACKNOWLEDGEMENT_KEYS].sort())
  ) {
    reasons.push('safety-acknowledgement-key-set-invalid');
  }
  const safetyAcknowledgedCount = SAFETY_ACKNOWLEDGEMENT_KEYS.reduce(
    (total, key) => total + intBoolean(acknowledgementObject[key] === true),
    0,
  );

  const auditReasons = await auditReasonCodes(paths);
  reasons.push(...auditReasons);
  if ((decisionCounts.pending ?? 0) > 0) authorizationReasons.push('pending-decisions-remain');
  if ((decisionCounts.rejected ?? 0) > 0) authorizationReasons.push('rejected-decisions-remain');
  if ((decisionCounts.deferred ?? 0) > 0) authorizationReasons.push('deferred-decisions-remain');
  if (evidenceReviewedCount !== INTEGRITY_DECISION_COUNT) {
    authorizationReasons.push('not-all-evidence-reviewed');
  }
  if (decisions.authorizePhase5B !== true) authorizationReasons.push('phase5b-authorization-not-explicit');
  if (safetyAcknowledgedCount !== SAFETY_ACKNOWLEDGEMENT_KEYS.length) {
    authorizationReasons.push('safety-acknowledgements-incomplete');
  }
  const validationReasons = sortedUnique(reasons);
  const boundedReasonCodes = sortedUnique([...validationReasons, ...authorizationReasons]);
  const ready =
    validationReasons.length === 0
    && decisionCounts.accepted === INTEGRITY_DECISION_COUNT
    && evidenceReviewedCount === INTEGRITY_DECISION_COUNT
    && decisions.authorizePhase5B === true
    && safetyAcknowledgedCount === SAFETY_ACKNOWLEDGEMENT_KEYS.length;
  const completed: CompletedIntegrityCloseout = {
    schemaVersion: 1,
    phase: '5A-human-closeout',
    decisionCount: humanRows.length,
    decisionCounts,
    evidenceReviewedCount,
    safetyAcknowledgementCount: SAFETY_ACKNOWLEDGEMENT_KEYS.length,
    safetyAcknowledgedCount,
    authorizePhase5B: decisions.authorizePhase5B === true,
    validationPassed: validationReasons.length === 0,
    evidenceCurrent: !validationReasons.some((code) => /hash|fingerprint|binding|missing/u.test(code)),
    packetValidationPassed: packet.reasonCodes.length === 0,
    integrityAuditsPassed: auditReasons.length === 0,
    phase5BReady: ready,
    phase5BAuthorizedByHuman: ready,
    phase5BStartedAutomatically: false,
    boundedReasonCodes,
    acceptanceSemantics: ACCEPTANCE_SEMANTICS,
    safetyAcknowledgements: Object.fromEntries(
      SAFETY_ACKNOWLEDGEMENT_KEYS.map(
        (key) => [key, acknowledgementObject[key] === true],
      ),
    ) as CompletedIntegrityCloseout['safetyAcknowledgements'],
    decisions: humanRows,
    sourceBindings: {
      path: paths.pendingArtifact,
      sha256: pendingSha256,
      packetArchiveSha256: packet.archiveSha256,
      packetRootManifestSha256: packet.rootManifestSha256,
      runStateSha256,
      currentArtifactFingerprint: fingerprint,
    },
  };
  await atomicPrivateText(paths.completed, `${JSON.stringify(completed, null, 2)}\n`);
  await atomicPrivateText(paths.completedReport, maskedCompletedReport(completed));
  return completed;
}

function intBoolean(value: boolean): number {
  return value ? 1 : 0;
}
