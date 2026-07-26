import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, link, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, gzipSync } from 'node:zlib';
import type { MessageDirection } from '../model/correspondent-metadata.js';

const ADDRESS = /^[^\s<>@]+@[^\s<>@]+$/u;
export type PersonResolutionPaths = {
  workingRoot: string;
  deepRoot: string;
  resolutionRoot: string;
  runState: string;
  closeoutCompleted: string;
  closeoutCompletedReport: string;
  identities: string;
  legacyPersonMap: string;
  outlookDirected: string;
  gmailDirected: string;
  outlookContacts: string;
  gmailContacts: string;
  identityEvidence: string;
  identityEvidenceReview: string;
  archaeologyEnriched: string;
  aliasReview: string;
  selfIdentityDelta: string;
  mailboxEntities: string;
  mailboxSummary: string;
  candidates: string;
  candidateEvidence: string;
  candidateInflationAudit: string;
  displayNameAliasSignals: string;
  displayNameAliasSignalsReport: string;
  reconciliation: string;
  reviewReport: string;
  atlasPreview: string;
  atlasReport: string;
  decisions: string;
  decisionMetadata: string;
  supersededDecisionsRoot: string;
  mailboxFirstCompleted: string;
  mailboxFirstCompletedReport: string;
  acceptedPersonMap: string;
};

export const defaultPersonResolutionPaths = (): PersonResolutionPaths => {
  const workingRoot = resolve('working');
  const deepRoot = join(workingRoot, 'deep-context');
  const resolutionRoot = join(deepRoot, 'person-resolution');
  return {
    workingRoot,
    deepRoot,
    resolutionRoot,
    runState: join(deepRoot, 'run-state.json'),
    closeoutCompleted: join(deepRoot, 'integrity-closeout.completed.json'),
    closeoutCompletedReport: join(deepRoot, 'integrity-closeout-completed-report.html'),
    identities: resolve('private-data/mail-identities.json'),
    legacyPersonMap: resolve('private-data/person-email-map.json'),
    outlookDirected: join(workingRoot, 'message-correspondents-directed.ndjson'),
    gmailDirected: join(workingRoot, 'gmail-message-directed.ndjson'),
    outlookContacts: join(deepRoot, 'outlook/contacts.ndjson.gz'),
    gmailContacts: join(deepRoot, 'gmail/contacts.ndjson.gz'),
    identityEvidence: join(deepRoot, 'identity-evidence.ndjson.gz'),
    identityEvidenceReview: join(deepRoot, 'identity-evidence-review.json'),
    archaeologyEnriched: join(workingRoot, 'correspondence-archaeology-enriched-summary.json'),
    aliasReview: join(workingRoot, 'correspondent-alias-review.json'),
    selfIdentityDelta: join(deepRoot, 'phase5b-self-identity-delta.json'),
    mailboxEntities: join(resolutionRoot, 'mailbox-entities.ndjson.gz'),
    mailboxSummary: join(resolutionRoot, 'mailbox-entity-summary.json'),
    candidates: join(resolutionRoot, 'person-resolution-candidates.json'),
    candidateEvidence: join(resolutionRoot, 'person-resolution-candidate-evidence.ndjson.gz'),
    candidateInflationAudit: join(resolutionRoot, 'candidate-inflation-audit.json'),
    displayNameAliasSignals: join(resolutionRoot, 'display-name-alias-signals.json'),
    displayNameAliasSignalsReport: join(resolutionRoot, 'display-name-alias-signals-report.html'),
    reconciliation: join(resolutionRoot, 'person-resolution-reconciliation.json'),
    reviewReport: join(resolutionRoot, 'person-resolution-review-report.html'),
    atlasPreview: join(deepRoot, 'correspondent-atlas-preview.json'),
    atlasReport: join(deepRoot, 'correspondent-atlas-preview-report.html'),
    decisions: join(resolutionRoot, 'person-resolution.decisions.json'),
    decisionMetadata: join(resolutionRoot, 'person-resolution-decision-template-metadata.json'),
    supersededDecisionsRoot: join(resolutionRoot, 'superseded'),
    mailboxFirstCompleted: join(resolutionRoot, 'phase5b-mailbox-first.completed.json'),
    mailboxFirstCompletedReport: join(resolutionRoot, 'phase5b-mailbox-first-completed-report.html'),
    acceptedPersonMap: join(resolutionRoot, 'accepted-person-map.json'),
  };
};

export const directionCounts = (): Record<MessageDirection, number> => ({
  sent: 0,
  received: 0,
  self: 0,
  mixed: 0,
  unknown: 0,
});
export const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
export const sortedUnique = (values: string[]): string[] => [...new Set(values)].sort(compareText);
export const normalizeAddress = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = value.normalize('NFC').trim().toLocaleLowerCase('en-US');
  return ADDRESS.test(normalized) ? normalized : undefined;
};
export const mailboxId = (address: string): string =>
  `Mailbox-${createHash('sha256').update(`mailbox:${address}`).digest('hex').slice(0, 16)}`;
export const candidateId = (members: [string, string]): string =>
  `Candidate-${createHash('sha256').update(`person-candidate:${members.join(':')}`).digest('hex').slice(0, 16)}`;
export const sha256Buffer = (value: Buffer): string => createHash('sha256').update(value).digest('hex');
export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
export async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}
export async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}
export async function atomicPrivateText(path: string, value: string): Promise<void> {
  await privateDirectory(dirname(path));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, value, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}
export async function atomicPrivateJson(path: string, value: unknown): Promise<void> {
  await atomicPrivateText(path, `${JSON.stringify(value, null, 2)}\n`);
}
export async function atomicPrivateGzipRows(path: string, rows: unknown[]): Promise<void> {
  const text = rows.length === 0 ? '' : `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  await privateDirectory(dirname(path));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, gzipSync(Buffer.from(text, 'utf8'), { level: 9 }), { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}
export async function atomicPrivateJsonNoReplace(path: string, value: unknown): Promise<void> {
  await privateDirectory(dirname(path));
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    await link(temporary, path);
    await chmod(path, 0o600);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}
export async function readNdjson<T>(path: string, compressed = false): Promise<T[]> {
  const input = compressed ? createReadStream(path).pipe(createGunzip()) : createReadStream(path);
  const lines = createInterface({ input, crlfDelay: Infinity });
  const rows: T[] = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      throw new Error('derived-record-parse-failed');
    }
  }
  return rows;
}
export const minDate = (left: string | undefined, right: string | undefined): string | undefined =>
  left === undefined ? right : right === undefined ? left : left < right ? left : right;
export const maxDate = (left: string | undefined, right: string | undefined): string | undefined =>
  left === undefined ? right : right === undefined ? left : left > right ? left : right;
