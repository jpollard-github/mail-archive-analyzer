import type {
  MailboxEntity,
  PersonCandidateDisposition,
  PersonCandidateEvidenceTier,
  PersonResolutionCandidate,
  PersonResolutionCandidateFile,
} from './model.js';
import {
  atomicPrivateGzipRows,
  atomicPrivateJson,
  candidateId,
  compareText,
  defaultPersonResolutionPaths,
  pathExists,
  readJson,
  readNdjson,
  sortedUnique,
  type PersonResolutionPaths,
} from './paths.js';
import {
  buildDisplayNameAliasSignals,
  entityContexts,
  entityNames,
  historicallyPlausible,
  monthsOverlap,
  pairKey,
} from './alias-signals.js';
import { generateDisplayNameAliasSignalsReport } from '../reporting/alias-signal-report.js';

const CANDIDATE_CAP = 500;
export const CANDIDATE_FORMING_RULE_VERSION = 'phase5b.1-independent-contact-or-explicit-map-v2';
export const INDEPENDENT_CANDIDATE_REASON_TYPES = new Set([
  'explicit-private-human-map', 'contact-co-membership',
]);
export const CORROBORATING_ONLY_REASON_TYPES = new Set([
  'exact-compatible-display-name', 'name-token-overlap',
  'display-name-frequency-or-stability', 'timeline-compatible',
  'folder-or-label-context', 'signature-envelope-corroboration',
  'phone-or-fax-corroboration', 'calendar-co-occurrence',
  'noncanonical-thread-evidence', 'general-activity-evidence',
]);
const tierRank: Record<PersonCandidateEvidenceTier, number> = {
  authoritative: 3,
  'candidate-forming': 2,
  'corroborating-only': 1,
};
function strongestTier(reasons: PersonResolutionCandidate['evidenceReasons']): PersonCandidateEvidenceTier {
  return reasons.reduce<PersonCandidateEvidenceTier>(
    (strongest, row) => tierRank[row.tier] > tierRank[strongest] ? row.tier : strongest,
    'corroborating-only',
  );
}
function suggestedDisposition(
  explicit: boolean,
  reasons: PersonResolutionCandidate['evidenceReasons'],
  contradictions: string[],
  cautions: string[],
): PersonCandidateDisposition {
  if (explicit) return 'likely-same-person';
  if (cautions.includes('shared-or-role-mailbox-risk')) return 'shared-or-role-mailbox';
  if (cautions.includes('service-or-organization-risk')) return 'service-or-organization';
  if (contradictions.length > 0) return 'likely-distinct';
  const contact = reasons.some((row) => row.type === 'contact-co-membership');
  const name = reasons.some((row) => row.type === 'exact-compatible-display-name');
  return contact && name ? 'likely-same-person' : 'insufficient-evidence';
}

type CandidateAuditMetrics = {
  pairRowCount: number;
  connectedComponentCount: number;
  componentSizeDistribution: Record<string, number>;
  completeCliqueCount: number;
  mailboxMembershipMultiplicity: {
    distinctMailboxCount: number;
    maximumCandidateRowsPerMailbox: number;
    mailboxesByCandidateRowCount: Record<string, number>;
  };
  candidateCountsByEvidenceType: Record<string, number>;
  candidateCountsByDisposition: Record<string, number>;
  candidateCountsByCaution: Record<string, number>;
  candidatesWithFiveOrFewerTotalMessageAppearances: number;
  candidatesWhoseOnlyIndependentEvidenceWasNameDerived: number;
  candidatesWithoutIndependentCandidateFormingEvidence: number;
};

