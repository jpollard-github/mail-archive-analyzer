import {
  validatePersonResolutionDecisionBindings,
} from '../../identity/decisions.js';
import type { ContractEntryResult } from './baseline.js';
import {
  analysisSha256File,
  buildAnalysisInputDefinitions,
  defaultMailboxAnalysisPaths,
  inventoryAnalysisInputs,
  readAnalysisJson,
  sortedUnique,
  writePrivateAnalysisJson,
  writePrivateAnalysisText,
  type MailboxAnalysisPaths,
} from './input-inventory.js';
import { mailboxMetricSpecification } from './mailbox-metrics.js';
import { assessQuestionReadiness, isInventoryEntryAvailable } from './question-readiness.js';
import { generateContractReport } from './report.js';

export async function buildMailboxAnalysisContract(options: {
  paths?: MailboxAnalysisPaths;
  now?: Date;
} = {}): Promise<Record<string, unknown>> {
  const paths = options.paths ?? defaultMailboxAnalysisPaths();
  const entry = await readAnalysisJson<ContractEntryResult>(paths.entryGate);
  if (!entry.passed) throw new Error('phase5c-input-contract-entry-gate-not-passed');
  const definitions = await buildAnalysisInputDefinitions(paths);
  const inventory = await inventoryAnalysisInputs(definitions, paths.repositoryRoot);
  const requiredUnsuitable = inventory.filter((row) =>
    definitions.find((definitionRow) => definitionRow.contractId === row.contractId)?.required === true
    && !isInventoryEntryAvailable(row));
  const questions = assessQuestionReadiness(inventory, entry.currentNonprivateCounts);
  const metricSpec = mailboxMetricSpecification(
    entry.currentNonprivateCounts.authoritativeManualMapMailboxEntities,
  );
  const phase5BRunStateAtCompletion = await analysisSha256File(paths.phase5BRunState);
  const phase5BDecisionMetadataAtCompletion = await analysisSha256File(
    paths.phase5BDecisionMetadata,
  );
  const decisionBinding = await validatePersonResolutionDecisionBindings({
    paths: {
      decisions: paths.phase5BDecisionTemplate,
      candidates: paths.phase5BCandidates,
    },
  });
  const phase5BRunStateUnchanged =
    phase5BRunStateAtCompletion === entry.phase5BRunStateSha256;
  const phase5BDecisionMetadataUnchanged =
    phase5BDecisionMetadataAtCompletion === entry.phase5BDecisionMetadataSha256;
  const contract = {
    version: 1,
    generatedAt: (options.now ?? new Date()).toISOString(),
    purpose: 'input-contract-and-metric-specification-only',
    inputInventory: inventory,
    inputArtifactCount: inventory.length,
    aggregateRowsBySource: Object.fromEntries([
      'outlook',
      'gmail',
      'cross-source-exact-mailbox',
      'phase5a',
      'phase5b',
      'private-configuration',
      'documentation',
    ].map((source) => [
      source,
      inventory.filter((row) => row.sourceScope === source)
        .reduce((sum, row) => sum + (row.rowCount ?? 0), 0),
    ])),
    identityUnitContract: metricSpec.identityUnits,
    questionFeasibility: questions,
    sourceBoundariesRemainSeparate: true,
    phase5BRunStatePathUsedAsPhase5CState: false,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    privateValuesPersisted: false,
    privateValuesPrinted: false,
    humanQuestionAnalysisStarted: false,
  };
  await writePrivateAnalysisJson(paths.inputContract, contract);
  await writePrivateAnalysisJson(paths.metricSpec, metricSpec);
  await writePrivateAnalysisText(paths.report, generateContractReport({
    entry,
    inventory,
    questions,
    phase5BRunStateUnchanged,
    phase5BDecisionBindingPreserved: decisionBinding.passed
      && phase5BDecisionMetadataUnchanged,
  }));
  const phase5COutputHashes = {
    entryGate: await analysisSha256File(paths.entryGate),
    inputContract: await analysisSha256File(paths.inputContract),
    metricSpecification: await analysisSha256File(paths.metricSpec),
    inputContractReport: await analysisSha256File(paths.report),
  };
  const ready = questions.filter((row) => row.status === 'ready').map((row) => row.questionId);
  const partial = questions.filter((row) => row.status === 'partial').map((row) => row.questionId);
  const blocked = questions.filter((row) => row.status === 'blocked').map((row) => row.questionId);
  const completionReasons = [
    ...(requiredUnsuitable.length > 0 ? ['required-contract-input-unsuitable'] : []),
    ...(!phase5BRunStateUnchanged ? ['phase5b-run-state-changed'] : []),
    ...(!phase5BDecisionMetadataUnchanged ? ['phase5b-decision-metadata-changed'] : []),
    ...(!decisionBinding.passed ? ['phase5b-decision-binding-not-preserved'] : []),
  ];
  const completion = {
    version: 1,
    completedAt: (options.now ?? new Date()).toISOString(),
    inputContractReady: completionReasons.length === 0,
    allTenQuestionsReady: ready.length === 10,
    readyQuestionIds: ready,
    partialQuestionIds: partial,
    blockedQuestionIds: blocked,
    phase5BRunStateUnchanged,
    phase5BDecisionBindingPreserved: decisionBinding.passed
      && phase5BDecisionMetadataUnchanged,
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
    privateValuesPrinted: false,
    humanQuestionAnalysisStarted: false,
    currentNonprivateCounts: entry.currentNonprivateCounts,
    exactContractInputHashes: Object.fromEntries(inventory
      .filter((row) => row.sha256 !== null)
      .map((row) => [row.contractId, row.sha256])),
    exactPhase5C0OutputHashes: phase5COutputHashes,
    outputHashBindingBoundary:
      'The completion artifact hash is recorded by the separate Phase 5C run-state after this file is written; the run-state itself is the binding carrier and cannot self-hash.',
    phase5COutputHashesRecordedInSeparateRunState: true,
    reasonCodes: sortedUnique(completionReasons),
  };
  await writePrivateAnalysisJson(paths.completed, completion);
  if (completionReasons.length > 0) {
    throw new Error(`phase5c-input-contract-completion-failed:${completionReasons.join(',')}`);
  }
  return completion;
}

export * from './baseline.js';
export * from './diagnostic-privacy.js';
export * from './input-inventory.js';
export * from './mailbox-metrics.js';
export * from './model.js';
export * from './question-readiness.js';
export * from './report.js';
export * from './run-state.js';


export async function analysisStageInputs(
  paths: MailboxAnalysisPaths,
): Promise<Array<{ id: string; path: string; required: boolean }>> {
  const definitions = await buildAnalysisInputDefinitions(paths);
  return definitions.map((row) => ({
    id: row.contractId,
    path: row.path,
    required: row.required,
  }));
}
