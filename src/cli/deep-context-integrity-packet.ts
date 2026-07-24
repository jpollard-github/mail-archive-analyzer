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

const pointerPath = resolve('working/deep-context/deep-context-integrity-packet.json');
const inputPaths = [
  'working/deep-context/outlook/body-representation-audit.json',
  'working/deep-context/outlook/attachment-reference-reconciliation.json',
  'working/deep-context/gmail/google-contacts-property-reconciliation.json',
  'working/deep-context/gmail/google-calendar-line-audit.json',
  'working/deep-context/message-coverage-exceptions.json',
  'working/deep-context/segmentation-validation.json',
  'working/deep-context/thread-evidence-before-after.json',
  'working/deep-context/identity-evidence-summary.json',
  'working/deep-context/deep-extraction-quality-samples.json',
  'working/deep-context/deep-extraction-storage-manifest.json',
  'working/self-identities.deep-review.json',
  'working/person-resolution-preflight.json',
];
const result = await runDeepContextStage({
  statePath: resolve('working/deep-context/run-state.json'),
  stageId: 'deep-context-integrity-packet',
  implementationVersion: '2',
  implementationPaths: [resolve('src/lib/private-analysis-review.ts'), resolve('src/lib/deep-context-run-state.ts'), resolve('src/cli/deep-context-integrity-packet.ts')],
  inputs: inputPaths.map((path, index) => ({ id: `integrity-input-${String(index + 1).padStart(3, '0')}`, path: resolve(path) })),
  outputPaths: [pointerPath],
  force: process.argv.includes('--force'),
  execute: async () => {
    const packet = await exportPrivateAnalysisReview({ profile: 'deep-context-integrity', maxBytes: 25 * 1024 * 1024 });
    const pointer = {
      version: 2,
      profile: 'deep-context-integrity',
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
    return { aggregateRecordCounts: { archiveEntries: packet.archiveEntryCount, hashedPayloadEntries: packet.hashedPayloadEntryCount }, warningCodes: [] };
  },
});
console.log(JSON.stringify({ reused: result.reused, status: result.stage.status, aggregateRecordCounts: result.stage.aggregateRecordCounts }));
