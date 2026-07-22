import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { atomicPrivateJson, loadSelfAddresses } from './identity-workflow.js';
import type { GmailDirectedRecord, GmailMessageMetadataRecord } from '../model/gmail-metadata.js';
import type { MessageDirection } from '../model/correspondent-metadata.js';

type Counts = Record<string, number>;
type UnknownReason = 'missingSender' | 'missingRecipients' | 'malformedAddressData' | 'noConfiguredSelfIdentityPresent' | 'otherOrCombined';

const conservativeAddressWarnings = new Set(['malformed-address', 'malformed-address-header', 'name-only-mailbox']);
const addressWarning = (warning: string): boolean => conservativeAddressWarnings.has(warning);
const sourceIdentity = (record: GmailMessageMetadataRecord): string => `${record.sourceArchiveId}/${record.sourceMemberId}/${String(record.sourceOrdinal)}`;
const recipients = (record: GmailMessageMetadataRecord) => [...record.to, ...record.cc, ...record.bcc];
const increment = (counts: Counts, key: string): void => { counts[key] = (counts[key] ?? 0) + 1; };
const sum = (rows: Array<{ count: number }>): number => rows.reduce((total, row) => total + row.count, 0);

function unknownReason(record: GmailDirectedRecord, self: Set<string>): UnknownReason {
  if (!record.sender) return 'missingSender';
  if (recipients(record).length === 0) return 'missingRecipients';
  if (record.warnings.some(addressWarning)) return 'malformedAddressData';
  const addresses = [record.sender, ...recipients(record)].map((mailbox) => mailbox.normalizedAddress).filter((address): address is string => address !== undefined);
  if (!addresses.some((address) => self.has(address))) return 'noConfiguredSelfIdentityPresent';
  return 'otherOrCombined';
}

