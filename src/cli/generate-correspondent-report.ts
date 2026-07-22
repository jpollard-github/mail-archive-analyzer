import { resolve } from 'node:path';
import { createCorrespondentReport } from '../lib/correspondent-report.js';

console.log(JSON.stringify(await createCorrespondentReport(resolve('working/correspondent-summary.json'), resolve('working/activity-summary.json'))));
