import { exportPrivateAnalysisReview } from '../lib/private-analysis-review.js';
import { relative } from 'node:path';

const profileIndex = process.argv.indexOf('--profile'); const profile = profileIndex >= 0 ? process.argv[profileIndex + 1] : 'phase4';
const maxIndex = process.argv.indexOf('--max-bytes'); const maxBytes = maxIndex >= 0 ? Number(process.argv[maxIndex + 1]) : undefined; const allowOversize = process.argv.includes('--allow-oversize');
if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)) throw new Error('--max-bytes must be a positive safe integer.');
const result = await exportPrivateAnalysisReview({ profile: profile ?? 'phase4', ...(maxBytes === undefined ? {} : { maxBytes }), allowOversize });
console.log(JSON.stringify({
  ...result,
  packetPath: relative(process.cwd(), result.packetPath),
}));
