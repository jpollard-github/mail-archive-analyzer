import { resolve } from 'node:path';
import { createCorrespondenceArchaeologyReport } from '../lib/correspondence-archaeology-report.js';

console.log(JSON.stringify(await createCorrespondenceArchaeologyReport(resolve('working/correspondence-archaeology-enriched-summary.json'))));
