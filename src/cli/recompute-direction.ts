import { resolve } from 'node:path'; import { recomputeDirections } from '../lib/identity-workflow.js';
console.log(JSON.stringify(await recomputeDirections(resolve('working/message-correspondents-normalized.ndjson'), resolve('private-data/mail-identities.json'), resolve('working/message-correspondents-directed.ndjson'))));
