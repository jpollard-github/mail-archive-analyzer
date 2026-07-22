import { resolve } from 'node:path';
import { summarizeCorrespondents, writeCorrespondentOutputs } from '../lib/correspondent-summary.js';

const result = await summarizeCorrespondents(resolve(process.argv[2] ?? 'working/message-correspondents.ndjson'));
await writeCorrespondentOutputs(result);
const summary = result.summary as { coverage: Record<string, unknown>; correspondentTimelines: unknown[]; bulkSourceCandidates: unknown[]; reconciliation: { passed: boolean } };
console.log(JSON.stringify({ outputPath: 'working/correspondent-summary.json', totalMessageRows: summary.coverage.totalMessageRows, recordsWithSender: summary.coverage.recordsWithSender, recordsWithRecipients: summary.coverage.recordsWithRecipients, directionCounts: summary.coverage.directionCounts, uniqueNormalizedAddressKeys: summary.coverage.uniqueNormalizedAddressKeys, uniqueLowConfidenceNameOnlyKeys: summary.coverage.uniqueLowConfidenceNameOnlyKeys, correspondentCount: summary.correspondentTimelines.length, bulkSourceCandidateCount: summary.bulkSourceCandidates.length, reconciliation: summary.reconciliation.passed ? 'passed' : 'failed' }));
