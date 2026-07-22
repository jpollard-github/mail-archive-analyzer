import { resolve } from 'node:path'; import { applyIdentityReview } from '../lib/identity-workflow.js';
console.log(JSON.stringify(await applyIdentityReview(resolve('working/mail-identities.review.json'), resolve('private-data/mail-identities.json'), process.argv.includes('--replace'))));
