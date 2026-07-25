import { resolve } from 'node:path';
import {
  buildPhase5CInputContract,
  defaultPhase5CPaths,
  PHASE5C_EXPECTED_PHASE5B_HASHES,
  phase5CStageInputs,
  runPhase5CStage,
  validatePhase5CEntryGate,
  writePhase5CPrivateJson,
} from '../lib/phase5c-mailbox-first.js';

const command = process.argv[2];
const extraArguments = process.argv.slice(3);
if (extraArguments.length > 0) {
  throw new Error('Phase 5C.0 accepts no flags; --force is intentionally unsupported.');
}

const paths = defaultPhase5CPaths();
const implementationPaths = [
  resolve('src/model/phase5c-mailbox-first.ts'),
  resolve('src/lib/phase5c-mailbox-first.ts'),
  resolve('src/cli/phase5c-mailbox-first.ts'),
];
const safeResult = (
  result: Awaited<ReturnType<typeof runPhase5CStage>>,
): Record<string, unknown> => ({
  stageId: result.stage.stageId,
  status: result.reused ? 'reused' : result.stage.status,
  aggregateRecordCounts: result.stage.aggregateRecordCounts,
  reasonCodes: result.stage.reasonCodes,
});

if (command === 'entry-gate') {
  const phase5BHashInputs = Object.keys(PHASE5C_EXPECTED_PHASE5B_HASHES).map(
    (relativePath) => ({
      id: `phase5b-hash:${relativePath}`,
      path: resolve(paths.workingRoot, relativePath),
    }),
  );
  const result = await runPhase5CStage({
    statePath: paths.runState,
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
      const gate = await validatePhase5CEntryGate({ paths });
      await writePhase5CPrivateJson(paths.entryGate, gate);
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
  const inputs = await phase5CStageInputs(paths);
  const result = await runPhase5CStage({
    statePath: paths.runState,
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
      const completion = await buildPhase5CInputContract({ paths });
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
  throw new Error('Usage: phase5c-mailbox-first.ts <entry-gate|input-contract>');
}
