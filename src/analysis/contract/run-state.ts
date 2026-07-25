import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import type { AnalysisStageRecord, MailboxAnalysisRunState } from './model.js';
import {
  analysisPathExists,
  analysisSha256File,
  compareText,
  readAnalysisJson,
  sameJson,
  sortedUnique,
  writePrivateAnalysisJson,
} from './input-inventory.js';

const HISTORICAL_ANALYSIS_STAGE_IDS = new Set(['phase5c-entry-gate', 'phase5c-input-contract']);

async function readMailboxAnalysisRunState(path: string): Promise<MailboxAnalysisRunState> {
  if (!await analysisPathExists(path)) {
    return {
      version: 1,
      stateScope: 'mailbox-analysis',
      historicalGlobalRunStateIncluded: false,
      stages: {},
    };
  }
  const parsed = await readAnalysisJson<unknown>(path);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('invalid-analysis-run-state');
  }
  const record = parsed as Record<string, unknown>;
  const stages = record.stages;
  if (
    record.version !== 1
    || record.stateScope !== 'mailbox-analysis'
    || record.historicalGlobalRunStateIncluded !== false
    || typeof stages !== 'object'
    || stages === null
    || Object.keys(stages).some((stageId) => !HISTORICAL_ANALYSIS_STAGE_IDS.has(stageId))
  ) throw new Error('invalid-analysis-run-state');
  return parsed as MailboxAnalysisRunState;
}

async function writeMailboxAnalysisRunState(path: string, state: MailboxAnalysisRunState): Promise<void> {
  await writePrivateAnalysisJson(path, state);
}

function repositoryRelativePath(path: string, repositoryRoot: string): string {
  if (path.split(/[\\/]/u).includes('..')) {
    throw new Error('analysis-path-traversal');
  }
  const root = resolve(repositoryRoot);
  const absolute = resolve(path);
  const stored = relative(root, absolute);
  if (
    stored === '..'
    || stored.startsWith(`..${sep}`)
    || isAbsolute(stored)
    || stored.length === 0
  ) throw new Error('analysis-path-outside-repository');
  return stored.split(sep).join('/');
}

function runtimePath(storedPath: string, repositoryRoot: string): string {
  if (!storedPath || isAbsolute(storedPath) || storedPath.includes('\\')) {
    throw new Error('invalid-stored-analysis-path');
  }
  const absolute = resolve(repositoryRoot, storedPath);
  if (repositoryRelativePath(absolute, repositoryRoot) !== storedPath) {
    throw new Error('invalid-stored-analysis-path');
  }
  return absolute;
}

async function fingerprint(path: string, required: boolean): Promise<string> {
  if (!await analysisPathExists(path)) {
    if (required) throw new Error(`required-analysis-input-missing:${basename(path)}`);
    return 'missing';
  }
  const metadata = await lstat(path);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error('analysis-input-not-regular-file');
  }
  return createHash('sha256')
    .update(`${String(metadata.size)}:${await analysisSha256File(path)}`)
    .digest('hex');
}

const sameStringRecord = (
  left: Record<string, string>,
  right: Record<string, string>,
): boolean => sameJson(
  Object.entries(left).sort(([leftKey], [rightKey]) => compareText(leftKey, rightKey)),
  Object.entries(right).sort(([leftKey], [rightKey]) => compareText(leftKey, rightKey)),
);

export async function runAnalysisStage(options: {
  statePath: string;
  stageId: AnalysisStageRecord['stageId'];
  implementationVersion: string;
  implementationPaths: string[];
  inputs: Array<{ id: string; path: string; required?: boolean }>;
  outputPaths: string[];
  repositoryRoot?: string;
  execute: () => Promise<{
    aggregateRecordCounts: Record<string, number>;
    reasonCodes?: string[];
  }>;
  now?: () => Date;
}): Promise<{ reused: boolean; stage: AnalysisStageRecord }> {
  if (!HISTORICAL_ANALYSIS_STAGE_IDS.has(options.stageId)) throw new Error('unsupported-stage-id');
  const repositoryRoot = resolve(options.repositoryRoot ?? process.cwd());
  repositoryRelativePath(options.statePath, repositoryRoot);
  const storedOutputPaths = options.outputPaths.map((path) =>
    repositoryRelativePath(path, repositoryRoot));
  const state = await readMailboxAnalysisRunState(options.statePath);
  const inputFingerprints: Record<string, string> = {};
  for (const input of options.inputs) {
    repositoryRelativePath(input.path, repositoryRoot);
    inputFingerprints[input.id] = await fingerprint(input.path, input.required ?? true);
  }
  const implementationFingerprint = createHash('sha256')
    .update((await Promise.all(options.implementationPaths.map(async (path) => {
      repositoryRelativePath(path, repositoryRoot);
      return fingerprint(path, true);
    }))).join(':'))
    .digest('hex');
  const previous = state.stages[options.stageId];
  if (previous?.status === 'complete') {
    let outputsValid = sameJson(previous.outputPaths, storedOutputPaths);
    if (outputsValid) {
      for (const storedPath of storedOutputPaths) {
        try {
          const path = runtimePath(storedPath, repositoryRoot);
          const metadata = await lstat(path);
          if (!metadata.isFile() || metadata.isSymbolicLink()) outputsValid = false;
          if (await analysisSha256File(path) !== previous.outputDigests[storedPath]) {
            outputsValid = false;
          }
        } catch {
          outputsValid = false;
        }
      }
    }
    const matching = previous.implementationVersion === options.implementationVersion
      && previous.implementationFingerprint === implementationFingerprint
      && sameStringRecord(previous.inputFingerprints, inputFingerprints)
      && outputsValid;
    if (matching) return { reused: true, stage: previous };
    throw new Error('stale-analysis-input');
  }
  const now = options.now ?? (() => new Date());
  const running: AnalysisStageRecord = {
    stageId: options.stageId,
    implementationVersion: options.implementationVersion,
    implementationFingerprint,
    inputFingerprints,
    outputPaths: storedOutputPaths,
    outputSizes: {},
    outputDigests: {},
    startedAt: now().toISOString(),
    aggregateRecordCounts: {},
    status: 'running',
    reasonCodes: [],
  };
  state.stages[options.stageId] = running;
  await writeMailboxAnalysisRunState(options.statePath, state);
  try {
    const executed = await options.execute();
    const outputSizes: Record<string, number> = {};
    const outputDigests: Record<string, string> = {};
    for (const storedPath of storedOutputPaths) {
      const path = runtimePath(storedPath, repositoryRoot);
      const metadata = await lstat(path);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new Error('analysis-output-not-regular-file');
      }
      outputSizes[storedPath] = metadata.size;
      outputDigests[storedPath] = await analysisSha256File(path);
    }
    const complete: AnalysisStageRecord = {
      ...running,
      completedAt: now().toISOString(),
      outputSizes,
      outputDigests,
      aggregateRecordCounts: executed.aggregateRecordCounts,
      status: 'complete',
      reasonCodes: sortedUnique(executed.reasonCodes ?? []),
    };
    state.stages[options.stageId] = complete;
    await writeMailboxAnalysisRunState(options.statePath, state);
    return { reused: false, stage: complete };
  } catch (error) {
    state.stages[options.stageId] = {
      ...running,
      completedAt: now().toISOString(),
      status: 'failed',
      reasonCodes: ['stage-failed'],
    };
    await writeMailboxAnalysisRunState(options.statePath, state);
    throw error;
  }
}
