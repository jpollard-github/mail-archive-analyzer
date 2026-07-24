import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generateResourcePreflight } from '../src/lib/deep-context-resource-preflight.js';
import { runDeepContextStage } from '../src/lib/deep-context-run-state.js';

void test('run state records interruption, resumes by replacement, and reuses verified output', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'deep-run-state-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const statePath = join(root, 'run-state.json');
  const inputPath = join(root, 'input.txt');
  const implementationPath = join(root, 'implementation.txt');
  const outputPath = join(root, 'output.ndjson');
  await writeFile(inputPath, 'fixture input\n');
  await writeFile(implementationPath, 'version one\n');
  await assert.rejects(
    runDeepContextStage({
      statePath, stageId: 'synthetic', implementationVersion: '1',
      implementationPaths: [implementationPath], inputs: [{ id: 'fixture', path: inputPath }],
      outputPaths: [outputPath],
      execute: async () => { await writeFile(outputPath, '{"id":1}\\n'); throw new Error('synthetic interruption'); },
    }),
    /synthetic interruption/,
  );
  const failed = JSON.parse(await readFile(statePath, 'utf8')) as { stages: { synthetic: { status: string } } };
  assert.equal(failed.stages.synthetic.status, 'failed');

  let executions = 0;
  const execute = async () => {
    executions += 1;
    await writeFile(outputPath, '{"id":1}\n', { mode: 0o600 });
    return { aggregateRecordCounts: { records: 1 } };
  };
  const resumed = await runDeepContextStage({
    statePath, stageId: 'synthetic', implementationVersion: '1',
    implementationPaths: [implementationPath], inputs: [{ id: 'fixture', path: inputPath }],
    outputPaths: [outputPath], execute,
  });
  assert.equal(resumed.reused, false);
  assert.equal((await readFile(outputPath, 'utf8')).trim().split('\n').length, 1);
  const reused = await runDeepContextStage({
    statePath, stageId: 'synthetic', implementationVersion: '1',
    implementationPaths: [implementationPath], inputs: [{ id: 'fixture', path: inputPath }],
    outputPaths: [outputPath], execute,
  });
  assert.equal(reused.reused, true);
  assert.equal(executions, 1);
  assert.equal((await stat(statePath)).mode & 0o777, 0o600);
});

void test('run state marks changed inputs and implementations stale and requires force', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'deep-stale-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const statePath = join(root, 'run-state.json');
  const inputPath = join(root, 'input.txt');
  const implementationPath = join(root, 'implementation.txt');
  const outputPath = join(root, 'output.txt');
  await writeFile(inputPath, 'first\n');
  await writeFile(implementationPath, 'first\n');
  const options = {
    statePath, stageId: 'synthetic', implementationVersion: '1',
    implementationPaths: [implementationPath], inputs: [{ id: 'fixture', path: inputPath }],
    outputPaths: [outputPath],
    execute: async () => { await writeFile(outputPath, 'replacement\n'); return { aggregateRecordCounts: { records: 1 } }; },
  };
  await runDeepContextStage(options);
  await writeFile(inputPath, 'changed\n');
  await assert.rejects(runDeepContextStage(options), /--force/);
  let state = JSON.parse(await readFile(statePath, 'utf8')) as { stages: { synthetic: { status: string } } };
  assert.equal(state.stages.synthetic.status, 'stale');
  await runDeepContextStage({ ...options, force: true });
  await writeFile(implementationPath, 'changed\n');
  await assert.rejects(runDeepContextStage(options), /--force/);
  state = JSON.parse(await readFile(statePath, 'utf8')) as { stages: { synthetic: { status: string } } };
  assert.equal(state.stages.synthetic.status, 'stale');
});

void test('resource preflight fails closed on capacity and source metadata mismatch', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'deep-resource-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const olmPath = join(root, 'fixture.olm');
  const takeoutPath = join(root, 'takeout.zip');
  const archiveFamilyPath = join(root, 'archive-family.json');
  const takeoutInventoryPath = join(root, 'takeout-inventory.json');
  const outputPath = join(root, 'resource.json');
  await mkdir(join(root, 'working'), { mode: 0o700 });
  await writeFile(olmPath, 'olm');
  await writeFile(takeoutPath, 'takeout');
  const takeoutStat = await stat(takeoutPath);
  await writeFile(archiveFamilyPath, JSON.stringify({ archiveSizeBytes: 3, summedUncompressedMemberBytes: 100 }));
  await writeFile(takeoutInventoryPath, JSON.stringify({
    archives: [{ path: takeoutPath, sizeBytes: 7, modifiedAt: takeoutStat.mtime.toISOString() }],
    summedUncompressedMemberBytes: 100,
    payloadsRead: false,
  }));
  const base = { olmPath, archiveFamilyPath, takeoutInventoryPath, outputPath, workingRoot: join(root, 'working') };
  await assert.rejects(generateResourcePreflight({ ...base, availableBytesOverride: 1 }), /Insufficient filesystem capacity/);
  await writeFile(olmPath, 'changed');
  await assert.rejects(generateResourcePreflight({ ...base, availableBytesOverride: 20 * 1024 ** 3 }), /metadata differs/);
});