function candidateAuditMetrics(
  candidates: PersonResolutionCandidate[],
  entities: MailboxEntity[],
): CandidateAuditMetrics {
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const parent = new Map<string, string>();
  const find = (value: string): string => {
    const current = parent.get(value);
    if (current === undefined) {
      parent.set(value, value);
      return value;
    }
    if (current === value) return value;
    const root = find(current);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };
  const memberships = new Map<string, number>();
  const evidenceCounts = new Map<string, number>();
  const dispositionCounts = new Map<string, number>();
  const cautionCounts = new Map<string, number>();
  let lowAppearanceCount = 0;
  let nameDerivedOnlyCount = 0;
  let withoutIndependentCount = 0;
  for (const candidate of candidates) {
    union(...candidate.memberMailboxIds);
    for (const member of candidate.memberMailboxIds) {
      memberships.set(member, (memberships.get(member) ?? 0) + 1);
    }
    for (const reason of candidate.evidenceReasons) {
      evidenceCounts.set(reason.type, (evidenceCounts.get(reason.type) ?? 0) + 1);
    }
    dispositionCounts.set(
      candidate.suggestedReviewDisposition,
      (dispositionCounts.get(candidate.suggestedReviewDisposition) ?? 0) + 1,
    );
    for (const caution of candidate.cautionFlags) {
      cautionCounts.set(caution, (cautionCounts.get(caution) ?? 0) + 1);
    }
    const totalAppearances = candidate.memberMailboxIds.reduce((sum, id) => {
      const entity = byId.get(id);
      return sum + (entity?.sources.gmail.messageAppearances ?? 0)
        + (entity?.sources.outlook.messageAppearances ?? 0);
    }, 0);
    if (totalAppearances <= 5) lowAppearanceCount += 1;
    const hasIndependent = candidate.evidenceReasons.some((reason) =>
      INDEPENDENT_CANDIDATE_REASON_TYPES.has(reason.type));
    if (!hasIndependent) {
      withoutIndependentCount += 1;
      if (candidate.evidenceReasons.some((reason) =>
        reason.type === 'exact-compatible-display-name'
        || reason.type === 'name-token-overlap'
        || reason.type === 'display-name-frequency-or-stability')) {
        nameDerivedOnlyCount += 1;
      }
    }
  }
  const componentMembers = new Map<string, Set<string>>();
  for (const member of memberships.keys()) {
    const root = find(member);
    const values = componentMembers.get(root) ?? new Set<string>();
    values.add(member);
    componentMembers.set(root, values);
  }
  const edgeCounts = new Map<string, number>();
  for (const candidate of candidates) {
    const root = find(candidate.memberMailboxIds[0]);
    edgeCounts.set(root, (edgeCounts.get(root) ?? 0) + 1);
  }
  const componentSizeDistribution = new Map<string, number>();
  let completeCliqueCount = 0;
  for (const [root, members] of componentMembers) {
    const size = members.size;
    componentSizeDistribution.set(
      String(size),
      (componentSizeDistribution.get(String(size)) ?? 0) + 1,
    );
    if ((edgeCounts.get(root) ?? 0) === (size * (size - 1)) / 2) completeCliqueCount += 1;
  }
  const membershipDistribution = new Map<string, number>();
  for (const count of memberships.values()) {
    membershipDistribution.set(String(count), (membershipDistribution.get(String(count)) ?? 0) + 1);
  }
  return {
    pairRowCount: candidates.length,
    connectedComponentCount: componentMembers.size,
    componentSizeDistribution: Object.fromEntries(
      [...componentSizeDistribution.entries()].sort(([left], [right]) => Number(left) - Number(right)),
    ),
    completeCliqueCount,
    mailboxMembershipMultiplicity: {
      distinctMailboxCount: memberships.size,
      maximumCandidateRowsPerMailbox: Math.max(0, ...memberships.values()),
      mailboxesByCandidateRowCount: Object.fromEntries(
        [...membershipDistribution.entries()].sort(([left], [right]) => Number(left) - Number(right)),
      ),
    },
    candidateCountsByEvidenceType: Object.fromEntries([...evidenceCounts.entries()].sort()),
    candidateCountsByDisposition: Object.fromEntries([...dispositionCounts.entries()].sort()),
    candidateCountsByCaution: Object.fromEntries([...cautionCounts.entries()].sort()),
    candidatesWithFiveOrFewerTotalMessageAppearances: lowAppearanceCount,
    candidatesWhoseOnlyIndependentEvidenceWasNameDerived: nameDerivedOnlyCount,
    candidatesWithoutIndependentCandidateFormingEvidence: withoutIndependentCount,
  };
}

