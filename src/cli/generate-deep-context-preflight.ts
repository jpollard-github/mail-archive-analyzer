import { generateDeepContextPreflight } from '../lib/deep-context-preflight.js';

console.log(JSON.stringify(await generateDeepContextPreflight()));
