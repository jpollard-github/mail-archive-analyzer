import { defaultSanitizedCorrespondentSourcePaths, exportSanitizedCorrespondentSourceReview } from '../lib/correspondent-source-sanitized.js';

console.log(JSON.stringify(await exportSanitizedCorrespondentSourceReview(defaultSanitizedCorrespondentSourcePaths)));