export async function buildPersonResolutionCandidates(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const entities = await readNdjson<MailboxEntity>(paths.mailboxEntities, true);
  let beforeMetrics: CandidateAuditMetrics | undefined;
  if (await pathExists(paths.candidateInflationAudit)) {
    const priorAudit = await readJson<{ before?: CandidateAuditMetrics }>(paths.candidateInflationAudit);
    beforeMetrics = priorAudit.before;
  }
  if (beforeMetrics === undefined && await pathExists(paths.candidates)) {
    const beforeFile = await readJson<{ candidates?: PersonResolutionCandidate[] }>(paths.candidates);
    beforeMetrics = candidateAuditMetrics(beforeFile.candidates ?? [], entities);
  }
  beforeMetrics ??= candidateAuditMetrics([], entities);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const pairEvidence = new Map<string, {
    members: [string, string];
    reasons: Map<PersonResolutionCandidate['evidenceReasons'][number]['type'], {
      tier: PersonCandidateEvidenceTier;
      count: number;
    }>;
    explicit: boolean;
  }>();
  const ensurePair = (left: string, right: string): {
    members: [string, string];
    reasons: Map<PersonResolutionCandidate['evidenceReasons'][number]['type'], {
      tier: PersonCandidateEvidenceTier;
      count: number;
    }>;
    explicit: boolean;
  } | undefined => {
    if (left === right) return undefined;
    const leftEntity = byId.get(left);
    const rightEntity = byId.get(right);
    if (!leftEntity || !rightEntity || leftEntity.authoritativeSelf || rightEntity.authoritativeSelf) {
      return undefined;
    }
    const members = [left, right].sort(compareText) as [string, string];
    const key = pairKey(...members);
    const current = pairEvidence.get(key) ?? { members, reasons: new Map(), explicit: false };
    pairEvidence.set(key, current);
    return current;
  };
  for (const entity of entities) {
    for (const coMember of entity.contactEvidence.coMemberMailboxIds) {
      const pair = ensurePair(entity.mailboxId, coMember);
      if (!pair) continue;
      const reason = pair.reasons.get('contact-co-membership') ?? {
        tier: 'candidate-forming' as const,
        count: 0,
      };
      reason.count += 1;
      pair.reasons.set('contact-co-membership', reason);
    }
  }
  const manualGroups = new Map<string, string[]>();
  for (const entity of entities) {
    for (const personId of entity.authoritativeManualPersonIds) {
      const values = manualGroups.get(personId) ?? [];
      values.push(entity.mailboxId);
      manualGroups.set(personId, values);
    }
  }
  for (const members of manualGroups.values()) {
    const unique = sortedUnique(members);
    for (let left = 0; left < unique.length; left += 1) {
      for (let right = left + 1; right < unique.length; right += 1) {
        const pair = ensurePair(unique[left] as string, unique[right] as string);
        if (!pair) continue;
        pair.explicit = true;
        pair.reasons.set('explicit-private-human-map', { tier: 'authoritative', count: 1 });
      }
    }
  }
  if (pairEvidence.size > CANDIDATE_CAP) {
    throw new Error('phase5b-person-candidate-cap-exceeded');
  }
  const candidates: PersonResolutionCandidate[] = [];
  const evidenceRows: unknown[] = [];
  for (const pair of pairEvidence.values()) {
    const left = byId.get(pair.members[0]);
    const right = byId.get(pair.members[1]);
    if (!left || !right) throw new Error('phase5b-candidate-mailbox-reference-missing');
    const leftNames = entityNames(left);
    const rightNames = entityNames(right);
    const sharedNames = [...leftNames].filter((value) => rightNames.has(value));
    if (sharedNames.length > 0) {
      pair.reasons.set('exact-compatible-display-name', {
        tier: 'corroborating-only',
        count: sharedNames.length,
      });
    }
    const overlap = monthsOverlap(left, right);
    const plausible = historicallyPlausible(left, right);
    if (plausible) {
      pair.reasons.set('timeline-compatible', {
        tier: 'corroborating-only',
        count: 1,
      });
    }
    const leftContexts = entityContexts(left);
    const sharedContexts = [...entityContexts(right)].filter((value) => leftContexts.has(value));
    if (sharedContexts.length > 0) {
      pair.reasons.set('folder-or-label-context', {
        tier: 'corroborating-only',
        count: sharedContexts.length,
      });
    }
    const reasons = [...pair.reasons.entries()]
      .map(([type, row]) => ({ type, ...row }))
      .sort((a, b) => compareText(a.type, b.type));
    const contradictions: string[] = [];
    if (leftNames.size > 0 && rightNames.size > 0 && sharedNames.length === 0) {
      contradictions.push('contradictory-display-name-history');
    }
    if (!plausible) contradictions.push('timeline-gap-requires-review');
    const cautions: string[] = [];
    if (left.riskSignals.serviceOrOrganization || right.riskSignals.serviceOrOrganization) {
      cautions.push('service-or-organization-risk');
    }
    if (left.riskSignals.sharedOrRoleMailbox || right.riskSignals.sharedOrRoleMailbox) {
      cautions.push('shared-or-role-mailbox-risk');
    }
    if (
      left.signatureEvidence.boundedSampleRiskFlags.length > 0
      || right.signatureEvidence.boundedSampleRiskFlags.length > 0
    ) cautions.push('signature-risk-evidence');
    if ([left, right].some((entity) =>
      entity.signatureEvidence.boundedSampleRiskFlags.includes('sender-mismatch'))) {
      cautions.push('sender-mismatch-risk');
    }
    if ([left, right].some((entity) =>
      entity.signatureEvidence.boundedSampleRiskFlags.includes('footer-adjacent'))) {
      cautions.push('signature-footer-risk');
    }
    if (left.contactEvidence.coMemberMailboxIds.length > 1
      || right.contactEvidence.coMemberMailboxIds.length > 1) {
      cautions.push('contact-household-or-group-ambiguity');
    }
    if (
      left.contactEvidence.recordCount === 0
      || right.contactEvidence.recordCount === 0
      || left.sources.gmail.parseUncertaintyRows > 0
      || left.sources.outlook.parseUncertaintyRows > 0
      || right.sources.gmail.parseUncertaintyRows > 0
      || right.sources.outlook.parseUncertaintyRows > 0
    ) cautions.push('source-uncertainty');
    if (overlap) cautions.push('overlapping-active-timelines');
    const candidate: PersonResolutionCandidate = {
      candidateId: candidateId(pair.members),
      memberMailboxIds: pair.members,
      evidenceReasons: reasons,
      evidenceStrengthTier: strongestTier(reasons),
      contradictions: sortedUnique(contradictions),
      cautionFlags: sortedUnique(cautions),
      sourceSpecificCounts: {
        gmail: {
          memberMessageAppearances: [
            left.sources.gmail.messageAppearances,
            right.sources.gmail.messageAppearances,
          ],
        },
        outlook: {
          memberMessageAppearances: [
            left.sources.outlook.messageAppearances,
            right.sources.outlook.messageAppearances,
          ],
        },
      },
      timelineCompatibility: {
        overlapObserved: overlap,
        nonOverlappingHistoricallyPlausible: plausible,
      },
      existingExplicitMappingAlreadyResolves: pair.explicit,
      suggestedReviewDisposition: suggestedDisposition(
        pair.explicit,
        reasons,
        contradictions,
        cautions,
      ),
      accepted: false,
    };
    candidates.push(candidate);
    evidenceRows.push({
      candidateId: candidate.candidateId,
      memberMailboxIds: candidate.memberMailboxIds,
      evidenceReasons: candidate.evidenceReasons,
      contradictions: candidate.contradictions,
      cautionFlags: candidate.cautionFlags,
      memberEvidence: [left, right].map((entity) => ({
        mailboxId: entity.mailboxId,
        sourcePresence: entity.sourcePresence,
        sources: {
          gmail: {
            messageAppearances: entity.sources.gmail.messageAppearances,
            directionCounts: entity.sources.gmail.directionCounts,
            firstObservedDate: entity.sources.gmail.firstObservedDate,
            lastObservedDate: entity.sources.gmail.lastObservedDate,
          },
          outlook: {
            messageAppearances: entity.sources.outlook.messageAppearances,
            directionCounts: entity.sources.outlook.directionCounts,
            firstObservedDate: entity.sources.outlook.firstObservedDate,
            lastObservedDate: entity.sources.outlook.lastObservedDate,
          },
        },
        contactRecordCount: entity.contactEvidence.recordCount,
        calendarOrganizerCount: entity.calendarEvidence.organizerCount,
        calendarAttendeeCount: entity.calendarEvidence.attendeeCount,
        signatureEnvelopeMatchCount: entity.signatureEvidence.senderEnvelopeMatchCount,
        riskSignals: entity.riskSignals,
      })),
      accepted: false,
    });
  }
  const membershipCounts = new Map<string, number>();
  for (const candidate of candidates) {
    for (const member of candidate.memberMailboxIds) {
      membershipCounts.set(member, (membershipCounts.get(member) ?? 0) + 1);
    }
  }
  for (const candidate of candidates) {
    if (candidate.memberMailboxIds.some((member) => (membershipCounts.get(member) ?? 0) > 1)) {
      candidate.cautionFlags = sortedUnique([
        ...candidate.cautionFlags,
        'mailbox-in-multiple-candidates',
      ]);
    }
  }
  for (const row of evidenceRows as Array<{ memberMailboxIds: [string, string]; cautionFlags: string[] }>) {
    if (row.memberMailboxIds.some((member) => (membershipCounts.get(member) ?? 0) > 1)) {
      row.cautionFlags = sortedUnique([...row.cautionFlags, 'mailbox-in-multiple-candidates']);
    }
  }
  candidates.sort((left, right) => compareText(left.candidateId, right.candidateId));
  (evidenceRows as Array<{ candidateId: string }>).sort((left, right) =>
    compareText(left.candidateId, right.candidateId));
  const candidateFile: PersonResolutionCandidateFile = {
    version: 2,
    bounded: true,
    containsAllMailboxIdentities: false,
    containsFullPrivateLookup: false,
    containsAllMessages: false,
    containsFullBodies: false,
    containsAttachmentBytes: false,
    containsFullContacts: false,
    containsFullCalendar: false,
    selectionRules: [
      'Pairwise candidates only; no transitive closure.',
      'Only an existing explicit private human map or exact same-record Contact co-membership may form a candidate.',
      'Exact display name, name tokens, name frequency or stability, timeline, folder, and label evidence are corroborating-only.',
      'Signature, phone, fax, Calendar, thread, and general activity evidence are corroborating-only.',
      'No corroborating-only evidence type, alone or in combination, enters the human decision queue.',
    ],
    rowCountsBySection: { candidates: candidates.length, candidateEvidence: evidenceRows.length },
    truncatedSections: [],
    candidateCount: candidates.length,
    candidateCap: CANDIDATE_CAP,
    candidateFormingRuleVersion: CANDIDATE_FORMING_RULE_VERSION,
    candidates,
  };
  await atomicPrivateJson(paths.candidates, candidateFile);
  await atomicPrivateGzipRows(paths.candidateEvidence, evidenceRows);
  const aliasSignals = await buildDisplayNameAliasSignals({ paths });
  await generateDisplayNameAliasSignalsReport({ paths });
  const afterMetrics = candidateAuditMetrics(candidates, entities);
  const auditReasons: string[] = [];
  if (afterMetrics.candidatesWithoutIndependentCandidateFormingEvidence > 0) {
    auditReasons.push('after-candidate-without-independent-forming-evidence');
  }
  if (candidates.some((candidate) => candidate.evidenceReasons.some((reason) =>
    CORROBORATING_ONLY_REASON_TYPES.has(reason.type) && reason.tier !== 'corroborating-only'))) {
    auditReasons.push('corroborating-evidence-tier-mismatch');
  }
  if (candidates.some((candidate) => candidate.memberMailboxIds.some((id) =>
    byId.get(id)?.authoritativeSelf === true))) {
    auditReasons.push('self-mailbox-in-after-candidate');
  }
  const audit = {
    version: 1,
    candidateFormingRuleVersion: CANDIDATE_FORMING_RULE_VERSION,
    before: beforeMetrics,
    after: afterMetrics,
    prohibitedCorroboratingOnlyEvidenceTypes: [...CORROBORATING_ONLY_REASON_TYPES].sort(),
    afterStateCorroboratingOnlyCandidateCount:
      afterMetrics.candidatesWithoutIndependentCandidateFormingEvidence,
    explicitlyConfirmsNoAfterCandidateFormedOnlyByNameTimelineContextFrequencySignaturePhoneFaxCalendarOrThread:
      afterMetrics.candidatesWithoutIndependentCandidateFormingEvidence === 0,
    displayNameAliasSignalGroupCount: Number(aliasSignals.signalGroupCount),
    passed: auditReasons.length === 0,
    reasonCodes: sortedUnique(auditReasons),
  };
  await atomicPrivateJson(paths.candidateInflationAudit, audit);
  if (!audit.passed) {
    throw new Error(`phase5b-candidate-inflation-audit-failed:${audit.reasonCodes.join(',')}`);
  }
  const byDisposition = Object.fromEntries([
    'likely-same-person',
    'likely-distinct',
    'service-or-organization',
    'shared-or-role-mailbox',
    'insufficient-evidence',
  ].map((value) => [
    value,
    candidates.filter((candidate) => candidate.suggestedReviewDisposition === value).length,
  ]));
  const byTier = Object.fromEntries([
    'authoritative',
    'candidate-forming',
    'corroborating-only',
  ].map((value) => [
    value,
    candidates.filter((candidate) => candidate.evidenceStrengthTier === value).length,
  ]));
  return {
    candidateCount: candidates.length,
    byDisposition,
    byTier,
    contradictionCount: candidates.filter((candidate) => candidate.contradictions.length > 0).length,
    cautionCount: candidates.filter((candidate) => candidate.cautionFlags.length > 0).length,
    aliasSignalGroupCount: Number(aliasSignals.signalGroupCount),
    inflationAuditPassed: true,
  };
}
