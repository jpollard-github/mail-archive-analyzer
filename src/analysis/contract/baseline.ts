import { join } from 'node:path';
import { validatePersonResolutionDecisionBindings } from '../../identity/decisions.js';
import type { AnalysisBaselineCounts } from './model.js';
import type { AlignmentPolicy } from './model.js';
import {
  analysisSha256File,
  currentNonprivateCounts,
  defaultMailboxAnalysisPaths,
  readAnalysisJson,
  sameJson,
  sortedUnique,
  type MailboxAnalysisPaths,
} from './input-inventory.js';

export const HISTORICAL_READINESS_WIRE_FIELDS: Record<string, unknown> = {
  mailboxFirstPhase5CReady: true,
  personResolvedPhase5CReady: false,
  correctedCandidateCount: 0,
  pendingCandidateCount: 0,
  acceptedNewMergeCount: 0,
  phase5CStartedAutomatically: false,
  phase5ACloseoutRemainsComplete: true,
  mailboxIndexReconciles: true,
  candidateQualityAuditPasses: true,
  decisionCandidatesUseIndependentCandidateFormingEvidence: true,
  pendingCandidatesExcludedFromMergedTotals: true,
  aliasSignalGroupsExcludedFromMergedTotals: true,
  acceptedNewCrossAddressMapCreated: false,
  exactMailboxEqualityOnlyDefaultCrossSourceAlignment: true,
  authoritativeSelfIdentitiesRemainCurrent: true,
  existingExplicitPrivateMappingsRemainAuthoritative: true,
  sourceBoundariesRemainPreserved: true,
  sourceArchiveRead: false,
  attachmentBinaryRead: false,
  reasonCodes: [],
};

export type MailboxReadinessSnapshot = {
  mailboxAnalysis: 'ready';
  personResolvedAnalysis: 'not-ready';
  alignmentPolicy: AlignmentPolicy;
  candidateCount: number;
  pendingDecisionCount: number;
  acceptedMergeCount: number;
  sourceAccess: 'derived-only';
};

export function adaptHistoricalReadinessArtifact(
  wire: Record<string, unknown>,
): MailboxReadinessSnapshot {
  if (
    wire.mailboxFirstPhase5CReady !== true
    || wire.personResolvedPhase5CReady !== false
    || wire.exactMailboxEqualityOnlyDefaultCrossSourceAlignment !== true
    || wire.pendingCandidatesExcludedFromMergedTotals !== true
    || wire.aliasSignalGroupsExcludedFromMergedTotals !== true
    || wire.sourceBoundariesRemainPreserved !== true
    || wire.sourceArchiveRead !== false
    || wire.attachmentBinaryRead !== false
  ) throw new Error('historical-readiness-wire-contract-invalid');
  return {
    mailboxAnalysis: 'ready',
    personResolvedAnalysis: 'not-ready',
    alignmentPolicy: {
      allowedMethods: ['exact-mailbox', 'explicit-person-map'],
      candidateMerges: 'forbidden',
      aliasSignalMerges: 'forbidden',
      sourceAggregation: 'separate',
    },
    candidateCount: Number(wire.correctedCandidateCount),
    pendingDecisionCount: Number(wire.pendingCandidateCount),
    acceptedMergeCount: Number(wire.acceptedNewMergeCount),
    sourceAccess: 'derived-only',
  };
}
const OBSOLETE_GATE_FIELDS = [
  'phase5CReady',
  'mailboxFirstReady',
  'personResolvedReady',
  'sourceArchivesReopened',
  'attachmentBinaryAccessed',
];
export const MAILBOX_ANALYSIS_BASELINE_HASHES: Record<string, string> = {
  'deep-context/person-resolution/phase5b-mailbox-first.completed.json':
    'f012402587ce383536df0097a838b04f0345820b4602ea71989a4f1c5083a295',
  'deep-context/person-resolution/mailbox-entity-summary.json':
    'fea4eca434523896b127742e61bf30e00e177c49923c172c66121baf0f016858',
  'deep-context/person-resolution/person-resolution-candidates.json':
    'ae25fe67b10594d3bae5cf88564dac46641962d92d5bbfa5654cc4cf030541d7',
  'deep-context/person-resolution/candidate-inflation-audit.json':
    '5898555e80f5caa6c5895434a186633c09961d70181d3def58238bb30f0eaa09',
  'deep-context/person-resolution/display-name-alias-signals.json':
    '789a050e8a89cc41cbe02d1871daad775ce53da3e57f73653334d344b598a15d',
  'deep-context/person-resolution/person-resolution-reconciliation.json':
    'ca4226f8e82cf863c2c92a024055455cbbd3b786d8f90d12b8ebb0e4faed0abc',
  'deep-context/person-resolution/person-resolution-decision-template-metadata.json':
    '31f85529377590632a4627f78b756169099c3240cdf60324fd005fcf987402d5',
  'deep-context/person-resolution/display-name-alias-signals-report.html':
    'b00bbf1448c4f83ecb79b12a289a0f4e5d65af2c8a29e09da05ccab625b05a9b',
  'deep-context/phase5b-self-identity-delta.json':
    '60de3529cb1cab1f2ee193603babfeff85914e9bd0c15686164275643549ab34',
  'deep-context/correspondent-atlas-preview.json':
    '4ebd082dd51b1e4f46a2eec366e3b5989e11ff368f6b3c3f30431f01a85895a9',
};
export const MAILBOX_ANALYSIS_BASELINE_COUNTS: AnalysisBaselineCounts = {
  mailboxEntities: 2476,
  gmailOnlyMailboxEntities: 1022,
  outlookOnlyMailboxEntities: 1258,
  sharedMailboxEntities: 196,
  authoritativeSelfEntities: 9,
  authoritativeManualMapMailboxEntities: 0,
  outlookDirectedRows: 8046,
  gmailDirectedRows: 12427,
  candidateRows: 0,
  candidateEvidenceRows: 0,
  aliasSignalGroups: 91,
};


