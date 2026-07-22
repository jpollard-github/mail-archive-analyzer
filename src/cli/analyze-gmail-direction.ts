import { resolve } from 'node:path';
import { analyzeGmailDirection } from '../lib/gmail-direction.js';

console.log(JSON.stringify(await analyzeGmailDirection(resolve('working/gmail-message-metadata.ndjson'), resolve('private-data/mail-identities.json'))));
