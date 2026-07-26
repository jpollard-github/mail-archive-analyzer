import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { MessageCorrespondentRecord, MessageDirection, NormalizedMailbox } from '../model/correspondent-metadata.js';

const ADDRESS = /^[^\s<>@]+@[^\s<>@]+$/;
export type IdentityReview = { version: number; instructions: string; candidates: Array<{ maskedId: string; address: string; senderCount: number; recipientCount: number; totalAppearances: number; firstObservedYear?: number; lastObservedYear?: number; selected: boolean; label: string }> };

export async function prepareIdentityReview(candidatePath: string, outputPath: string, correspondentPath?: string): Promise<{ candidates: number; selected: number; outputPath: string }> {
  const source = JSON.parse(await readFile(candidatePath, 'utf8')) as { candidates: Array<{ address: string; senderCount: number }> };
  const evidence = new Map(source.candidates.map((candidate) => [candidate.address.trim().toLocaleLowerCase('en-US'), { senderCount: 0, recipientCount: 0, totalAppearances: 0, years: new Set<number>() }]));
  if (correspondentPath) {
    const lines = createInterface({ input: createReadStream(correspondentPath, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      const record = JSON.parse(line) as MessageCorrespondentRecord;
      const sender = record.sender?.normalizedAddress;
      const recipients = new Set([...record.to, ...record.cc, ...record.bcc].map((mailbox) => mailbox.normalizedAddress).filter((address): address is string => address !== undefined));
      const appearing = new Set<string>([...(sender ? [sender] : []), ...recipients]);
      for (const address of appearing) {
        const item = evidence.get(address); if (!item) continue;
        item.senderCount += Number(sender === address); item.recipientCount += Number(recipients.has(address)); item.totalAppearances += 1;
        if (record.recordedAt?.year !== undefined) item.years.add(record.recordedAt.year);
      }
    }
  }
  const candidates = source.candidates.map((candidate) => {
    const address = candidate.address.trim().toLocaleLowerCase('en-US'); const item = evidence.get(address); const years = [...(item?.years ?? [])].sort((a, b) => a - b);
    return { address, senderCount: correspondentPath ? (item?.senderCount ?? 0) : candidate.senderCount, recipientCount: item?.recipientCount ?? 0, totalAppearances: correspondentPath ? (item?.totalAppearances ?? 0) : candidate.senderCount, ...(years[0] === undefined ? {} : { firstObservedYear: years[0], lastObservedYear: years[years.length - 1] as number }), selected: false, label: '' };
  }).sort((a, b) => b.senderCount - a.senderCount || b.totalAppearances - a.totalAppearances || a.address.localeCompare(b.address));
  const review: IdentityReview = { version: 1, instructions: 'Set selected to true only for addresses that belong to the archive owner.', candidates: candidates.map((candidate, index) => ({ maskedId: `Identity-${String(index + 1).padStart(3, '0')}`, ...candidate })) };
  await atomicPrivateJson(outputPath, review); return { candidates: review.candidates.length, selected: 0, outputPath };
}

export function validateIdentityReview(review: IdentityReview): Array<{ address: string; label: string }> {
  if (review.version !== 1 || !Array.isArray(review.candidates)) throw new Error('Invalid identity review format.');
  const selected = review.candidates.filter((candidate) => candidate.selected);
  if (selected.length === 0) throw new Error('At least one identity must be explicitly selected.');
  const seen = new Set<string>();
  return selected.map((candidate) => { const address = candidate.address.trim().toLocaleLowerCase('en-US'); if (!ADDRESS.test(address)) throw new Error('Selected identity contains an invalid address.'); if (seen.has(address)) throw new Error('Selected identity addresses must be unique.'); seen.add(address); return { address, label: candidate.label.trim() }; });
}

export async function applyIdentityReview(reviewPath: string, outputPath: string, replace = false): Promise<{ identities: number; outputPath: string }> {
  if (!replace) { try { await access(outputPath, constants.F_OK); throw new Error('Identity configuration already exists; use --replace to overwrite it.'); } catch (error) { if (error instanceof Error && !('code' in error && error.code === 'ENOENT')) throw error; } }
  const review = JSON.parse(await readFile(reviewPath, 'utf8')) as IdentityReview; const selected = validateIdentityReview(review);
  await atomicPrivateJson(outputPath, { version: 1, identities: selected.map((item, index) => ({ label: item.label || `Mailbox ${String(index + 1)}`, addresses: [item.address], aliases: [] })) });
  return { identities: selected.length, outputPath };
}

export async function loadSelfAddresses(path: string): Promise<Set<string>> { const value = JSON.parse(await readFile(path, 'utf8')) as { identities: Array<{ addresses?: string[]; aliases?: string[] }> }; const result = new Set<string>(); for (const identity of value.identities) for (const raw of [...(identity.addresses ?? []), ...(identity.aliases ?? [])]) { const address = raw.trim().toLocaleLowerCase('en-US'); if (!ADDRESS.test(address) || result.has(address)) throw new Error('Identity configuration contains invalid or duplicate addresses.'); result.add(address); } if (!result.size) throw new Error('Identity configuration contains no addresses.'); return result; }

const normalized = (mailbox: NormalizedMailbox | undefined): string | undefined => mailbox?.normalizedAddress;
export function classifyDirection(record: Pick<MessageCorrespondentRecord, 'sender' | 'to' | 'cc' | 'bcc'>, self: Set<string>): MessageDirection {
  const sender = normalized(record.sender); const recipients = [...record.to, ...record.cc, ...record.bcc].map((mailbox) => normalized(mailbox)).filter((address): address is string => address !== undefined);
  const senderSelf = sender !== undefined && self.has(sender); const selfRecipients = recipients.filter((address) => self.has(address)); const external = recipients.filter((address) => !self.has(address));
  if (senderSelf && external.length) return selfRecipients.length ? 'mixed' : 'sent';
  if (sender && !senderSelf && selfRecipients.length) return external.length ? 'mixed' : 'received';
  if (senderSelf && recipients.length && !external.length) return 'self';
  return 'unknown';
}

export async function recomputeDirections(inputPath: string, identitiesPath: string, outputPath: string): Promise<{ rows: number; directionCounts: Record<MessageDirection, number>; externalCorrespondentKeys: number; outputPath: string }> {
  const self = await loadSelfAddresses(identitiesPath); await mkdir(resolve(outputPath, '..'), { recursive: true, mode: 0o700 }); const temporary = `${outputPath}.${String(process.pid)}.tmp`; const output = createWriteStream(temporary, { encoding: 'utf8', mode: 0o600 }); const paths = new Set<string>(); const keys = new Set<string>(); let rows = 0; const counts: Record<MessageDirection, number> = { sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 };
  const lines = createInterface({ input: createReadStream(inputPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) { if (!line.trim()) continue; const record = JSON.parse(line) as MessageCorrespondentRecord; if (paths.has(record.sourceEntryPath)) throw new Error('Duplicate source identity detected.'); paths.add(record.sourceEntryPath); const direction = classifyDirection(record, self); const correspondentKeys = record.correspondentKeys.filter((key) => !self.has(key)); correspondentKeys.forEach((key) => keys.add(key)); output.write(`${JSON.stringify({ ...record, direction, correspondentKeys })}\n`); counts[direction] += 1; rows += 1; }
  await new Promise<void>((accept, reject) => { output.end(accept); output.on('error', reject); }); if (paths.size !== rows || Object.values(counts).reduce((sum, count) => sum + count, 0) !== rows) throw new Error('Direction totals do not reconcile.'); await rename(temporary, outputPath); return { rows, directionCounts: counts, externalCorrespondentKeys: keys.size, outputPath };
}

export async function atomicPrivateJson(path: string, value: unknown): Promise<void> { await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 }); const temporary = `${path}.${String(process.pid)}.tmp`; await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); await rename(temporary, path); }
