import { resolve } from 'node:path';
import { createCorrespondentSourceReport } from '../lib/correspondent-source-report.js';

console.log(JSON.stringify(await createCorrespondentSourceReport(resolve('working/gmail-correspondent-summary.json'), resolve('working/gmail-outlook-correspondent-coverage.json'))));