export type ContractEntryResult = {
  version: 1;
  authorization: 'YES';
  passed: boolean;
  reasonCodes: string[];
  exactFieldNamesRequired: string[];
  exactFieldNamesPresent: string[];
  obsoleteFieldNamesPresent: string[];
  gateFieldValueMatches: Record<string, boolean>;
  hashBindings: Array<{
    path: string;
    expectedSha256: string;
    actualSha256: string | null;
    matches: boolean;
  }>;
  currentNonprivateCounts: AnalysisBaselineCounts;
  expectedNonprivateCounts: AnalysisBaselineCounts;
  countBindingMatches: boolean;
  phase5BRunStateSha256: string;
  phase5BDecisionMetadataSha256: string;
  phase5BDecisionTemplateSha256: string;
  phase5BDecisionBindingPreserved: boolean;
  sourceArchiveRead: false;
  attachmentBinaryRead: false;
  privateValuesPrinted: false;
  humanQuestionAnalysisStarted: false;
};

export async function validateContractEntry(options: {
  paths?: MailboxAnalysisPaths;
  expectedHashes?: Record<string, string>;
  expectedCounts?: AnalysisBaselineCounts;
  decisionBindingResult?: { passed: boolean; reasonCodes: string[]; pendingCount: number };
} = {}): Promise<ContractEntryResult> {
  const paths = options.paths ?? defaultMailboxAnalysisPaths();
  const expectedHashes = options.expectedHashes ?? MAILBOX_ANALYSIS_BASELINE_HASHES;
  const expectedCounts = options.expectedCounts ?? MAILBOX_ANALYSIS_BASELINE_COUNTS;
  const reasons: string[] = [];
  const gate = await readAnalysisJson<Record<string, unknown>>(paths.phase5BMailboxCompletion);
  try {
    adaptHistoricalReadinessArtifact(gate);
  } catch {
    reasons.push('historical-readiness-adapter-rejected');
  }
  const exactFields = Object.keys(HISTORICAL_READINESS_WIRE_FIELDS);
  const present = exactFields.filter((field) => Object.hasOwn(gate, field));
  const obsoletePresent = OBSOLETE_GATE_FIELDS.filter((field) => Object.hasOwn(gate, field));
  const fieldMatches = Object.fromEntries(exactFields.map((field) => [
    field,
    Object.hasOwn(gate, field) && sameJson(gate[field], HISTORICAL_READINESS_WIRE_FIELDS[field]),
  ]));
  for (const field of exactFields) {
    if (!Object.hasOwn(gate, field)) reasons.push(`contract-entry-gate-field-missing:${field}`);
    else if (!fieldMatches[field]) reasons.push(`contract-entry-gate-value-mismatch:${field}`);
  }
  for (const field of obsoletePresent) reasons.push(`contract-entry-obsolete-gate-field:${field}`);
  const hashBindings: ContractEntryResult['hashBindings'] = [];
  for (const [relativePath, expectedSha256] of Object.entries(expectedHashes)) {
    const path = join(paths.workingRoot, relativePath);
    let actualSha256: string | null = null;
    try {
      actualSha256 = await analysisSha256File(path);
    } catch {
      reasons.push(`contract-entry-required-artifact-missing:${relativePath}`);
    }
    const matches = actualSha256 === expectedSha256;
    if (actualSha256 !== null && !matches) {
      reasons.push(`contract-entry-hash-mismatch:${relativePath}`);
    }
    hashBindings.push({ path: `working/${relativePath}`, expectedSha256, actualSha256, matches });
  }
  const counts = await currentNonprivateCounts(paths);
  const countBindingMatches = sameJson(counts, expectedCounts);
  if (!countBindingMatches) reasons.push('contract-entry-nonprivate-count-mismatch');
  const decisionBinding = options.decisionBindingResult
    ?? await validatePersonResolutionDecisionBindings({
      paths: {
        decisions: paths.phase5BDecisionTemplate,
        candidates: paths.phase5BCandidates,
      },
    });
  if (!decisionBinding.passed) {
    reasons.push(...decisionBinding.reasonCodes.map((code) => `contract-entry-${code}`));
  }
  const result: ContractEntryResult = {
    version: 1,
    authorization: 'YES',
    passed: reasons.length === 0,
    reasonCodes: sortedUnique(reasons),
    exactFieldNamesRequired: exactFields,
    exactFieldNamesPresent: present,
    obsoleteFieldNamesPresent: obsoletePresent,
    gateFieldValueMatches: fieldMatches,
    hashBindings,
    currentNonprivateCounts: counts,
    expectedNonprivateCounts: expectedCounts,
    countBindingMatches,
    phase5BRunStateSha256: await analysisSha256File(paths.phase5BRunState),
    phase5BDecisionMetadataSha256: await analysisSha256File(paths.phase5BDecisionMetadata),
    phase5BDecisionTemplateSha256: await analysisSha256File(paths.phase5BDecisionTemplate),
    phase5BDecisionBindingPreserved: decisionBinding.passed,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    privateValuesPrinted: false,
    humanQuestionAnalysisStarted: false,
  };
  return result;
}
