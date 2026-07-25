import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { runDeepContextStage } from '../lib/deep-context-run-state.js';
import { exportPrivateAnalysisReview } from '../lib/private-analysis-review.js';
import {
  applyConfirmedSelfIdentityDelta,
  validatePersonResolutionEntry,
} from '../identity/self-identities.js';
import { buildMailboxEntityIndex } from '../identity/mailbox-index.js';
import { buildPersonResolutionCandidates } from '../identity/person-candidates.js';
import { reconcilePersonResolution } from '../identity/reconciliation.js';
import {
  preparePersonResolutionDecisions,
  supersedeUntouchedPersonResolutionDecisions,
  validatePersonResolutionDecisionBindings,
} from '../identity/decisions.js';
import {
  defaultPersonResolutionPaths,
  sha256File,
} from '../identity/paths.js';
import { buildCorrespondentAtlasPreview } from '../analysis/correspondent-atlas.js';
import { completeMailboxAnalysisReadiness } from '../analysis/mailbox-readiness.js';
import { generateDisplayNameAliasSignalsReport } from '../reporting/alias-signal-report.js';
import { generateCorrespondentAtlasPreviewReport } from '../reporting/correspondent-atlas-report.js';
import { generatePersonResolutionReviewReport } from '../reporting/person-resolution-report.js';

const command = process.argv[2];
const arguments_ = process.argv.slice(3);
const force = arguments_.includes('--force');
const paths = defaultPersonResolutionPaths();
const implementationPaths = [
  resolve('src/identity/model.ts'),
  resolve('src/identity/paths.ts'),
  resolve('src/identity/self-identities.ts'),
  resolve('src/identity/mailbox-index.ts'),
  resolve('src/identity/alias-signals.ts'),
  resolve('src/identity/person-candidates.ts'),
  resolve('src/identity/reconciliation.ts'),
  resolve('src/identity/decisions.ts'),
  resolve('src/analysis/correspondent-atlas.ts'),
  resolve('src/analysis/mailbox-readiness.ts'),
  resolve('src/reporting/person-resolution-report.ts'),
  resolve('src/reporting/alias-signal-report.ts'),
  resolve('src/reporting/correspondent-atlas-report.ts'),
  resolve('src/cli/person-resolution.ts'),
];
const confirmedAddresses: string[] = [];
for (let index = 0; index < arguments_.length; index += 1) {
  if (arguments_[index] === '--confirmed-address') {
    const value = arguments_[index + 1];
    if (!value) throw new Error('Missing value after --confirmed-address.');
    confirmedAddresses.push(value);
    index += 1;
  }
}
const safeStageResult = (result: Awaited<ReturnType<typeof runDeepContextStage>>): Record<string, unknown> => ({
  stageId: result.stage.stageId,
  status: result.reused ? 'reused' : result.stage.status,
  aggregateRecordCounts: result.stage.aggregateRecordCounts,
  warningCodes: result.stage.warningCodes,
});

