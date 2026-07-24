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
const pointerPath = resolve('working/deep-context/deep-extraction-quality-packet.json');
const result = await runDeepContextStage({
  statePath: resolve('working/deep-context/run-state.json'),
  stageId: 'quality-packet',
  implementationVersion: '1',
  implementationPaths: [resolve('src/lib/private-analysis-review.ts'), resolve('src/lib/deep-context-run-state.ts')],
  inputs: [
    { id: 'quality-samples', path: resolve('working/deep-context/deep-extraction-quality-samples.json') },
    { id: 'quality-report', path: resolve('working/deep-context/deep-context-quality-report.html') },
    { id: 'storage-manifest', path: resolve('working/deep-context/deep-extraction-storage-manifest.json') },
    { id: 'reconciliation', path: resolve('working/deep-context/deep-context-reconciliation.json') },
    { id: 'self-review', path: resolve('working/self-identities.deep-review.json') },
    { id: 'person-preflight', path: resolve('working/person-resolution-preflight.json') },
  ],
  outputPaths: [pointerPath],
  force: process.argv.includes('--force'),
  execute: async () => {
    const packet = await exportPrivateAnalysisReview({ profile: 'deep-extraction-quality', maxBytes: 25 * 1024 * 1024 });
    const pointer = {
      version: 1,
      profile: 'deep-extraction-quality',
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
