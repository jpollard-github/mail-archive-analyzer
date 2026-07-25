import type { MailboxEntity, PersonResolutionCandidate, PersonResolutionCandidateFile } from './model.js';
import {
  atomicPrivateJson,
  defaultPersonResolutionPaths,
  mailboxId,
  pathExists,
  readJson,
  readNdjson,
  sortedUnique,
  type PersonResolutionPaths,
} from './paths.js';
import {
  CANDIDATE_FORMING_RULE_VERSION,
  CORROBORATING_ONLY_REASON_TYPES,
  INDEPENDENT_CANDIDATE_REASON_TYPES,
} from './person-candidates.js';

export async function reconcilePersonResolution(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const [entities, candidateFile, evidenceRows, inflationAudit, aliasSignals, mailboxSummary] =
    await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readNdjson<{
      candidateId: string;
      memberMailboxIds: string[];
      evidenceReasons: PersonResolutionCandidate['evidenceReasons'];
      accepted: boolean;
      cautionFlags: string[];
    }>(paths.candidateEvidence, true),
    readJson<{ passed: boolean }>(paths.candidateInflationAudit),
    readJson<{
      groups: Array<{ candidateDecisionRequired: boolean }>;
      candidateDecisionRequired: boolean;
      influencesMergedPersonTotals: boolean;
    }>(paths.displayNameAliasSignals),
    readJson<Record<string, unknown>>(paths.mailboxSummary),
  ]);
  const reasons: string[] = [];
  if (mailboxSummary.reconciliation === undefined
    || (mailboxSummary.reconciliation as Record<string, unknown>).passed !== true) {
    reasons.push('mailbox-summary-reconciliation-failed');
  }
  if (!inflationAudit.passed) reasons.push('candidate-inflation-audit-failed');
  if (candidateFile.candidateFormingRuleVersion !== CANDIDATE_FORMING_RULE_VERSION) {
    reasons.push('candidate-forming-rule-version-mismatch');
  }
  const entityIds = new Set(entities.map((entity) => entity.mailboxId));
  if (entityIds.size !== entities.length) reasons.push('duplicate-mailbox-id');
  if (new Set(entities.map((entity) => entity.normalizedAddress)).size !== entities.length) {
    reasons.push('duplicate-normalized-address');
  }
  if (entities.some((entity) => mailboxId(entity.normalizedAddress) !== entity.mailboxId)) {
    reasons.push('unstable-mailbox-id');
  }
  const candidateIds = new Set(candidateFile.candidates.map((candidate) => candidate.candidateId));
  if (candidateIds.size !== candidateFile.candidates.length) reasons.push('duplicate-candidate-id');
  for (const candidate of candidateFile.candidates) {
    if ((candidate as { accepted: unknown }).accepted !== false) {
      reasons.push('candidate-accepted-before-human-review');
    }
    if (candidate.memberMailboxIds.some((id) => !entityIds.has(id))) {
      reasons.push('candidate-mailbox-reference-missing');
    }
    if (candidate.memberMailboxIds.some((id) => entities.find((entity) => entity.mailboxId === id)?.authoritativeSelf)) {
      reasons.push('self-mailbox-proposed-as-person-candidate');
    }
    if (!candidate.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))) {
      reasons.push('candidate-without-independent-forming-evidence');
    }
    if (candidate.evidenceReasons.some((reason) =>
      CORROBORATING_ONLY_REASON_TYPES.has(reason.type) && reason.tier !== 'corroborating-only')) {
      reasons.push('candidate-corroborating-tier-mismatch');
    }
  }
  for (const row of evidenceRows) {
    if (!candidateIds.has(row.candidateId)) reasons.push('candidate-evidence-reference-missing');
    if (row.memberMailboxIds.some((id) => !entityIds.has(id))) {
      reasons.push('candidate-evidence-mailbox-reference-missing');
    }
    if (row.accepted) reasons.push('candidate-evidence-accepted');
    if (!row.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))) {
      reasons.push('candidate-evidence-without-independent-forming-evidence');
    }
  }
  if (aliasSignals.candidateDecisionRequired) {
    reasons.push('alias-signals-require-candidate-decisions');
  }
  if (aliasSignals.influencesMergedPersonTotals) {
    reasons.push('alias-signals-influence-merged-person-totals');
  }
  if (aliasSignals.groups.some((group) => group.candidateDecisionRequired)) {
    reasons.push('alias-signal-group-requires-candidate-decision');
  }
  const memberships = new Map<string, number>();
  for (const candidate of candidateFile.candidates) {
    for (const member of candidate.memberMailboxIds) {
      memberships.set(member, (memberships.get(member) ?? 0) + 1);
    }
  }
  for (const candidate of candidateFile.candidates) {
    const conflict = candidate.memberMailboxIds.some((member) => (memberships.get(member) ?? 0) > 1);
    if (conflict && !candidate.cautionFlags.includes('mailbox-in-multiple-candidates')) {
      reasons.push('multi-candidate-mailbox-conflict-not-visible');
    }
  }
  if (await pathExists(paths.acceptedPersonMap)) {
    reasons.push('accepted-phase5b-person-map-already-exists');
  }
  const reconciliation = {
    version: 2,
    passed: reasons.length === 0,
    reasonCodes: sortedUnique(reasons),
    mailboxEntityCount: entities.length,
    candidateCount: candidateFile.candidates.length,
    candidateEvidenceRowCount: evidenceRows.length,
    uniqueMailboxIdCount: entityIds.size,
    uniqueCandidateIdCount: candidateIds.size,
    authoritativeSelfCandidateCount: candidateFile.candidates.filter((candidate) =>
      candidate.memberMailboxIds.some((id) =>
        entities.find((entity) => entity.mailboxId === id)?.authoritativeSelf === true)).length,
    acceptedCrossAddressPersonMapCreated: false,
    pendingCandidatesInfluenceMergedPersonTotals: false,
    displayNameAliasSignalsInfluenceMergedPersonTotals: false,
    decisionCandidatesUseIndependentCandidateFormingEvidence:
      candidateFile.candidates.every((candidate) => candidate.evidenceReasons.some((reason) =>
        INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))),
    nameOnlyDecisionCandidateCount: candidateFile.candidates.filter((candidate) =>
      !candidate.evidenceReasons.some((reason) =>
        INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type))).length,
    aliasSignalGroupCount: aliasSignals.groups.length,
    canonicalConversationGraphCreated: false,
    sourceSpecificTotalsRemainSeparate: true,
    nameOnlyObservationsConvertedToMailboxEntities: false,
    sourceArchivesReopened: false,
    attachmentBinaryAccessed: false,
  };
  await atomicPrivateJson(paths.reconciliation, reconciliation);
  if (!reconciliation.passed) {
    throw new Error(`person-resolution-reconciliation-failed:${reconciliation.reasonCodes.join(',')}`);
  }
  return reconciliation;
}
