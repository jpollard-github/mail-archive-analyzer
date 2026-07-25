import type { GmailDirectedRecord, GmailMailbox } from '../model/gmail-metadata.js';
import type { MessageCorrespondentRecord, NormalizedMailbox } from '../model/correspondent-metadata.js';
import type { MailSource } from './model.js';
import { normalizeAddress } from './paths.js';

export type DirectedRecord = MessageCorrespondentRecord | GmailDirectedRecord;
export type AnyMailbox = NormalizedMailbox | GmailMailbox;
export function observedDate(record: DirectedRecord): string | undefined {
  if ('source' in record) {
    const date = record.recordedAt;
    if (date?.year === undefined || date.month === undefined || date.day === undefined) return undefined;
    return `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
  }
  const raw = record.recordedAt?.value;
  const match = raw?.match(/^(\d{4})-(\d{2})-(\d{2})/u);
  if (!match?.[1] || !match[2] || !match[3]) return undefined;
  return `${match[1]}-${match[2]}-${match[3]}`;
}
export const observedMonth = (date: string | undefined): string | undefined => date?.slice(0, 7);
export function recordMailboxes(record: DirectedRecord): AnyMailbox[] {
  return [record.sender, ...record.to, ...record.cc, ...record.bcc]
    .filter((value): value is AnyMailbox => value !== undefined);
}
export function exactAddresses(record: DirectedRecord): Map<string, AnyMailbox[]> {
  const values = new Map<string, AnyMailbox[]>();
  for (const mailbox of recordMailboxes(record)) {
    const address = normalizeAddress(mailbox.normalizedAddress);
    if (!address) continue;
    const rows = values.get(address) ?? [];
    rows.push(mailbox);
    values.set(address, rows);
  }
  return values;
}
export function recordSource(record: DirectedRecord): MailSource {
  return 'source' in record ? 'gmail' : 'outlook';
}
export function recordContexts(record: DirectedRecord): string[] {
  return 'source' in record ? record.gmailLabels : [record.folderPath];
}
export function addCount(map: Map<string, number>, value: string): void {
  map.set(value, (map.get(value) ?? 0) + 1);
}
export function sourceFromEvidence(value: string): MailSource {
  return /gmail|google/iu.test(value) ? 'gmail' : 'outlook';
}

