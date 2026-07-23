import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { atomicPrivateJson, loadSelfAddresses } from './identity-workflow.js';
import { stableMailboxMask } from './gmail-correspondent-summary.js';
import { parseSourceDateParts } from './source-date-parts.js';
import type { ExactAddressSourceRow, GmailCorrespondentTimeline, SourceCorrespondentMetrics, SourceDirectionCounts } from '../model/correspondent-source.js';
import type { MessageCorrespondentRecord, MessageDirection, NormalizedMailbox } from '../model/correspondent-metadata.js';

type SourceAccumulator = { total: number; directions: SourceDirectionCounts; months: Map<string, number>; names: Map<string, number> };
const ADDRESS = /^[^\s<>@]+@[^\s<>@]+$/u;
const DIRECTIONS: MessageDirection[] = ['sent', 'received', 'self', 'mixed', 'unknown'];
const counts = (): SourceDirectionCounts => ({ sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 });
const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const normalizedAddress = (key: string): string | undefined => { const value = key.trim().toLocaleLowerCase('en-US'); return ADDRESS.test(value) ? value : undefined; };
const mailboxes = (record: MessageCorrespondentRecord): NormalizedMailbox[] => [...(record.sender ? [record.sender] : []), ...record.to, ...record.cc, ...record.bcc];
const metrics = (total: number, directions: SourceDirectionCounts, months: string[]): SourceCorrespondentMetrics => { const first = months[0]; const last = months.at(-1); return { messageCount: total, directionCounts: directions, ...(first === undefined ? {} : { firstObservedYearMonth: first }), ...(last === undefined ? {} : { lastObservedYearMonth: last }), activeMonthCount: months.length, activeYearCount: new Set(months.map((month) => month.slice(0, 4))).size }; };
const emptyMetrics = (): SourceCorrespondentMetrics => metrics(0, counts(), []);

function bestName(names: Map<string, number>, fallback: string): string {
  return [...names].sort(([leftName, leftCount], [rightName, rightCount]) => rightCount - leftCount || compareText(leftName, rightName))[0]?.[0] ?? fallback;
}

