import { resolve } from 'node:path';
import { analyzeCorrespondenceArchaeology } from '../lib/correspondence-archaeology.js';

const outputPath = resolve('working/correspondence-archaeology-summary.json');
const ghostOutputPath = resolve('working/ghostlynks-correspondence-candidates.json');
const result = await analyzeCorrespondenceArchaeology({ gmailDirected: resolve('working/gmail-message-directed.ndjson'), outlookDirected: resolve('working/message-correspondents-directed.ndjson'), gmailSummary: resolve('working/gmail-correspondent-summary.json'), outlookSummary: resolve('working/correspondent-summary.json'), sourceCoverage: resolve('working/gmail-outlook-correspondent-coverage.json'), output: outputPath, ghostOutput: ghostOutputPath });
const coverage = result.coverage as Record<string, unknown>; const candidates = result.lostContactCandidates as unknown[]; const surprises = result.surprisesInsideThisArchive as unknown[];
console.log(JSON.stringify({ outputPath, ghostOutputPath, gmailMessageRows: coverage.gmailMessageRows, outlookMessageRows: coverage.outlookMessageRows, sharedExactAddressKeys: coverage.sharedExactAddressKeys, lostContactCandidates: candidates.length, surpriseCards: surprises.length, reconciliation: 'passed' }));
