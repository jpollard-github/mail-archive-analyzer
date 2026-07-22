import { resolve } from 'node:path';
import { createGmailCoverageReport } from '../lib/gmail-coverage-report.js';

console.log(JSON.stringify(await createGmailCoverageReport(resolve('working/gmail-coverage-summary.json'))));
