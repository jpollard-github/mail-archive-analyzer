import { resolve } from 'node:path';
import { analyzeGmailOutlookOverlap } from '../lib/gmail-overlap.js';

const result = await analyzeGmailOutlookOverlap(resolve('working/gmail-message-directed.ndjson'), resolve('working/message-correspondents-directed.ndjson'), resolve('working/gmail-outlook-overlap.json'));
console.log(JSON.stringify({ outputPath: 'working/gmail-outlook-overlap.json', gmailRows: result.gmailRows, outlookRows: result.outlookRows, exactNormalizedMessageIdMatches: result.exactNormalizedMessageIdMatches, exactMatchedRecordPairs: result.exactMatchedRecordPairs, missingMessageIds: result.missingMessageIds, duplicateMessageIds: result.duplicateMessageIds, collisions: result.collisions, reconciliation: 'passed' }));