export async function analyzeCorrespondentSources(paths: { gmailSummary: string; outlook: string; identities: string; output?: string }): Promise<Record<string, unknown>> {
  const gmailSummary = JSON.parse(await readFile(paths.gmailSummary, 'utf8')) as { correspondentTimelines: GmailCorrespondentTimeline[]; coverage: Record<string, unknown> };
  const self = await loadSelfAddresses(paths.identities); const gmailExact = new Map<string, GmailCorrespondentTimeline>(); const gmailNameOnly = new Set<string>();
  for (const row of gmailSummary.correspondentTimelines) {
    if (row.confidence === 'name-only') { gmailNameOnly.add(`gmail:${row.key}`); continue; }
    const address = normalizedAddress(row.key); if (!address) throw new Error('Gmail exact-address timeline contains an invalid normalized address.'); if (self.has(address)) throw new Error('Gmail directed index retains a configured self identity.'); if (gmailExact.has(address)) throw new Error('Duplicate normalized Gmail address timeline.'); gmailExact.set(address, row);
  }
  const outlookExact = new Map<string, SourceAccumulator>(); const outlookNameOnly = new Set<string>(); const sourcePaths = new Set<string>(); let outlookRows = 0; let lineNumber = 0;
  const lines = createInterface({ input: createReadStream(paths.outlook, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    lineNumber += 1; if (!line.trim()) continue; let record: MessageCorrespondentRecord;
    try { record = JSON.parse(line) as MessageCorrespondentRecord; } catch { throw new Error(`Invalid Outlook correspondent NDJSON at line ${String(lineNumber)}.`); }
    if (!record.sourceEntryPath || !Array.isArray(record.correspondentKeys) || !DIRECTIONS.includes(record.direction)) throw new Error(`Invalid Outlook correspondent record at line ${String(lineNumber)}.`); if (sourcePaths.has(record.sourceEntryPath)) throw new Error('Duplicate Outlook source entry path during source coverage.'); sourcePaths.add(record.sourceEntryPath); outlookRows += 1;
    const parts = record.recordedAt ? parseSourceDateParts(record.recordedAt) : undefined; const observedMonth = parts ? `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}` : undefined; const mailboxNames = new Map<string, string>();
    for (const mailbox of mailboxes(record)) if (mailbox.normalizedAddress && mailbox.name) mailboxNames.set(mailbox.normalizedAddress.toLocaleLowerCase('en-US'), mailbox.name);
    for (const key of [...new Set(record.correspondentKeys)]) {
      if (key.startsWith('name:')) { outlookNameOnly.add(`outlook:${key}`); continue; }
      const address = normalizedAddress(key); if (!address) continue; if (self.has(address)) throw new Error('Outlook directed index retains a configured self identity.'); const accumulator = outlookExact.get(address) ?? { total: 0, directions: counts(), months: new Map<string, number>(), names: new Map<string, number>() };
      accumulator.total += 1; accumulator.directions[record.direction] += 1; if (observedMonth) accumulator.months.set(observedMonth, (accumulator.months.get(observedMonth) ?? 0) + 1); const name = mailboxNames.get(address); if (name) accumulator.names.set(name, (accumulator.names.get(name) ?? 0) + 1); outlookExact.set(address, accumulator);
    }
  }
  if (sourcePaths.size !== outlookRows) throw new Error('Outlook source rows do not reconcile during source coverage.');
  const allAddresses = [...new Set([...gmailExact.keys(), ...outlookExact.keys()])].sort(compareText);
  const rows: ExactAddressSourceRow[] = allAddresses.map((address) => {
    const gmail = gmailExact.get(address); const outlook = outlookExact.get(address); const gmailMonths = gmail?.monthlyActivity.map((row) => row.yearMonth).sort(compareText) ?? []; const outlookMonths = [...(outlook?.months.keys() ?? [])].sort(compareText); const outlookLabel = outlook ? bestName(outlook.names, address) : address;
    return { address, displayLabel: gmail?.displayLabel ?? outlookLabel, maskedIdentifier: stableMailboxMask(address), sourcePresence: gmail && outlook ? 'shared' : gmail ? 'gmail-only' : 'outlook-only', gmail: gmail ? metrics(gmail.totalMessages, gmail.directionCounts, gmailMonths) : emptyMetrics(), outlook: outlook ? metrics(outlook.total, outlook.directions, outlookMonths) : emptyMetrics() };
  });
  const sharedRows = rows.filter((row) => row.sourcePresence === 'shared'); const gmailOnlyRows = rows.filter((row) => row.sourcePresence === 'gmail-only'); const outlookOnlyRows = rows.filter((row) => row.sourcePresence === 'outlook-only');
  const periodKeys = new Set<string>(); for (const row of sharedRows) { const gmail = gmailExact.get(row.address); const outlook = outlookExact.get(row.address); for (const month of gmail?.monthlyActivity.map((item) => item.yearMonth) ?? []) periodKeys.add(month); for (const month of outlook?.months.keys() ?? []) periodKeys.add(month); }
  const byMonth = [...periodKeys].sort(compareText).map((yearMonth) => { const gmailActive = new Set(sharedRows.filter((row) => gmailExact.get(row.address)?.monthlyActivity.some((month) => month.yearMonth === yearMonth)).map((row) => row.address)); const outlookActive = new Set(sharedRows.filter((row) => outlookExact.get(row.address)?.months.has(yearMonth)).map((row) => row.address)); return { yearMonth, gmailActiveSharedAddresses: gmailActive.size, outlookActiveSharedAddresses: outlookActive.size, activeInBothSources: [...gmailActive].filter((address) => outlookActive.has(address)).length }; });
  const years = [...new Set(byMonth.map((row) => Number(row.yearMonth.slice(0, 4))))].sort((a, b) => a - b); const byYear = years.map((year) => { const gmailActive = new Set<string>(); const outlookActive = new Set<string>(); for (const row of sharedRows) { if (gmailExact.get(row.address)?.monthlyActivity.some((month) => Number(month.yearMonth.slice(0, 4)) === year)) gmailActive.add(row.address); if ([...(outlookExact.get(row.address)?.months.keys() ?? [])].some((month) => Number(month.slice(0, 4)) === year)) outlookActive.add(row.address); } return { year, gmailActiveSharedAddresses: gmailActive.size, outlookActiveSharedAddresses: outlookActive.size, activeInBothSources: [...gmailActive].filter((address) => outlookActive.has(address)).length }; });
  const focus = (row: GmailCorrespondentTimeline): number => row.monthlyActivity.filter((month) => { const year = Number(month.yearMonth.slice(0, 4)); return year >= 2016 && year <= 2019; }).reduce((sum, month) => sum + month.messageCount, 0); const gmailOnlyFocus = gmailOnlyRows.filter((row) => focus(gmailExact.get(row.address) as GmailCorrespondentTimeline) > 0); const sharedFocus = sharedRows.filter((row) => focus(gmailExact.get(row.address) as GmailCorrespondentTimeline) > 0);
  const result = { version: 1, alignmentRule: 'exact-normalized-mailbox-address-only', interpretation: 'An aligned address identifies the same mailbox address, not necessarily the same person.', canonicalMessageMergeApplied: false, nameOnlyKeysCrossAligned: false, coverage: { gmailExactAddressKeyCount: gmailExact.size, outlookExactAddressKeyCount: outlookExact.size, sharedExactAddressKeyCount: sharedRows.length, gmailOnlyExactAddressKeyCount: gmailOnlyRows.length, outlookOnlyExactAddressKeyCount: outlookOnlyRows.length, gmailNameOnlyKeyCount: gmailNameOnly.size, outlookNameOnlyKeyCount: outlookNameOnly.size }, exactAddressRows: rows, sharedAddressActivity: { byYear, byYearMonth: byMonth }, focus2016To2019: { gmailOnlyExactAddressesActive: gmailOnlyFocus.length, sharedExactAddressesActiveInGmail: sharedFocus.length, gmailOnlyCorrespondentAppearances: gmailOnlyFocus.reduce((sum, row) => sum + focus(gmailExact.get(row.address) as GmailCorrespondentTimeline), 0), sharedAddressGmailAppearances: sharedFocus.reduce((sum, row) => sum + focus(gmailExact.get(row.address) as GmailCorrespondentTimeline), 0), gmailOnlyAddressesFirstObservedInWindow: gmailOnlyFocus.filter((row) => { const year = Number(row.gmail.firstObservedYearMonth?.slice(0, 4)); return year >= 2016 && year <= 2019; }).length }, reconciliation: { gmailExactAddressKeys: gmailExact.size, outlookExactAddressKeys: outlookExact.size, sharedPlusGmailOnly: sharedRows.length + gmailOnlyRows.length, sharedPlusOutlookOnly: sharedRows.length + outlookOnlyRows.length, totalExactAddressUnion: rows.length, partitionTotal: sharedRows.length + gmailOnlyRows.length + outlookOnlyRows.length, uniqueOutlookSourceRows: sourcePaths.size, outlookRows, nameOnlyKeysCrossAligned: 0, passed: sharedRows.length + gmailOnlyRows.length === gmailExact.size && sharedRows.length + outlookOnlyRows.length === outlookExact.size && rows.length === sharedRows.length + gmailOnlyRows.length + outlookOnlyRows.length && sourcePaths.size === outlookRows } };
  if (!result.reconciliation.passed) throw new Error('Cross-source correspondent set accounting failed.'); if (paths.output) await atomicPrivateJson(paths.output, result); return result;
}
