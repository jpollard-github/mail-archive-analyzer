import { resolve } from 'node:path';
import {
  buildMailboxAnalysisContract,
  defaultMailboxAnalysisPaths,
  MAILBOX_ANALYSIS_BASELINE_HASHES,
  analysisStageInputs,
  runAnalysisStage,
  validateContractEntry,
  writePrivateAnalysisJson,
} from '../analysis/contract/index.js';

const command = process.argv[2];
const extraArguments = process.argv.slice(3);
if (extraArguments.length > 0) {
  throw new Error('The mailbox-analysis contract accepts no flags; --force is unsupported.');
}

const paths = defaultMailboxAnalysisPaths();
const implementationPaths = [
  resolve('src/analysis/contract/model.ts'),
  resolve('src/analysis/contract/baseline.ts'),
  resolve('src/analysis/contract/input-inventory.ts'),
  resolve('src/analysis/contract/question-readiness.ts'),
  resolve('src/analysis/contract/mailbox-metrics.ts'),
  resolve('src/analysis/contract/run-state.ts'),
  resolve('src/analysis/contract/report.ts'),
  resolve('src/analysis/contract/index.ts'),
  resolve('src/cli/mailbox-analysis-contract.ts'),
];
const safeResult = (
  result: Awaited<ReturnType<typeof runAnalysisStage>>,
): Record<string, unknown> => ({
  stageId: result.stage.stageId,
  status: result.reused ? 'reused' : result.stage.status,
  aggregateRecordCounts: result.stage.aggregateRecordCounts,
  reasonCodes: result.stage.reasonCodes,
});

if (command === 'entry-gate') {
  const phase5BHashInputs = Object.keys(MAILBOX_ANALYSIS_BASELINE_HASHES).map(
    (relativePath) => ({
      id: `phase5b-hash:${relativePath}`,
      path: resolve(paths.workingRoot, relativePath),
    }),
  );
  const result = await runAnalysisStage({
    statePath: paths.runState,
    repositoryRoot: paths.repositoryRoot,
    stageId: 'phase5c-entry-gate',
    implementationVersion: '1',
    implementationPaths,
    inputs: [
      ...phase5BHashInputs,
      { id: 'phase5b-run-state', path: paths.phase5BRunState },
      { id: 'phase5b-decision-template', path: paths.phase5BDecisionTemplate },
      { id: 'phase5b-candidate-evidence', path: paths.phase5BCandidateEvidence },
      {
        id: 'outlook-directed',
        path: resolve(paths.workingRoot, 'message-correspondents-directed.ndjson'),
      },
      {
        id: 'gmail-directed',
        path: resolve(paths.workingRoot, 'gmail-message-directed.ndjson'),
      },
    ],
    outputPaths: [paths.entryGate],
    execute: async () => {
      const gate = await validateContractEntry({ paths });
      await writePrivateAnalysisJson(paths.entryGate, gate);
      if (!gate.passed) {
        throw new Error(`phase5c-entry-gate-blocked:${gate.reasonCodes.join(',')}`);
      }
      return {
        aggregateRecordCounts: {
          boundArtifacts: gate.hashBindings.length,
          mailboxEntities: gate.currentNonprivateCounts.mailboxEntities,
          candidateRows: gate.currentNonprivateCounts.candidateRows,
          aliasSignalGroups: gate.currentNonprivateCounts.aliasSignalGroups,
        },
      };
    },
  });
  console.log(JSON.stringify(safeResult(result)));
} else if (command === 'input-contract') {
  const inputs = await analysisStageInputs(paths);
  const result = await runAnalysisStage({
    statePath: paths.runState,
    repositoryRoot: paths.repositoryRoot,
    stageId: 'phase5c-input-contract',
    implementationVersion: '1',
    implementationPaths,
    inputs: [
      { id: 'phase5c-entry-gate', path: paths.entryGate },
      { id: 'phase5b-run-state', path: paths.phase5BRunState },
      { id: 'phase5b-decision-template', path: paths.phase5BDecisionTemplate },
      ...inputs,
    ],
    outputPaths: [
      paths.inputContract,
      paths.metricSpec,
      paths.report,
      paths.completed,
    ],
    execute: async () => {
      const completion = await buildMailboxAnalysisContract({ paths });
      const ready = completion.readyQuestionIds as number[];
      const partial = completion.partialQuestionIds as number[];
      const blocked = completion.blockedQuestionIds as number[];
      return {
        aggregateRecordCounts: {
          readyQuestions: ready.length,
          partialQuestions: partial.length,
          blockedQuestions: blocked.length,
          contractInputs: Object.keys(
            completion.exactContractInputHashes as Record<string, string>,
          ).length,
        },
      };
    },
  });
  console.log(JSON.stringify(safeResult(result)));
} else {
  throw new Error('Usage: mailbox-analysis-contract.ts <entry-gate|input-contract>');
}