export async function analyzeGmailCloseout(paths: { metadata: string; directed: string; overlap: string; identities: string; output: string }): Promise<Record<string, unknown>> {
  const metadataIdentities = new Set<string>(); let metadataRows = 0;
  const metadataLines = createInterface({ input: createReadStream(paths.metadata, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of metadataLines) {
    if (!line.trim()) continue;
    const record = JSON.parse(line) as GmailMessageMetadataRecord; const identity = sourceIdentity(record);
    if (metadataIdentities.has(identity)) throw new Error('Duplicate Gmail source identity in metadata index.');
    metadataIdentities.add(identity); metadataRows += 1;
  }

  const self = await loadSelfAddresses(paths.identities);
  const directedIdentities = new Set<string>(); const warningCounts: Counts = {}; const parseStatusCounts = { complete: 0, partial: 0, failed: 0 };
  const directionCounts: Record<MessageDirection, number> = { sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 };
  const unknownReasonCounts: Record<UnknownReason, number> = { missingSender: 0, missingRecipients: 0, malformedAddressData: 0, noConfiguredSelfIdentityPresent: 0, otherOrCombined: 0 };
  let directedRows = 0; let partialOnlyConservativeAddressWarnings = 0; let missingDate = 0; let missingMessageId = 0; let missingSender = 0; let missingRecipients = 0; let malformedOrOverlongHeaders = 0;
  const directedLines = createInterface({ input: createReadStream(paths.directed, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of directedLines) {
    if (!line.trim()) continue;
    const record = JSON.parse(line) as GmailDirectedRecord; const identity = sourceIdentity(record);
    if (directedIdentities.has(identity)) throw new Error('Duplicate Gmail source identity in directed index.');
    directedIdentities.add(identity); directedRows += 1; parseStatusCounts[record.parseStatus] += 1; directionCounts[record.direction] += 1;
    for (const warning of record.warnings) increment(warningCounts, warning);
    partialOnlyConservativeAddressWarnings += Number(record.parseStatus === 'partial' && record.warnings.length > 0 && record.warnings.every(addressWarning));
    missingDate += Number(record.recordedAt === undefined); missingMessageId += Number(record.messageId === undefined); missingSender += Number(record.sender === undefined); missingRecipients += Number(recipients(record).length === 0);
    malformedOrOverlongHeaders += Number(record.warnings.includes('malformed-header') || record.warnings.includes('malformed-or-overlong-header'));
    if (record.direction === 'unknown') unknownReasonCounts[unknownReason(record, self)] += 1;
  }

  if (metadataRows !== directedRows || metadataIdentities.size !== directedIdentities.size || [...metadataIdentities].some((identity) => !directedIdentities.has(identity))) throw new Error('Gmail metadata and directed indexes do not reconcile.');
  const statusTotal = Object.values(parseStatusCounts).reduce((total, count) => total + count, 0); const directionTotal = Object.values(directionCounts).reduce((total, count) => total + count, 0); const unknownReasonTotal = Object.values(unknownReasonCounts).reduce((total, count) => total + count, 0);
  if (statusTotal !== directedRows || directionTotal !== directedRows || unknownReasonTotal !== directionCounts.unknown) throw new Error('Gmail closeout diagnostic totals do not reconcile.');

  const overlap = JSON.parse(await readFile(paths.overlap, 'utf8')) as { exactNormalizedMessageIdMatches: number; exactMatchedRecordPairs: number; missingMessageIds: Counts; invalidMessageIds: Counts; duplicateMessageIds: Counts; collisions: Counts; overlapByRecordedYear: Array<{ year: number; count: number }>; overlapByRecordedYearMonth: Array<{ yearMonth: string; count: number }>; overlapByDirection: Array<{ gmailDirection: string; outlookDirection: string; count: number }> };
  const yearAttributedPairs = sum(overlap.overlapByRecordedYear); const monthAttributedPairs = sum(overlap.overlapByRecordedYearMonth); const directionAttributedPairs = sum(overlap.overlapByDirection);
  if (yearAttributedPairs > overlap.exactMatchedRecordPairs || monthAttributedPairs > overlap.exactMatchedRecordPairs || directionAttributedPairs !== overlap.exactMatchedRecordPairs) throw new Error('Overlap diagnostic totals do not reconcile.');

  const result = {
    version: 1,
    parseDiagnostics: {
      totalRows: directedRows,
      uniqueSourceIdentities: directedIdentities.size,
      parseStatusCounts,
      warningCounts: Object.fromEntries(Object.entries(warningCounts).sort(([left], [right]) => left.localeCompare(right))),
      partialOnlyConservativeAddressWarnings,
      missing: { date: missingDate, messageId: missingMessageId, sender: missingSender, recipients: missingRecipients },
      malformedOrOverlongHeaderRecords: malformedOrOverlongHeaders,
    },
    directionDiagnostics: { directionCounts, unknownRows: directionCounts.unknown, unknownReasonCounts },
    overlapDiagnostics: {
      exactNormalizedMessageIdMatches: overlap.exactNormalizedMessageIdMatches,
      exactMatchedRecordPairs: overlap.exactMatchedRecordPairs,
      overlapByRecordedYear: overlap.overlapByRecordedYear,
      overlapByRecordedYearMonth: overlap.overlapByRecordedYearMonth,
      overlapByDirection: overlap.overlapByDirection,
      duplicateMessageIds: overlap.duplicateMessageIds,
      collisions: overlap.collisions,
      missingMessageIds: overlap.missingMessageIds,
      invalidMessageIds: overlap.invalidMessageIds,
      unattributedByYear: overlap.exactMatchedRecordPairs - yearAttributedPairs,
      unattributedByYearMonth: overlap.exactMatchedRecordPairs - monthAttributedPairs,
    },
    reconciliation: { metadataRows, directedRows, uniqueMetadataSourceIdentities: metadataIdentities.size, uniqueDirectedSourceIdentities: directedIdentities.size, statusTotal, directionTotal, unknownReasonTotal, overlapYearAttributedPairs: yearAttributedPairs, overlapMonthAttributedPairs: monthAttributedPairs, overlapDirectionAttributedPairs: directionAttributedPairs, passed: true },
  };
  await atomicPrivateJson(paths.output, result); return result;
}
