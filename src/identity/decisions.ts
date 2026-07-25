import { join } from 'node:path';
import { chmod, readdir, rename } from 'node:fs/promises';
import type { PersonResolutionCandidate, PersonResolutionCandidateFile } from './model.js';
import {
  atomicPrivateJson,
  atomicPrivateJsonNoReplace,
  compareText,
  privateDirectory,
  defaultPersonResolutionPaths,
  pathExists,
  readJson,
  sha256File,
  sha256Buffer,
  sortedUnique,
  type PersonResolutionPaths,
} from './paths.js';
import { CANDIDATE_FORMING_RULE_VERSION } from './person-candidates.js';

const ORIGINAL_UNTOUCHED_DECISION_SHA256 =
  '8cff57b3e6fbff9e195cdadb4bd0d7364ecc27976cd8eeb03b9bb4324c25a67b';
const PERSON_DECISIONS = [
  'same-person', 'distinct', 'service-or-organization', 'shared-or-role-mailbox',
  'defer', 'pending',
] as const;
const PERSON_DECISION_WARNING =
  'Every candidate requires explicit human review before any cross-address person map can be produced. Pending candidates never influence merged totals.';
export type PersonResolutionDecisionTemplate = {
  schemaVersion: 1;
  createdAt: string;
  sourceBindings: Record<string, { path: string; sha256: string }>;
  currentEvidenceFingerprint: { algorithm: 'sha256'; sha256: string };
  allowedDecisionValues: readonly string[];
  warning: string;
  acceptedCrossAddressMapCreated: false;
  decisions: Array<{
    candidateId: string;
    memberMailboxIds: [string, string];
    decision: (typeof PERSON_DECISIONS)[number];
    evidenceReviewed: boolean;
    reviewerNote: string;
    decidedAt: string | null;
  }>;
};

export async function supersedeUntouchedPersonResolutionDecisions(options: {
  paths?: Partial<PersonResolutionPaths>;
  now?: Date;
  expectedOriginalSha256?: string;
  expectedCandidateCount?: number;
} = {}): Promise<{
  supersededTemplatePath: string;
  companionMetadataPath: string;
  originalSha256: string;
  originalCandidateCount: number;
  noHumanDecisionsLost: true;
}> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const expectedHash = options.expectedOriginalSha256 ?? ORIGINAL_UNTOUCHED_DECISION_SHA256;
  const expectedCount = options.expectedCandidateCount ?? 189;
  const now = options.now ?? new Date();
  const originalHash = await sha256File(paths.decisions);
  if (originalHash !== expectedHash) {
    throw new Error('phase5b-decision-supersession-original-sha256-mismatch');
  }
  const template = await readJson<PersonResolutionDecisionTemplate>(paths.decisions);
  if (
    template.decisions.length !== expectedCount
    || template.decisions.some((row) =>
      row.decision !== 'pending'
      || row.evidenceReviewed
      || row.reviewerNote !== ''
      || row.decidedAt !== null)
    || (template as { acceptedCrossAddressMapCreated: boolean }).acceptedCrossAddressMapCreated
  ) {
    throw new Error('phase5b-decision-supersession-human-edits-or-state-mismatch');
  }
  const timestamp = now.toISOString()
    .replaceAll(':', '')
    .replaceAll('-', '')
    .replace(/\.(\d{3})Z$/u, '$1Z');
  await privateDirectory(paths.supersededDecisionsRoot);
  const supersededTemplatePath = join(
    paths.supersededDecisionsRoot,
    `person-resolution.decisions.${timestamp}.json`,
  );
  const companionMetadataPath = join(
    paths.supersededDecisionsRoot,
    `person-resolution.decisions.${timestamp}.metadata.json`,
  );
  if (await pathExists(supersededTemplatePath) || await pathExists(companionMetadataPath)) {
    throw new Error('phase5b-decision-supersession-target-exists');
  }
  await rename(paths.decisions, supersededTemplatePath);
  await chmod(supersededTemplatePath, 0o600);
  const metadata = {
    version: 1,
    reason: 'candidate-forming-rule-correction',
    supersededAt: now.toISOString(),
    supersededTemplatePath,
    originalSha256: originalHash,
    originalCandidateCount: template.decisions.length,
    noHumanDecisionsLost: true,
    replacementArtifactPath: paths.decisions,
    supersededDecisionContentsIncludedInPacket: false,
  };
  await atomicPrivateJsonNoReplace(companionMetadataPath, metadata);
  return {
    supersededTemplatePath,
    companionMetadataPath,
    originalSha256: originalHash,
    originalCandidateCount: template.decisions.length,
    noHumanDecisionsLost: true,
  };
}

