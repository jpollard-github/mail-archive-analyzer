import { resolve } from 'node:path'; import { prepareIdentityReview } from '../lib/identity-workflow.js';
console.log(JSON.stringify(await prepareIdentityReview(resolve('working/identity-candidates.json'), resolve('working/mail-identities.review.json'), resolve('working/message-correspondents-normalized.ndjson'))));
