import { resolve } from 'node:path';
import { normalizeCorrespondentNames } from '../lib/correspondent-unicode.js';
console.log(JSON.stringify(await normalizeCorrespondentNames(resolve('working/message-correspondents.ndjson'))));