export async function preparePersonResolutionDecisions(
  options: { paths?: Partial<PersonResolutionPaths>; now?: Date } = {},
): Promise<PersonResolutionDecisionTemplate> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const [candidateFile, reconciliation] = await Promise.all([
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<Record<string, unknown>>(paths.reconciliation),
  ]);
  if (reconciliation.passed !== true) throw new Error('phase5b-decision-reconciliation-not-passed');
  if (candidateFile.candidates.some((candidate) =>
    (candidate as { accepted: unknown }).accepted !== false)) {
    throw new Error('phase5b-decision-candidate-already-accepted');
  }
  const bindingPaths = {
    mailboxIndex: paths.mailboxEntities,
    mailboxSummary: paths.mailboxSummary,
    candidateSummary: paths.candidates,
    candidateEvidence: paths.candidateEvidence,
    candidateInflationAudit: paths.candidateInflationAudit,
    displayNameAliasSignals: paths.displayNameAliasSignals,
    identityEvidence: paths.identityEvidence,
    selfConfiguration: paths.identities,
    closeoutCompletion: paths.closeoutCompleted,
    runState: paths.runState,
  };
  const sourceBindings: Record<string, { path: string; sha256: string }> = Object.fromEntries(await Promise.all(
    Object.entries(bindingPaths).map(async ([id, path]) => [
      id,
      { path, sha256: await sha256File(path) },
    ] as const),
  ));
  const fingerprint = sha256Buffer(Buffer.from(JSON.stringify(sourceBindings), 'utf8'));
  const template: PersonResolutionDecisionTemplate = {
    schemaVersion: 1,
    createdAt: (options.now ?? new Date()).toISOString(),
    sourceBindings,
    currentEvidenceFingerprint: { algorithm: 'sha256', sha256: fingerprint },
    allowedDecisionValues: PERSON_DECISIONS,
    warning: PERSON_DECISION_WARNING,
    acceptedCrossAddressMapCreated: false,
    decisions: candidateFile.candidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      memberMailboxIds: candidate.memberMailboxIds,
      decision: 'pending',
      evidenceReviewed: false,
      reviewerNote: '',
      decidedAt: null,
    })),
  };
  await atomicPrivateJsonNoReplace(paths.decisions, template);
  const supersessionNames = (await readdir(paths.supersededDecisionsRoot).catch(() => []))
    .filter((name) => name.endsWith('.metadata.json'))
    .sort(compareText);
  const latestSupersession = supersessionNames.at(-1);
  const supersessionMetadata = latestSupersession
    ? await readJson<Record<string, unknown>>(join(paths.supersededDecisionsRoot, latestSupersession))
    : undefined;
  const metadata = {
    version: 2,
    decisionTemplatePath: paths.decisions,
    decisionTemplateSha256: await sha256File(paths.decisions),
    candidateCount: template.decisions.length,
    pendingDecisionCount: template.decisions.length,
    emptyCandidateQueueValid: template.decisions.length === 0,
    candidateFormingRuleVersion: CANDIDATE_FORMING_RULE_VERSION,
    allowedDecisionValues: template.allowedDecisionValues,
    warning: template.warning,
    sourceBindings: template.sourceBindings,
    humanDecisionContentsIncluded: false,
    reviewerNotesIncluded: false,
    acceptedCrossAddressMapCreated: false,
    ...(supersessionMetadata === undefined ? {} : {
      supersession: {
        reason: supersessionMetadata.reason,
        supersededTemplatePath: supersessionMetadata.supersededTemplatePath,
        originalSha256: supersessionMetadata.originalSha256,
        originalCandidateCount: supersessionMetadata.originalCandidateCount,
        noHumanDecisionsLost: supersessionMetadata.noHumanDecisionsLost,
        replacementArtifactPath: supersessionMetadata.replacementArtifactPath,
      },
    }),
  };
  await atomicPrivateJson(paths.decisionMetadata, metadata);
  return template;
}

export async function validatePersonResolutionDecisionBindings(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<{ passed: boolean; reasonCodes: string[]; pendingCount: number }> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const reasons: string[] = [];
  let pendingCount = 0;
  try {
    const [template, candidateFile] = await Promise.all([
      readJson<PersonResolutionDecisionTemplate>(paths.decisions),
      readJson<PersonResolutionCandidateFile>(paths.candidates),
    ]);
    for (const binding of Object.values(template.sourceBindings)) {
      if (await sha256File(binding.path) !== binding.sha256) reasons.push('decision-binding-stale');
    }
    const fingerprint = sha256Buffer(Buffer.from(JSON.stringify(template.sourceBindings), 'utf8'));
    if (fingerprint !== template.currentEvidenceFingerprint.sha256) {
      reasons.push('decision-fingerprint-mismatch');
    }
    if (JSON.stringify(template.allowedDecisionValues) !== JSON.stringify(PERSON_DECISIONS)) {
      reasons.push('decision-values-mismatch');
    }
    if (template.warning !== PERSON_DECISION_WARNING) reasons.push('decision-warning-mismatch');
    if ((template as { acceptedCrossAddressMapCreated: unknown }).acceptedCrossAddressMapCreated !== false) {
      reasons.push('decision-map-already-created');
    }
    pendingCount = template.decisions.filter((row) => row.decision === 'pending').length;
    if (
      pendingCount !== template.decisions.length
      || template.decisions.some((row) => row.evidenceReviewed || row.reviewerNote || row.decidedAt)
    ) reasons.push('decision-template-not-entirely-pending');
    if (
      template.decisions.length !== candidateFile.candidates.length
      || template.decisions.some((row, index) => {
        const candidate = candidateFile.candidates[index] as PersonResolutionCandidate;
        return row.candidateId !== candidate.candidateId
          || JSON.stringify(row.memberMailboxIds) !== JSON.stringify(candidate.memberMailboxIds);
      })
    ) reasons.push('decision-template-candidate-set-mismatch');
  } catch {
    reasons.push('decision-template-read-failed');
  }
  return { passed: reasons.length === 0, reasonCodes: sortedUnique(reasons), pendingCount };
}
