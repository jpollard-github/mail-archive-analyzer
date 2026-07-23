import { resolve } from 'node:path';
import { exportSanitizedCorrespondenceArchaeology } from '../lib/correspondence-archaeology-sanitized.js';

console.log(JSON.stringify(await exportSanitizedCorrespondenceArchaeology(resolve('working/correspondence-archaeology-summary.json'))));
