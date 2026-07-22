import { access } from 'node:fs/promises';
import { defaultSanitizedGmailPaths, exportSanitizedGmailReview } from '../lib/gmail-sanitized-review.js';
import { defaultSanitizedPaths, exportSanitizedReview } from '../lib/sanitized-review.js';

const base = await exportSanitizedReview(defaultSanitizedPaths); let gmail: Awaited<ReturnType<typeof exportSanitizedGmailReview>> | undefined;
try { await Promise.all([access(defaultSanitizedGmailPaths.inventory), access(defaultSanitizedGmailPaths.coverage), access(defaultSanitizedGmailPaths.overlap), access(defaultSanitizedGmailPaths.diagnostics)]); gmail = await exportSanitizedGmailReview(defaultSanitizedGmailPaths); } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
console.log(JSON.stringify({ base, ...(gmail ? { gmail } : {}) }));
