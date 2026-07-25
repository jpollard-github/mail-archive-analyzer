import type { MailboxEntity, PersonResolutionCandidateFile } from '../identity/model.js';
import {
  atomicPrivateJson,
  atomicPrivateText,
  defaultPersonResolutionPaths,
  normalizeAddress,
  pathExists,
  readJson,
  readNdjson,
  sha256File,
  sortedUnique,
  type PersonResolutionPaths,
} from '../identity/paths.js';
import { validatePersonResolutionEntry } from '../identity/self-identities.js';
import { validatePersonResolutionDecisionBindings } from '../identity/decisions.js';
import { INDEPENDENT_CANDIDATE_REASON_TYPES } from '../identity/person-candidates.js';
import { escapeHtml, htmlShell, privateRevealScript } from '../reporting/person-resolution-shared.js';

type LegacyPersonMap = {
  version: number;
  people: Array<{ personId: string; addressKeys: string[] }>;
};
export async function completeMailboxAnalysisReadiness(
  options: { paths?: Partial<PersonResolutionPaths>; now?: Date } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const [
    entryGate,
    entities,
    mailboxSummary,
    candidateFile,
    inflationAudit,
    aliasSignals,
    reconciliation,
  ] = await Promise.all([
    validatePersonResolutionEntry(paths),
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<Record<string, unknown>>(paths.mailboxSummary),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<{ passed: boolean }>(paths.candidateInflationAudit),
    readJson<{
      signalGroupCount: number;
      candidateDecisionRequired: boolean;
      influencesMergedPersonTotals: boolean;
    }>(paths.displayNameAliasSignals),
    readJson<Record<string, unknown>>(paths.reconciliation),
  ]);
  const reasons: string[] = [];
  if (!entryGate.passed) reasons.push(...entryGate.reasonCodes);
  const decisionBinding = await pathExists(paths.decisions)
    ? await validatePersonResolutionDecisionBindings({ paths })
    : undefined;
  if (decisionBinding !== undefined && !decisionBinding.passed) {
    reasons.push(...decisionBinding.reasonCodes);
  }
  if ((mailboxSummary.reconciliation as Record<string, unknown> | undefined)?.passed !== true) {
    reasons.push('mailbox-index-reconciliation-not-passed');
  }
  if (!inflationAudit.passed) reasons.push('candidate-quality-audit-not-passed');
  const candidatesIndependent = candidateFile.candidates.every((candidate) =>
    candidate.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type)));
  if (!candidatesIndependent) reasons.push('decision-candidate-lacks-independent-evidence');
  if (reconciliation.pendingCandidatesInfluenceMergedPersonTotals !== false) {
    reasons.push('pending-candidates-influence-merged-totals');
  }
  if (
    aliasSignals.candidateDecisionRequired
    || aliasSignals.influencesMergedPersonTotals
    || reconciliation.displayNameAliasSignalsInfluenceMergedPersonTotals !== false
  ) reasons.push('alias-signals-influence-decision-or-merged-totals');
  if (
    reconciliation.acceptedCrossAddressPersonMapCreated !== false
    || await pathExists(paths.acceptedPersonMap)
  ) reasons.push('accepted-new-cross-address-map-present');
  if (
    mailboxSummary.exactAddressEqualityRule
      !== 'One exact normalized address creates one mailbox entity across sources.'
    || mailboxSummary.naturalPersonClaimedByMailboxEquality !== false
  ) reasons.push('exact-mailbox-equality-boundary-mismatch');
  const selfDigest = (mailboxSummary.sourceDigests as Record<string, string> | undefined)
    ?.selfConfiguration;
  if (!selfDigest || selfDigest !== await sha256File(paths.identities)) {
    reasons.push('authoritative-self-identities-not-current');
  }
  let explicitMappingsCurrent = true;
  if (await pathExists(paths.legacyPersonMap)) {
    const map = await readJson<LegacyPersonMap>(paths.legacyPersonMap);
    const byAddress = new Map(entities.map((entity) => [entity.normalizedAddress, entity]));
    for (const person of map.people) {
      for (const rawAddress of person.addressKeys) {
        const address = normalizeAddress(rawAddress);
        if (!address) continue;
        const entity = byAddress.get(address);
        if (!entity?.authoritativeManualPersonIds.includes(person.personId)) {
          explicitMappingsCurrent = false;
        }
      }
    }
  }
  if (!explicitMappingsCurrent) reasons.push('explicit-private-mappings-not-current');
  if (reconciliation.sourceSpecificTotalsRemainSeparate !== true) {
    reasons.push('source-boundaries-not-preserved');
  }
  if (reconciliation.canonicalConversationGraphCreated !== false) {
    reasons.push('canonical-conversation-graph-present');
  }
  if (
    reconciliation.sourceArchivesReopened !== false
    || reconciliation.attachmentBinaryAccessed !== false
  ) reasons.push('source-archive-or-attachment-access-recorded');
  const passed = reasons.length === 0;
  const completion = {
    version: 1,
    completedAt: (options.now ?? new Date()).toISOString(),
    mailboxFirstPhase5CReady: passed,
    personResolvedPhase5CReady: false,
    correctedCandidateCount: candidateFile.candidateCount,
    pendingCandidateCount: decisionBinding?.pendingCount ?? candidateFile.candidateCount,
    acceptedNewMergeCount: 0,
    aliasSignalGroupCount: aliasSignals.signalGroupCount,
    unresolvedFragmentationWarning:
      'Distinct mailbox entities may still represent one natural person; display-name signals and pending candidates remain excluded from person totals.',
    phase5CStartedAutomatically: false,
    phase5ACloseoutRemainsComplete: entryGate.passed,
    mailboxIndexReconciles:
      (mailboxSummary.reconciliation as Record<string, unknown> | undefined)?.passed === true,
    candidateQualityAuditPasses: inflationAudit.passed,
    decisionCandidatesUseIndependentCandidateFormingEvidence: candidatesIndependent,
    pendingCandidatesExcludedFromMergedTotals:
      reconciliation.pendingCandidatesInfluenceMergedPersonTotals === false,
    aliasSignalGroupsExcludedFromMergedTotals:
      !aliasSignals.influencesMergedPersonTotals,
    acceptedNewCrossAddressMapCreated: false,
    exactMailboxEqualityOnlyDefaultCrossSourceAlignment: true,
    authoritativeSelfIdentitiesRemainCurrent: selfDigest === await sha256File(paths.identities),
    existingExplicitPrivateMappingsRemainAuthoritative: explicitMappingsCurrent,
    sourceBoundariesRemainPreserved: reconciliation.sourceSpecificTotalsRemainSeparate === true,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    reasonCodes: sortedUnique(reasons),
  };
  await atomicPrivateJson(paths.mailboxFirstCompleted, completion);
  const body = `
<h2>Mailbox-first readiness</h2>
<p><strong>mailboxFirstPhase5CReady:</strong> ${String(passed)}</p>
<p><strong>personResolvedPhase5CReady:</strong> false</p>
<p>Corrected candidates: ${String(candidateFile.candidateCount)}. Pending: ${String(decisionBinding?.pendingCount ?? candidateFile.candidateCount)}. Accepted new merges: 0. Alias signal groups: ${String(aliasSignals.signalGroupCount)}.</p>
<h2>Permitted boundary</h2>
<p>A later Phase 5C may answer mailbox-level questions using exact mailbox equality, source-separated counts, existing authoritative self identities, and existing explicit private mappings. It must retain unresolved-fragmentation warnings.</p>
<h2>Still prohibited</h2>
<p>This gate does not accept pending candidates, claim that every mailbox is a unique natural person, create person-resolved totals, or start Phase 5C automatically.</p>
<p>${escapeHtml(completion.unresolvedFragmentationWarning)}</p>`;
  await atomicPrivateText(
    paths.mailboxFirstCompletedReport,
    htmlShell('Phase 5B.1 mailbox-first analysis completion', body, privateRevealScript([])),
  );
  if (!passed) {
    throw new Error(`phase5b-mailbox-first-gate-failed:${sortedUnique(reasons).join(',')}`);
  }
  return completion;
}

