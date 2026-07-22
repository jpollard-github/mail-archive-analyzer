import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseSourceDateParts } from './source-date-parts.js';
import type { CorrespondentTimeline, MessageCorrespondentRecord, MessageDirection, NormalizedMailbox } from '../model/correspondent-metadata.js';

type Accumulator = { total: number; directions: Record<MessageDirection, number>; months: Map<number, number>; folders: Set<string>; names: Map<string, number>; addresses: Set<string>; domains: Set<string> };
type AliasCandidate = { reason: string; keys: string[] };

const DIRECTIONS: MessageDirection[] = ['sent', 'received', 'self', 'mixed', 'unknown'];
const monthIndex = (year: number, month: number): number => year * 12 + month - 1;
const monthKey = (index: number): string => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

function parseRecord(line: string, lineNumber: number): MessageCorrespondentRecord {
  let value: unknown;
  try { value = JSON.parse(line) as unknown; } catch { throw new Error(`Invalid correspondent NDJSON at line ${String(lineNumber)}.`); }
  if (typeof value !== 'object' || value === null || !('sourceEntryPath' in value) || typeof value.sourceEntryPath !== 'string' ||
      !('folderPath' in value) || typeof value.folderPath !== 'string' || !('correspondentKeys' in value) || !Array.isArray(value.correspondentKeys) ||
      !('direction' in value) || !DIRECTIONS.includes(value.direction as MessageDirection) || !('parseStatus' in value)) {
    throw new Error(`Invalid correspondent record at line ${String(lineNumber)}.`);
  }
  return value as MessageCorrespondentRecord;
}

function mailboxes(record: MessageCorrespondentRecord): NormalizedMailbox[] {
  return [...(record.sender === undefined ? [] : [record.sender]), ...record.to, ...record.cc, ...record.bcc];
}

function keyFor(mailbox: NormalizedMailbox): string | undefined {
  if (mailbox.normalizedAddress) return mailbox.normalizedAddress;
  if (mailbox.name?.trim()) return `name:${mailbox.name.trim().toLocaleLowerCase('en-US')}`;
  return undefined;
}

function stableMask(key: string): string {
  return `Contact-${createHash('sha256').update(key).digest('hex').slice(0, 10)}`;
}

