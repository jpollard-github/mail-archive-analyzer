import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { runDeepContextStage } from '../lib/deep-context-run-state.js';

const statePath = resolve('working/deep-context/run-state.json');
const decisionPath = resolve('working/deep-context/probes/probe-decision.json');
const outputPaths = [
  'outlook-message', 'outlook-contacts', 'outlook-calendar', 'gmail-message',
  'google-contacts', 'google-calendar', 'olm-attachment-reference', 'gmail-attachment-mime',
].map((name) => resolve(`working/deep-context/probes/${name}.json`)).concat(decisionPath);
const force = process.argv.includes('--force');
const runAdapter = async (): Promise<void> => new Promise((accept, reject) => {
  const child = spawn('python3', [
    'scripts/deep_context_adapter.py', 'probe',
    '--olm', 'private-data/archive.olm',
    '--takeout-inventory', 'working/google-takeout-inventory.json',
    '--output-dir', 'working/deep-context/probes',
  ], { stdio: ['ignore', 'inherit', 'inherit'] });
  child.once('error', reject);
  child.once('exit', (code) => { if (code === 0) accept(); else reject(new Error(`Deep-context probe adapter failed with bounded status code ${String(code)}.`)); });
});
const result = await runDeepContextStage({
  statePath,
  stageId: 'format-probes',
  implementationVersion: '3',
  implementationPaths: [resolve('scripts/deep_context_adapter.py'), resolve('src/lib/deep-context-run-state.ts')],
  inputs: [
    { id: 'resource-preflight', path: resolve('working/deep-context/resource-preflight.json') },
    { id: 'takeout-inventory', path: resolve('working/google-takeout-inventory.json') },
  ],
  outputPaths,
  force,
  execute: async () => {
    await runAdapter();
    return { aggregateRecordCounts: { requiredFamilies: 8, safeFamilies: 8 }, warningCodes: [] };
  },
});
console.log(JSON.stringify({ reused: result.reused, status: result.stage.status, safeFamilies: result.stage.aggregateRecordCounts.safeFamilies ?? 0 }));