if (command === 'entry-gate') {
  const result = await validatePersonResolutionEntry(paths);
  console.log(JSON.stringify({ status: result.passed ? 'passed' : 'blocked', ...result }));
  if (!result.passed) process.exitCode = 1;
} else if (command === 'self-identities') {
  if (confirmedAddresses.length === 0) throw new Error('At least one --confirmed-address is required.');
  const confirmationFingerprint = createHash('sha256')
    .update(JSON.stringify([...confirmedAddresses].sort()))
    .digest('hex').slice(0, 12);
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-self-identity-delta',
    implementationVersion: `1-${confirmationFingerprint}`,
    implementationPaths,
    inputs: [
      { id: 'phase5a-closeout', path: paths.closeoutCompleted },
      { id: 'outlook-directed', path: paths.outlookDirected },
      { id: 'gmail-directed', path: paths.gmailDirected },
      { id: 'identity-evidence', path: paths.identityEvidence },
    ],
    outputPaths: [paths.identities, paths.selfIdentityDelta],
    force,
    execute: async () => {
      const audit = await applyConfirmedSelfIdentityDelta({ confirmedAddresses, paths });
      return {
        aggregateRecordCounts: {
          priorConfigured: Number(audit.priorConfiguredCount),
          added: Number(audit.addedCount),
          alreadyPresent: Number(audit.alreadyPresentCount),
          afterConfigured: Number(audit.afterConfiguredCount),
          affectedDirectionRows: Number(audit.affectedDirectionRowCount),
        },
      };
    },
  });
  console.log(JSON.stringify(safeStageResult(result)));
} else if (command === 'mailbox-entities') {
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-mailbox-entities',
    implementationVersion: '1',
    implementationPaths,
    inputs: [
      { id: 'phase5a-closeout', path: paths.closeoutCompleted },
      { id: 'self-delta', path: paths.selfIdentityDelta },
      { id: 'self-configuration', path: paths.identities },
      { id: 'outlook-directed', path: paths.outlookDirected },
      { id: 'gmail-directed', path: paths.gmailDirected },
      { id: 'outlook-contacts', path: paths.outlookContacts },
      { id: 'gmail-contacts', path: paths.gmailContacts },
      { id: 'identity-evidence', path: paths.identityEvidence },
      { id: 'identity-review', path: paths.identityEvidenceReview },
    ],
    outputPaths: [paths.mailboxEntities, paths.mailboxSummary],
    force,
    execute: async () => {
      const summary = await buildMailboxEntityIndex({ paths });
      const distribution = summary.sourcePresenceDistribution as Record<string, number>;
      return {
        aggregateRecordCounts: {
          mailboxEntities: Number(summary.mailboxEntityCount),
          gmailOnly: distribution['gmail-only'] ?? 0,
          outlookOnly: distribution['outlook-only'] ?? 0,
          shared: distribution.shared ?? 0,
          directionRowsReclassified: Number(summary.directionRowsReclassifiedFromExplicitSelfDelta),
        },
      };
    },
  });
  console.log(JSON.stringify(safeStageResult(result)));
} else if (command === 'person-candidates') {
  let supersession: Awaited<ReturnType<typeof supersedeUntouchedPersonResolutionDecisions>>
    | undefined;
  try {
    await access(paths.decisions);
    supersession = await supersedeUntouchedPersonResolutionDecisions({ paths });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-person-candidates',
    implementationVersion: '2',
    implementationPaths,
    inputs: [
      { id: 'mailbox-index', path: paths.mailboxEntities },
      { id: 'mailbox-summary', path: paths.mailboxSummary },
      { id: 'alias-review', path: paths.aliasReview },
    ],
    outputPaths: [
      paths.candidates,
      paths.candidateEvidence,
      paths.candidateInflationAudit,
      paths.displayNameAliasSignals,
      paths.displayNameAliasSignalsReport,
    ],
    force,
    execute: async () => {
      const summary = await buildPersonResolutionCandidates({ paths });
      return {
        aggregateRecordCounts: {
          candidates: Number(summary.candidateCount),
          contradictions: Number(summary.contradictionCount),
          cautions: Number(summary.cautionCount),
          aliasSignalGroups: Number(summary.aliasSignalGroupCount),
        },
      };
    },
  });
  console.log(JSON.stringify({
    ...safeStageResult(result),
    ...(supersession === undefined ? {} : {
      supersededTemplatePath: relative(process.cwd(), supersession.supersededTemplatePath),
      supersededTemplateSha256: supersession.originalSha256,
      supersededCandidateCount: supersession.originalCandidateCount,
      noHumanDecisionsLost: supersession.noHumanDecisionsLost,
    }),
  }));
} else if (command === 'reconcile') {
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-person-resolution-reconciliation',
    implementationVersion: '2',
    implementationPaths,
    inputs: [
      { id: 'mailbox-index', path: paths.mailboxEntities },
      { id: 'mailbox-summary', path: paths.mailboxSummary },
      { id: 'candidate-summary', path: paths.candidates },
      { id: 'candidate-evidence', path: paths.candidateEvidence },
      { id: 'candidate-inflation-audit', path: paths.candidateInflationAudit },
      { id: 'display-name-alias-signals', path: paths.displayNameAliasSignals },
      { id: 'self-configuration', path: paths.identities },
    ],
    outputPaths: [paths.reconciliation],
    force,
    execute: async () => {
      const reconciliation = await reconcilePersonResolution({ paths });
      return {
        aggregateRecordCounts: {
          mailboxEntities: Number(reconciliation.mailboxEntityCount),
          candidates: Number(reconciliation.candidateCount),
          candidateEvidenceRows: Number(reconciliation.candidateEvidenceRowCount),
          reasonCodes: (reconciliation.reasonCodes as unknown[]).length,
        },
      };
    },
  });
  console.log(JSON.stringify(safeStageResult(result)));
} else if (command === 'report') {
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-person-resolution-report',
    implementationVersion: '2',
    implementationPaths,
    inputs: [
      { id: 'mailbox-index', path: paths.mailboxEntities },
      { id: 'candidate-summary', path: paths.candidates },
      { id: 'candidate-evidence', path: paths.candidateEvidence },
      { id: 'candidate-inflation-audit', path: paths.candidateInflationAudit },
      { id: 'display-name-alias-signals', path: paths.displayNameAliasSignals },
      { id: 'reconciliation', path: paths.reconciliation },
    ],
    outputPaths: [paths.reviewReport, paths.displayNameAliasSignalsReport],
    force,
    execute: async () => {
      await generateDisplayNameAliasSignalsReport({ paths });
      const report = await generatePersonResolutionReviewReport({ paths });
      return { aggregateRecordCounts: { candidateRows: report.candidateRows } };
    },
  });
  console.log(JSON.stringify(safeStageResult(result)));
} else if (command === 'atlas') {
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-correspondent-atlas-preview',
    implementationVersion: '2',
    implementationPaths,
    inputs: [
      { id: 'mailbox-index', path: paths.mailboxEntities },
      { id: 'mailbox-summary', path: paths.mailboxSummary },
      { id: 'candidate-summary', path: paths.candidates },
      { id: 'display-name-alias-signals', path: paths.displayNameAliasSignals },
      { id: 'reconciliation', path: paths.reconciliation },
      { id: 'archaeology-enriched', path: paths.archaeologyEnriched },
    ],
    outputPaths: [paths.atlasPreview, paths.atlasReport],
    force,
    execute: async () => {
      const atlas = await buildCorrespondentAtlasPreview({ paths });
      const report = await generateCorrespondentAtlasPreviewReport({ paths });
      const sectionCounts = atlas.rowCountsBySection as Record<string, number>;
      return {
        aggregateRecordCounts: {
          sections: report.sectionCount,
          selectedRows: Object.values(sectionCounts).reduce((sum, count) => sum + count, 0),
        },
      };
    },
  });
  console.log(JSON.stringify(safeStageResult(result)));
} else if (command === 'prepare-decisions') {
  const template = await preparePersonResolutionDecisions({ paths });
  console.log(JSON.stringify({
    status: 'created',
    decisionCount: template.decisions.length,
    pendingCount: template.decisions.filter((row) => row.decision === 'pending').length,
    acceptedCrossAddressMapCreated: template.acceptedCrossAddressMapCreated,
  }));
} else if (command === 'mailbox-first') {
  const result = await runDeepContextStage({
    statePath: paths.runState,
    stageId: 'phase5b-mailbox-first-completion',
    implementationVersion: '1',
    implementationPaths,
    inputs: [
      { id: 'phase5a-closeout', path: paths.closeoutCompleted },
      { id: 'mailbox-index', path: paths.mailboxEntities },
      { id: 'mailbox-summary', path: paths.mailboxSummary },
      { id: 'candidate-summary', path: paths.candidates },
      { id: 'candidate-inflation-audit', path: paths.candidateInflationAudit },
      { id: 'display-name-alias-signals', path: paths.displayNameAliasSignals },
      { id: 'reconciliation', path: paths.reconciliation },
      { id: 'self-configuration', path: paths.identities },
    ],
    outputPaths: [paths.mailboxFirstCompleted, paths.mailboxFirstCompletedReport],
    force,
    execute: async () => {
      const completion = await completeMailboxAnalysisReadiness({ paths });
      return {
        aggregateRecordCounts: {
          correctedCandidates: Number(completion.correctedCandidateCount),
          pendingCandidates: Number(completion.pendingCandidateCount),
          aliasSignalGroups: Number(completion.aliasSignalGroupCount),
          acceptedNewMerges: Number(completion.acceptedNewMergeCount),
        },
      };
    },
  });
  console.log(JSON.stringify(safeStageResult(result)));
} else if (command === 'packet') {
  const decision = await validatePersonResolutionDecisionBindings({ paths });
  if (!decision.passed) {
    throw new Error(`phase5b-decision-binding-failed:${decision.reasonCodes.join(',')}`);
  }
  const mailboxFirst = JSON.parse(await readFile(
    paths.mailboxFirstCompleted,
    'utf8',
  )) as Record<string, unknown>;
  if (
    mailboxFirst.mailboxFirstPhase5CReady !== true
    || mailboxFirst.personResolvedPhase5CReady !== false
    || mailboxFirst.phase5CStartedAutomatically !== false
  ) throw new Error('phase5b-mailbox-first-completion-not-ready');
  const packet = await exportPrivateAnalysisReview({
    profile: 'phase5b-person-resolution',
    maxBytes: 25 * 1024 * 1024,
  });
  const manifest = spawnSync('unzip', ['-p', packet.packetPath, 'manifest.json'], {
    encoding: null,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (manifest.status !== 0 || !Buffer.isBuffer(manifest.stdout)) {
    throw new Error('phase5b-packet-manifest-read-failed');
  }
  console.log(JSON.stringify({
    status: 'created',
    packetPath: relative(process.cwd(), packet.packetPath),
    archiveEntryCount: packet.archiveEntryCount,
    hashedPayloadEntryCount: packet.hashedPayloadEntryCount,
    sizeBytes: packet.sizeBytes,
    archiveSha256: await sha256File(packet.packetPath),
    rootManifestSha256: createHash('sha256').update(manifest.stdout).digest('hex'),
    pendingDecisionCount: decision.pendingCount,
  }));
} else {
  throw new Error('Usage: person-resolution.ts <entry-gate|self-identities|mailbox-entities|person-candidates|reconcile|report|atlas|prepare-decisions|mailbox-first|packet>');
}