export async function summarizeCorrespondents(inputPath: string): Promise<{ summary: Record<string, unknown>; aliasReview: Record<string, unknown>; identityCandidates: Record<string, unknown> }> {
  const accumulators = new Map<string, Accumulator>();
  const sourcePaths = new Set<string>();
  const statuses = { complete: 0, partial: 0, failed: 0 };
  const directionCounts: Record<MessageDirection, number> = { sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 };
  const monthlySets = new Map<number, Set<string>>();
  const yearSets = new Map<number, Set<string>>();
  const monthlyOccurrences = new Map<number, number>();
  const yearlyOccurrences = new Map<number, number>();
  const senderAddressCounts = new Map<string, number>();
  const messageIds = new Set<string>();
  const duplicateMessageIds = new Set<string>();
  let messageIdRecords = 0;
  let total = 0; let senders = 0; let recipients = 0; let withCorrespondents = 0; let withoutCorrespondents = 0; let lineNumber = 0; let correspondentAppearances = 0; let datedCorrespondentAppearances = 0;

  const lines = createInterface({ input: createReadStream(inputPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    lineNumber += 1;
    if (!line.trim()) continue;
    const record = parseRecord(line, lineNumber);
    if (sourcePaths.has(record.sourceEntryPath)) throw new Error('Duplicate source entry paths detected.');
    sourcePaths.add(record.sourceEntryPath);
    total += 1; statuses[record.parseStatus] += 1; directionCounts[record.direction] += 1;
    if (record.messageId) { messageIdRecords += 1; if (messageIds.has(record.messageId)) duplicateMessageIds.add(record.messageId); messageIds.add(record.messageId); }
    senders += Number(record.sender !== undefined);
    recipients += Number(record.to.length + record.cc.length + record.bcc.length > 0);
    const recordKeys = [...new Set(record.correspondentKeys)].sort(compareText);
    correspondentAppearances += recordKeys.length;
    withCorrespondents += Number(recordKeys.length > 0); withoutCorrespondents += Number(recordKeys.length === 0);
    let observedMonth: number | undefined;
    if (record.recordedAt) {
      const parts = parseSourceDateParts(record.recordedAt);
      if (parts) observedMonth = monthIndex(parts.year, parts.month);
    }
    const mailboxByKey = new Map<string, NormalizedMailbox>();
    for (const mailbox of mailboxes(record)) {
      const key = keyFor(mailbox);
      if (key && !mailboxByKey.has(key)) mailboxByKey.set(key, mailbox);
    }
    if (record.sender?.normalizedAddress) senderAddressCounts.set(record.sender.normalizedAddress, (senderAddressCounts.get(record.sender.normalizedAddress) ?? 0) + 1);
    for (const key of recordKeys) {
      const emptyAccumulator: Accumulator = { total: 0, directions: { sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 }, months: new Map<number, number>(), folders: new Set<string>(), names: new Map<string, number>(), addresses: new Set<string>(), domains: new Set<string>() };
      const accumulator = accumulators.get(key) ?? emptyAccumulator;
      accumulator.total += 1; accumulator.directions[record.direction] += 1; accumulator.folders.add(record.folderPath);
      if (observedMonth !== undefined) {
        datedCorrespondentAppearances += 1;
        accumulator.months.set(observedMonth, (accumulator.months.get(observedMonth) ?? 0) + 1);
        const monthSet = monthlySets.get(observedMonth) ?? new Set<string>(); monthSet.add(key); monthlySets.set(observedMonth, monthSet);
        const year = Math.floor(observedMonth / 12); const yearSet = yearSets.get(year) ?? new Set<string>(); yearSet.add(key); yearSets.set(year, yearSet);
        monthlyOccurrences.set(observedMonth, (monthlyOccurrences.get(observedMonth) ?? 0) + 1);
        yearlyOccurrences.set(year, (yearlyOccurrences.get(year) ?? 0) + 1);
      }
      const mailbox = mailboxByKey.get(key);
      if (mailbox?.name) accumulator.names.set(mailbox.name, (accumulator.names.get(mailbox.name) ?? 0) + 1);
      if (mailbox?.normalizedAddress) accumulator.addresses.add(mailbox.normalizedAddress);
      if (mailbox?.domain) accumulator.domains.add(mailbox.domain);
      accumulators.set(key, accumulator);
    }
  }
  if (statuses.complete + statuses.partial + statuses.failed !== total || Object.values(directionCounts).reduce((sum, count) => sum + count, 0) !== total || sourcePaths.size !== total) throw new Error('Correspondent totals do not reconcile.');

  const timelines: CorrespondentTimeline[] = [...accumulators.entries()].map(([key, value]) => {
    const months = [...value.months.keys()].sort((a, b) => a - b); let gap = 0; let revivals = 0;
    for (let index = 1; index < months.length; index += 1) { const currentGap = (months[index] ?? 0) - (months[index - 1] ?? 0) - 1; gap = Math.max(gap, currentGap); if (currentGap >= 12) revivals += 1; }
    const peak = [...value.months.entries()].sort(([ma, ca], [mb, cb]) => cb - ca || ma - mb)[0];
    const label = [...value.names.entries()].sort(([na, ca], [nb, cb]) => cb - ca || compareText(na, nb))[0]?.[0] ?? [...value.addresses][0] ?? key.replace(/^name:/, '');
    const confidence: 'address' | 'name-only' = key.startsWith('name:') ? 'name-only' : 'address';
    const known = value.directions.sent + value.directions.received + value.directions.self + value.directions.mixed;
    const reasons: string[] = [];
    if (value.total >= 100 && known >= value.total * 0.9 && (value.directions.sent === 0 || value.directions.received === 0)) reasons.push('high-volume-one-way-direction');
    if (value.total >= 50 && months.length <= 3) reasons.push('high-volume-few-active-months');
    if (value.directions.received >= 20 && value.directions.sent === 0 && known > 0) reasons.push('no-observed-sent-direction');
    return { key, displayLabel: label, maskedIdentifier: stableMask(key), confidence, totalMessages: value.total,
      sentCount: value.directions.sent, receivedCount: value.directions.received, selfCount: value.directions.self, mixedCount: value.directions.mixed, unknownDirectionCount: value.directions.unknown,
      ...(months[0] === undefined ? {} : { firstObservedYearMonth: monthKey(months[0]) }), ...(months.at(-1) === undefined ? {} : { lastObservedYearMonth: monthKey(months.at(-1) ?? 0) }),
      activeMonthCount: months.length, activeYearCount: new Set(months.map((month) => Math.floor(month / 12))).size,
      observedSpanMonths: months.length ? (months.at(-1) ?? 0) - (months[0] ?? 0) + 1 : 0, ...(peak ? { peakYearMonth: monthKey(peak[0]) } : {}), peakMonthCount: peak?.[1] ?? 0,
      longestInactivityGapMonths: gap, revivalCount: revivals, foldersObservedCount: value.folders.size, multipleDisplayNameVariants: value.names.size > 1,
      bulkSourceCandidate: reasons.length > 0, bulkSourceReasons: reasons };
  }).sort((a, b) => compareText(a.key, b.key));

  const firstByYear = new Map<number, number>(); const lastByYear = new Map<number, number>();
  for (const row of timelines) { if (row.firstObservedYearMonth) { const year = Number(row.firstObservedYearMonth.slice(0, 4)); firstByYear.set(year, (firstByYear.get(year) ?? 0) + 1); } if (row.lastObservedYearMonth) { const year = Number(row.lastObservedYearMonth.slice(0, 4)); lastByYear.set(year, (lastByYear.get(year) ?? 0) + 1); } }
  const yearly = [...yearSets.entries()].sort(([a], [b]) => a - b).map(([year, keys]) => ({ year, uniqueActiveCorrespondents: keys.size, correspondentOccurrences: yearlyOccurrences.get(year) ?? 0, firstObservedCorrespondents: firstByYear.get(year) ?? 0, lastObservedCorrespondents: lastByYear.get(year) ?? 0,
    topCorrespondents: [...keys].map((key) => ({ row: timelines.find((item) => item.key === key), messageCount: [...(accumulators.get(key)?.months ?? [])].filter(([month]) => Math.floor(month / 12) === year).reduce((sum, [, count]) => sum + count, 0) })).filter((value): value is { row: CorrespondentTimeline; messageCount: number } => value.row !== undefined).sort((a, b) => b.messageCount - a.messageCount || compareText(a.row.key, b.row.key)).slice(0, 10).map(({ row, messageCount }) => ({ key: row.key, maskedIdentifier: row.maskedIdentifier, messageCount })) }));
  const domains = new Map<string, Set<string>>(); for (const [key, value] of accumulators) for (const domain of value.domains) { const keys = domains.get(domain) ?? new Set<string>(); keys.add(key); domains.set(domain, keys); }
  const summary = { coverage: { totalMessageRows: total, recordsWithSender: senders, recordsWithRecipients: recipients, recordsWithOneOrMoreCorrespondents: withCorrespondents, recordsWithoutUsableCorrespondents: withoutCorrespondents,
      directionCounts, recordsWithMessageId: messageIdRecords, uniqueMessageIdValues: messageIds.size, duplicateMessageIdValues: duplicateMessageIds.size, uniqueNormalizedAddressKeys: timelines.filter((row) => row.confidence === 'address').length, uniqueLowConfidenceNameOnlyKeys: timelines.filter((row) => row.confidence === 'name-only').length, metadataStatuses: statuses },
    correspondentTimelines: timelines, changeOverTime: { byYear: yearly, monthlyUniqueCorrespondentCounts: [...monthlySets].sort(([a], [b]) => a - b).map(([month, keys]) => ({ yearMonth: monthKey(month), correspondentCount: keys.size, correspondentOccurrences: monthlyOccurrences.get(month) ?? 0 })),
      topCorrespondentYearCombinations: yearly.flatMap((year) => year.topCorrespondents.map((row) => ({ year: year.year, ...row }))).sort((a, b) => b.messageCount - a.messageCount || a.year - b.year || compareText(a.key, b.key)).slice(0, 50),
      longestObservedSpans: [...timelines].sort((a, b) => b.observedSpanMonths - a.observedSpanMonths || compareText(a.key, b.key)).slice(0, 50),
      mostRevivals: [...timelines].filter((row) => row.revivalCount > 0).sort((a, b) => b.revivalCount - a.revivalCount || compareText(a.key, b.key)).slice(0, 50),
      activeAtLeastFiveYears: timelines.filter((row) => row.activeYearCount >= 5).sort((a, b) => b.activeYearCount - a.activeYearCount || compareText(a.key, b.key)) },
    bulkSourceCandidates: timelines.filter((row) => row.bulkSourceCandidate), domainGroups: [...domains].sort(([a], [b]) => compareText(a, b)).map(([domain, keys]) => ({ domain, correspondentCount: keys.size })),
    reconciliation: { uniqueSourceEntryPaths: sourcePaths.size, duplicateSourceEntryPaths: 0, metadataStatusTotal: Object.values(statuses).reduce((sum, count) => sum + count, 0), directionTotal: Object.values(directionCounts).reduce((sum, count) => sum + count, 0), correspondentAppearances, timelineMessageTotal: timelines.reduce((sum, row) => sum + row.totalMessages, 0), datedCorrespondentAppearances, monthlyOccurrenceTotal: [...monthlyOccurrences.values()].reduce((sum, count) => sum + count, 0), yearlyOccurrenceTotal: [...yearlyOccurrences.values()].reduce((sum, count) => sum + count, 0), passed: timelines.reduce((sum, row) => sum + row.totalMessages, 0) === correspondentAppearances && [...monthlyOccurrences.values()].reduce((sum, count) => sum + count, 0) === datedCorrespondentAppearances && [...yearlyOccurrences.values()].reduce((sum, count) => sum + count, 0) === datedCorrespondentAppearances } };
  if (!summary.reconciliation.passed) throw new Error('Correspondent aggregate reconstruction failed.');

  const nameGroups = new Map<string, Set<string>>(); for (const row of timelines) { const normalizedName = row.displayLabel.trim().toLocaleLowerCase('en-US'); if (normalizedName && row.confidence === 'address') { const keys = nameGroups.get(normalizedName) ?? new Set<string>(); keys.add(row.key); nameGroups.set(normalizedName, keys); } }
  const aliasCandidates: AliasCandidate[] = [...nameGroups.values()].filter((keys) => keys.size > 1).map((keys) => ({ reason: 'same-normalized-display-name', keys: [...keys].sort(compareText) }));
  for (const row of timelines.filter((item) => item.multipleDisplayNameVariants)) aliasCandidates.push({ reason: 'same-address-multiple-display-names', keys: [row.key] });
  aliasCandidates.sort((a, b) => compareText(`${a.reason}:${a.keys.join('|')}`, `${b.reason}:${b.keys.join('|')}`));
  const aliasReview = { version: 1, automaticMergesApplied: false, candidates: aliasCandidates };
  const identityCandidates = { version: 1, acceptedIdentities: [], note: 'Candidates only; frequency does not establish ownership.', candidates: [...senderAddressCounts].sort(([a, ca], [b, cb]) => cb - ca || compareText(a, b)).map(([address, senderCount]) => ({ address, senderCount })) };
  return { summary, aliasReview, identityCandidates };
}

async function atomicPrivateJson(path: string, value: unknown): Promise<void> { const directory = resolve(path, '..'); await mkdir(directory, { recursive: true, mode: 0o700 }); const temporary = `${path}.${String(process.pid)}.tmp`; await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); await rename(temporary, path); }

export async function writeCorrespondentOutputs(result: Awaited<ReturnType<typeof summarizeCorrespondents>>, summaryPath = resolve('working/correspondent-summary.json'), aliasPath = resolve('working/correspondent-alias-review.json'), identityPath = resolve('working/identity-candidates.json')): Promise<void> {
  await atomicPrivateJson(summaryPath, result.summary); await atomicPrivateJson(aliasPath, result.aliasReview); await atomicPrivateJson(identityPath, result.identityCandidates);
}
