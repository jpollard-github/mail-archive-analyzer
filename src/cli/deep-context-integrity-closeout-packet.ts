import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runDeepContextStage } from '../lib/deep-context-run-state.js';
import { exportPrivateAnalysisReview } from '../lib/private-analysis-review.js';

const digest = async (path: string): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
};

const pointerPath = resolve('working/deep-context/deep-context-integrity-closeout-packet.json');
const inputPaths = [
  'working/deep-context/failed-representation-audit.json',
  'working/deep-context/canonical-markup-residue-audit.json',
  'working/deep-context/quality-selection-coverage.json',
  'working/deep-context/outlook/attachment-reference-reconciliation.json',
  'working/deep-context/outlook/contact-field-coverage-audit.json',
  'working/deep-context/gmail/google-contacts-property-reconciliation.json',
  'working/deep-context/identity-evidence-summary.json',
  'working/deep-context/identity-evidence-review.json',
  'working/deep-context/integrity-closeout.review.json',
  'working/deep-context/integrity-closeout-report.html',
  'working/self-identities.deep-review.json',
  'working/person-resolution-preflight.json',
];

const result = await runDeepContextStage({
  statePath: resolve('working/deep-context/run-state.json'),
  stageId: 'deep-context-integrity-closeout-packet',
  implementationVersion: '1',
  implementationPaths: [
    resolve('src/lib/private-analysis-review.ts'),
    resolve('src/lib/deep-context-run-state.ts'),
    resolve('src/cli/deep-context-integrity-closeout-packet.ts'),
  ],
  inputs: inputPaths.map((path, index) => ({
    id: `closeout-input-${String(index + 1).padStart(3, '0')}`,
    path: resolve(path),
  })),
  outputPaths: [pointerPath],
  force: process.argv.includes('--force'),
  execute: async () => {
    const packet = await exportPrivateAnalysisReview({
      profile: 'deep-context-integrity-closeout',
      maxBytes: 25 * 1024 * 1024,
    });
    const pointer = {
      version: 1,
      profile: 'deep-context-integrity-closeout',
      packetPath: packet.packetPath,
      archiveEntryCount: packet.archiveEntryCount,
      hashedPayloadEntryCount: packet.hashedPayloadEntryCount,
      sizeBytes: packet.sizeBytes,
      sha256: await digest(packet.packetPath),
    };
    const temporary = `${pointerPath}.${String(process.pid)}.tmp`;
    await writeFile(temporary, `${JSON.stringify(pointer, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, pointerPath);
    await chmod(pointerPath, 0o600);
    return {
      aggregateRecordCounts: {
        archiveEntries: packet.archiveEntryCount,
        hashedPayloadEntries: packet.hashedPayloadEntryCount,
      },
      warningCodes: [],
    };
  },
});

console.log(JSON.stringify({
  reused: result.reused,
  status: result.stage.status,
  aggregateRecordCounts: result.stage.aggregateRecordCounts,
}));
