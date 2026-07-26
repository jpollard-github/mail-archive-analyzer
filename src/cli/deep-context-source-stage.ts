import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runDeepContextStage } from '../lib/deep-context-run-state.js';

type Configuration = {
  stageId: string;
  adapterArguments: string[];
  inputPaths: Array<{ id: string; path: string }>;
  outputPaths: string[];
  summaryPath: string;
  countFields: string[];
};

const configurations: Record<string, Configuration> = {
  'outlook-messages': {
    stageId: 'outlook-messages',
    adapterArguments: ['outlook-messages', '--olm', 'private-data/archive.olm', '--base-index', 'working/message-correspondents-directed.ndjson', '--output-dir', 'working/deep-context/outlook'],
    inputPaths: [{ id: 'source-integrity', path: 'working/deep-context/resource-preflight.json' }, { id: 'probe-decision', path: 'working/deep-context/probes/probe-decision.json' }, { id: 'base-index', path: 'working/message-correspondents-directed.ndjson' }],
    outputPaths: ['message-index.ndjson', 'message-content.ndjson.gz', 'attachments.ndjson.gz', 'physical-attachment-index.ndjson.gz', 'attachment-reference-reconciliation.json', 'body-representation-audit.json', 'extraction-summary.json'].map((name) => `working/deep-context/outlook/${name}`),
    summaryPath: 'working/deep-context/outlook/extraction-summary.json',
    countFields: ['messageRows', 'attachmentMetadataRows'],
  },
  'gmail-messages': {
    stageId: 'gmail-messages',
    adapterArguments: ['gmail-messages', '--takeout-inventory', 'working/google-takeout-inventory.json', '--base-index', 'working/gmail-message-directed.ndjson', '--output-dir', 'working/deep-context/gmail'],
    inputPaths: [{ id: 'source-integrity', path: 'working/deep-context/resource-preflight.json' }, { id: 'probe-decision', path: 'working/deep-context/probes/probe-decision.json' }, { id: 'takeout-inventory', path: 'working/google-takeout-inventory.json' }, { id: 'base-index', path: 'working/gmail-message-directed.ndjson' }],
    outputPaths: ['message-index.ndjson', 'message-content.ndjson.gz', 'attachments.ndjson.gz', 'extraction-summary.json'].map((name) => `working/deep-context/gmail/${name}`),
    summaryPath: 'working/deep-context/gmail/extraction-summary.json',
    countFields: ['messageRows', 'attachmentMetadataRows'],
  },
  'outlook-contacts': {
    stageId: 'outlook-contacts',
    adapterArguments: ['outlook-contacts', '--olm', 'private-data/archive.olm', '--output-dir', 'working/deep-context/outlook'],
    inputPaths: [{ id: 'source-integrity', path: 'working/deep-context/resource-preflight.json' }, { id: 'probe-decision', path: 'working/deep-context/probes/probe-decision.json' }],
    outputPaths: ['contacts.ndjson.gz', 'contacts-summary.json', 'contact-field-coverage-audit.json'].map((name) => `working/deep-context/outlook/${name}`),
    summaryPath: 'working/deep-context/outlook/contacts-summary.json',
    countFields: ['contactRows'],
  },
  'google-contacts': {
    stageId: 'google-contacts',
    adapterArguments: ['google-contacts', '--takeout-inventory', 'working/google-takeout-inventory.json', '--output-dir', 'working/deep-context/gmail'],
    inputPaths: [{ id: 'source-integrity', path: 'working/deep-context/resource-preflight.json' }, { id: 'probe-decision', path: 'working/deep-context/probes/probe-decision.json' }, { id: 'takeout-inventory', path: 'working/google-takeout-inventory.json' }],
    outputPaths: ['contacts.ndjson.gz', 'contacts-summary.json', 'google-contacts-property-reconciliation.json'].map((name) => `working/deep-context/gmail/${name}`),
    summaryPath: 'working/deep-context/gmail/contacts-summary.json',
    countFields: ['contactRows'],
  },
  'outlook-calendar': {
    stageId: 'outlook-calendar',
    adapterArguments: ['outlook-calendar', '--olm', 'private-data/archive.olm', '--output-dir', 'working/deep-context/outlook'],
    inputPaths: [{ id: 'source-integrity', path: 'working/deep-context/resource-preflight.json' }, { id: 'probe-decision', path: 'working/deep-context/probes/probe-decision.json' }],
    outputPaths: ['calendar-events.ndjson.gz', 'calendar-summary.json'].map((name) => `working/deep-context/outlook/${name}`),
    summaryPath: 'working/deep-context/outlook/calendar-summary.json',
    countFields: ['calendarEventRows'],
  },
  'google-calendar': {
    stageId: 'google-calendar',
    adapterArguments: ['google-calendar', '--takeout-inventory', 'working/google-takeout-inventory.json', '--output-dir', 'working/deep-context/gmail'],
    inputPaths: [{ id: 'source-integrity', path: 'working/deep-context/resource-preflight.json' }, { id: 'probe-decision', path: 'working/deep-context/probes/probe-decision.json' }, { id: 'takeout-inventory', path: 'working/google-takeout-inventory.json' }],
    outputPaths: ['calendar-events.ndjson.gz', 'calendar-summary.json', 'google-calendar-line-audit.json'].map((name) => `working/deep-context/gmail/${name}`),
    summaryPath: 'working/deep-context/gmail/calendar-summary.json',
    countFields: ['calendarEventRows'],
  },
};

const mode = process.argv[2];
if (mode === undefined || configurations[mode] === undefined) throw new Error('A supported deep-context source stage is required.');
const configuration = configurations[mode];
const force = process.argv.includes('--force');
const runAdapter = async (): Promise<void> => new Promise((accept, reject) => {
  const child = spawn('python3', ['scripts/deep_context_adapter.py', ...configuration.adapterArguments], { stdio: ['ignore', 'inherit', 'inherit'] });
  child.once('error', reject);
  child.once('exit', (code) => { if (code === 0) accept(); else reject(new Error(`Deep-context source adapter failed with bounded status code ${String(code)}.`)); });
});
const result = await runDeepContextStage({
  statePath: resolve('working/deep-context/run-state.json'),
  stageId: configuration.stageId,
  implementationVersion: '3',
  implementationPaths: [resolve('scripts/deep_context_adapter.py'), resolve('src/lib/deep-context-run-state.ts')],
  inputs: configuration.inputPaths.map((input) => ({ ...input, path: resolve(input.path) })),
  outputPaths: configuration.outputPaths.map((path) => resolve(path)),
  force,
  execute: async () => {
    await runAdapter();
    const summary = JSON.parse(await readFile(configuration.summaryPath, 'utf8')) as Record<string, unknown>;
    const aggregateRecordCounts = Object.fromEntries(configuration.countFields.map((field) => [field, typeof summary[field] === 'number' ? summary[field] : 0]));
    return { aggregateRecordCounts, warningCodes: [] };
  },
});
console.log(JSON.stringify({ stageId: configuration.stageId, reused: result.reused, status: result.stage.status, aggregateRecordCounts: result.stage.aggregateRecordCounts }));
