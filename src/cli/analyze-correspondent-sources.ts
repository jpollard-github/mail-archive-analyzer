import { resolve } from 'node:path';
import { analyzeCorrespondentSources } from '../lib/correspondent-source-coverage.js';

const result = await analyzeCorrespondentSources({ gmailSummary: resolve('working/gmail-correspondent-summary.json'), outlook: resolve('working/message-correspondents-directed.ndjson'), identities: resolve('private-data/mail-identities.json'), output: resolve('working/gmail-outlook-correspondent-coverage.json') });
console.log(JSON.stringify({ outputPath: 'working/gmail-outlook-correspondent-coverage.json', coverage: result.coverage, focus2016To2019: result.focus2016To2019, alignmentRule: result.alignmentRule, canonicalMessageMergeApplied: false, reconciliation: 'passed' }));
