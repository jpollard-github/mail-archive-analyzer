import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runDeepContextStage } from '../lib/deep-context-run-state.js';

type Configuration = {
  stageId: string;
  adapterArguments: string[];
  inputs: string[];
  outputs: string[];
  countSource: string;
  countFields: string[];
};
const root = 'working/deep-context';
const both = (name: string): string[] => [`${root}/outlook/${name}`, `${root}/gmail/${name}`];
const configurations: Record<string, Configuration> = {
  segmentation: {
    stageId: 'segmentation',
    adapterArguments: ['segmentation', '--root', root, '--output', `${root}/segmentation-validation.json`],
    inputs: both('message-content.ndjson.gz'),
    outputs: [`${root}/segmentation-validation.json`],
    countSource: `${root}/segmentation-validation.json`,
    countFields: ['messageRowsValidated', 'spanCount', 'invalidSpanCount'],
  },
  'thread-evidence': {
    stageId: 'thread-header-evidence',
    adapterArguments: ['thread-evidence', '--root', root, '--output', `${root}/thread-header-evidence.ndjson.gz`],
    inputs: [...both('message-index.ndjson'), ...both('message-content.ndjson.gz')],
    outputs: [`${root}/thread-header-evidence.ndjson.gz`, `${root}/thread-header-evidence-summary.json`, `${root}/thread-evidence-before-after.json`],
    countSource: `${root}/thread-header-evidence-summary.json`,
    countFields: ['edgeRows'],
  },
  'identity-evidence': {
    stageId: 'identity-evidence',
    adapterArguments: ['identity-evidence', '--root', root, '--output', `${root}/identity-evidence.ndjson.gz`, '--self-review', 'working/self-identities.deep-review.json', '--preflight', 'working/person-resolution-preflight.json', '--authoritative-identities', 'private-data/mail-identities.json'],
    inputs: [...both('message-index.ndjson'), ...both('message-content.ndjson.gz'), ...both('contacts.ndjson.gz'), ...both('calendar-events.ndjson.gz'), 'private-data/mail-identities.json'],
    outputs: [`${root}/identity-evidence.ndjson.gz`, `${root}/identity-evidence-summary.json`, `${root}/identity-evidence-before-after.json`, `${root}/identity-evidence-review.json`, 'working/self-identities.deep-review.json', 'working/person-resolution-preflight.json', `${root}/person-resolution-evidence-quality-report.html`],
    countSource: 'working/person-resolution-preflight.json',
    countFields: ['evidenceRows', 'distinctExactAddressesObserved', 'selfIdentityCandidateCount'],
  },
  reconciliation: {
    stageId: 'reconciliation',
    adapterArguments: ['reconcile', '--root', root, '--output', `${root}/deep-context-reconciliation.json`, '--probe-decision', `${root}/probes/probe-decision.json`],
    inputs: [`${root}/probes/probe-decision.json`, ...both('message-index.ndjson'), ...both('extraction-summary.json'), ...both('contacts-summary.json'), ...both('calendar-summary.json')],
    outputs: [`${root}/deep-context-reconciliation.json`, `${root}/message-coverage-exceptions.json`, `${root}/message-coverage-exceptions-report.html`],
    countSource: `${root}/deep-context-reconciliation.json`,
    countFields: [],
  },
  'integrity-audit': {
    stageId: 'failed-representation-and-residue-audit',
    adapterArguments: ['integrity-audit', '--root', root, '--failed-audit', `${root}/failed-representation-audit.json`, '--failed-report', `${root}/failed-representation-review.html`, '--residue-audit', `${root}/canonical-markup-residue-audit.json`],
    inputs: [...both('message-content.ndjson.gz'), ...both('contacts.ndjson.gz'), ...both('calendar-events.ndjson.gz')],
    outputs: [`${root}/failed-representation-audit.json`, `${root}/failed-representation-review.html`, `${root}/canonical-markup-residue-audit.json`],
    countSource: `${root}/failed-representation-audit.json`,
    countFields: [],
  },
  quality: {
    stageId: 'quality-report',
    adapterArguments: ['quality', '--root', root, '--report', `${root}/deep-context-quality-report.html`, '--samples', `${root}/deep-extraction-quality-samples.json`, '--storage-manifest', `${root}/deep-extraction-storage-manifest.json`],
    inputs: [`${root}/deep-context-reconciliation.json`, `${root}/failed-representation-audit.json`, `${root}/canonical-markup-residue-audit.json`, `${root}/outlook/attachment-reference-reconciliation.json`, ...both('message-content.ndjson.gz'), ...both('contacts.ndjson.gz'), ...both('calendar-events.ndjson.gz'), ...both('attachments.ndjson.gz')],
    outputs: [`${root}/deep-context-quality-report.html`, `${root}/deep-extraction-quality-samples.json`, `${root}/deep-extraction-storage-manifest.json`, `${root}/quality-selection-coverage.json`],
    countSource: `${root}/deep-extraction-quality-samples.json`,
    countFields: [],
  },
  closeout: {
    stageId: 'integrity-closeout-review',
    adapterArguments: ['integrity-closeout', '--root', root, '--review', `${root}/integrity-closeout.review.json`, '--report', `${root}/integrity-closeout-report.html`],
    inputs: [
      `${root}/failed-representation-audit.json`, `${root}/canonical-markup-residue-audit.json`,
      `${root}/quality-selection-coverage.json`, `${root}/outlook/attachment-reference-reconciliation.json`,
      `${root}/identity-evidence-summary.json`, `${root}/identity-evidence-review.json`,
      `${root}/outlook/contact-field-coverage-audit.json`,
      `${root}/gmail/google-contacts-property-reconciliation.json`,
      `${root}/thread-header-evidence-summary.json`, `${root}/deep-context-reconciliation.json`,
      'working/self-identities.deep-review.json',
    ],
    outputs: [`${root}/integrity-closeout.review.json`, `${root}/integrity-closeout-report.html`],
    countSource: `${root}/integrity-closeout.review.json`,
    countFields: ['decisionCount', 'pendingDecisionCount'],
  },
};
const mode = process.argv[2];
if (mode === undefined || configurations[mode] === undefined) throw new Error('A supported deep-context derived stage is required.');
const configuration = configurations[mode];
const runAdapter = async (): Promise<void> => new Promise((accept, reject) => {
  const child = spawn('python3', ['scripts/deep_context_adapter.py', ...configuration.adapterArguments], { stdio: ['ignore', 'inherit', 'inherit'] });
  child.once('error', reject);
  child.once('exit', (code) => { if (code === 0) accept(); else reject(new Error(`Deep-context derived adapter failed with bounded status code ${String(code)}.`)); });
});
const result = await runDeepContextStage({
  statePath: resolve(`${root}/run-state.json`),
  stageId: configuration.stageId,
  implementationVersion: '3',
  implementationPaths: [resolve('scripts/deep_context_adapter.py'), resolve('scripts/deep_context_quality_cases.py'), resolve('src/cli/deep-context-derived-stage.ts'), resolve('src/lib/deep-context-run-state.ts')],
  inputs: configuration.inputs.map((path, index) => ({ id: `input-${String(index + 1).padStart(3, '0')}`, path: resolve(path) })),
  outputPaths: configuration.outputs.map((path) => resolve(path)),
  force: process.argv.includes('--force'),
  execute: async () => {
    await runAdapter();
    if (mode === 'quality') {
      await new Promise<void>((accept, reject) => {
        const child = spawn('python3', ['scripts/deep_context_quality_cases.py'], { stdio: ['ignore', 'inherit', 'inherit'] });
        child.once('error', reject);
        child.once('exit', (code) => { if (code === 0) accept(); else reject(new Error(`Deep-context quality-case helper failed with bounded status code ${String(code)}.`)); });
      });
    }
    const summary = JSON.parse(await readFile(configuration.countSource, 'utf8')) as Record<string, unknown>;
    const aggregateRecordCounts = Object.fromEntries(configuration.countFields.map((field) => [field, typeof summary[field] === 'number' ? summary[field] : 0]));
    return { aggregateRecordCounts, warningCodes: [] };
  },
});
console.log(JSON.stringify({ stageId: configuration.stageId, reused: result.reused, status: result.stage.status, aggregateRecordCounts: result.stage.aggregateRecordCounts }));
