import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { atomicPrivateJson, classifyDirection, loadSelfAddresses } from './identity-workflow.js';
import type { GmailDirectedRecord, GmailMailbox, GmailMessageMetadataRecord } from '../model/gmail-metadata.js';
import type { MessageDirection } from '../model/correspondent-metadata.js';

function mailboxKey(mailbox: GmailMailbox): string | undefined {
  return mailbox.normalizedAddress ?? (mailbox.name ? `name:${mailbox.name.toLocaleLowerCase('en-US')}` : undefined);
}

export async function analyzeGmailDirection(inputPath: string, identitiesPath: string, outputPath = resolve('working/gmail-message-directed.ndjson'), candidatePath = resolve('working/gmail-identity-candidates.json')): Promise<{ rows: number; directionCounts: Record<MessageDirection, number>; externalCorrespondentKeys: number; identityCandidateCount: number; outputPath: string; candidatePath: string }> {
  const self = await loadSelfAddresses(identitiesPath); await mkdir(resolve(outputPath, '..'), { recursive: true, mode: 0o700 });
  const temporary = `${outputPath}.${String(process.pid)}.tmp`; const output = createWriteStream(temporary, { encoding: 'utf8', mode: 0o600 });
  const identities = new Set<string>(); const external = new Set<string>(); const senderCandidates = new Map<string, number>(); let rows = 0;
  const counts: Record<MessageDirection, number> = { sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 };
  const lines = createInterface({ input: createReadStream(inputPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue; const record = JSON.parse(line) as GmailMessageMetadataRecord; const identity = `${record.sourceArchiveId}/${record.sourceMemberId}/${String(record.sourceOrdinal)}`;
    if (identities.has(identity)) throw new Error('Duplicate Gmail source identity detected.'); identities.add(identity);
    const direction = classifyDirection(record, self); const correspondentKeys = [...new Set([...(record.sender ? [record.sender] : []), ...record.to, ...record.cc, ...record.bcc].map(mailboxKey).filter((key): key is string => key !== undefined && !self.has(key)))].sort();
    correspondentKeys.forEach((key) => external.add(key)); const senderAddress = record.sender?.normalizedAddress;
    if (senderAddress && !self.has(senderAddress)) senderCandidates.set(senderAddress, (senderCandidates.get(senderAddress) ?? 0) + 1);
    const directed: GmailDirectedRecord = { ...record, direction, correspondentKeys }; output.write(`${JSON.stringify(directed)}\n`); counts[direction] += 1; rows += 1;
  }
  await new Promise<void>((accept, reject) => { output.end(accept); output.on('error', reject); });
  if (identities.size !== rows || Object.values(counts).reduce((sum, count) => sum + count, 0) !== rows) throw new Error('Gmail direction totals do not reconcile.'); await rename(temporary, outputPath);
  const candidates = [...senderCandidates].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map(([address, senderCount], index) => ({ maskedId: `Gmail-Identity-${String(index + 1).padStart(3, '0')}`, address, senderCount, selected: false }));
  await atomicPrivateJson(candidatePath, { version: 1, note: 'Private review candidates only; no address is selected automatically.', candidates });
  return { rows, directionCounts: counts, externalCorrespondentKeys: external.size, identityCandidateCount: candidates.length, outputPath, candidatePath };
}
