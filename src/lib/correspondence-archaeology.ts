import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { parseSourceDateParts } from './source-date-parts.js';
import { atomicPrivateJson } from './identity-workflow.js';
import type { GmailDirectedRecord, GmailMailbox } from '../model/gmail-metadata.js';
import type { MessageCorrespondentRecord, MessageDirection, NormalizedMailbox } from '../model/correspondent-metadata.js';
import type { ArchaeologyCorrespondent, ArchaeologySource, ArchaeologySourceMetrics, LostContactCandidate, RankingRow, SourcePresence, SurpriseCard } from '../model/correspondence-archaeology.js';

export const NOTABLE_RATE_CHANGE = 0.35;
export const NOTABLE_CONCENTRATION_POINT_CHANGE = 0.10;
export const LOST_CONTACT_STALE_MONTHS = 24;
const DIRECTIONS: MessageDirection[] = ['sent', 'received', 'self', 'mixed', 'unknown'];
const FOCUS_START = '2016-01';
const FOCUS_END = '2019-12';
const RANKING_LIMIT = 25;
const ADDRESS = /^[^\s<>@]+@[^\s<>@]+$/u;
const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const directionCounts = (): Record<MessageDirection, number> => ({ sent: 0, received: 0, self: 0, mixed: 0, unknown: 0 });
const monthIndex = (value: string): number => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
const within = (value: string, start: string, end: string): boolean => value >= start && value <= end;
const privateId = (source: ArchaeologySource | 'shared', key: string): string => `${source === 'shared' ? 'Mailbox' : source === 'gmail' ? 'Gmail' : 'Outlook'}-${createHash('sha256').update(`${source}:${key}`).digest('hex').slice(0, 12)}`;
const reciprocity = (counts: Record<MessageDirection, number>): number | undefined => {
  const low = Math.min(counts.sent, counts.received); const high = Math.max(counts.sent, counts.received);
  return high === 0 ? undefined : low / high;
};

type Accumulator = {
  key: string; confidence: 'address' | 'name-only'; total: number; directions: Record<MessageDirection, number>;
  months: Map<string, number>; monthDirections: Map<string, Set<MessageDirection>>; names: Map<string, number>;
};
type SourceData = { source: ArchaeologySource; rows: number; datedRows: number; earliestMonth?: string; latestMonth?: string; recordsByMonth: Map<string, Record<MessageDirection, number>>; correspondents: Map<string, Accumulator> };
type WindowMetrics = { start: string; end: string; fullyInsideObservedRange: boolean; hasMinimumActiveMonths: boolean; individuallyEligible: boolean; activeMonthCount: number; eligible: boolean; messageRows: number; messageRowsPerActiveMonth: number; uniqueActiveCorrespondents: number; concentration: { top1: number; top5: number; top10: number } };

const mailboxKey = (mailbox: NormalizedMailbox | GmailMailbox): string | undefined => mailbox.normalizedAddress ?? (mailbox.name?.trim() ? `name:${mailbox.name.trim().toLocaleLowerCase('en-US')}` : undefined);
const bestName = (value: Accumulator): string => [...value.names].sort(([a, ac], [b, bc]) => bc - ac || compareText(a, b))[0]?.[0] ?? value.key.replace(/^name:/, '');
const observedMonthOutlook = (record: MessageCorrespondentRecord): string | undefined => { const parts = record.recordedAt ? parseSourceDateParts(record.recordedAt) : undefined; return parts ? `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}` : undefined; };
const observedMonthGmail = (record: GmailDirectedRecord): string | undefined => record.recordedAt?.year !== undefined && record.recordedAt.month !== undefined && record.recordedAt.month >= 1 && record.recordedAt.month <= 12 ? `${String(record.recordedAt.year).padStart(4, '0')}-${String(record.recordedAt.month).padStart(2, '0')}` : undefined;

async function readSource(path: string, source: ArchaeologySource): Promise<SourceData> {
  const result: SourceData = { source, rows: 0, datedRows: 0, recordsByMonth: new Map(), correspondents: new Map() };
  const seen = new Set<string>(); let lineNumber = 0;
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    lineNumber += 1; if (!line.trim()) continue;
    let parsed: unknown; try { parsed = JSON.parse(line) as unknown; } catch { throw new Error(`Invalid ${source} directed NDJSON at line ${String(lineNumber)}.`); }
    const record = parsed as MessageCorrespondentRecord & GmailDirectedRecord;
    const identity = source === 'gmail' ? `${record.sourceArchiveId}/${record.sourceMemberId}/${String(record.sourceOrdinal)}` : record.sourceEntryPath;
    if (!identity || seen.has(identity)) throw new Error(`Duplicate or missing ${source} source identity.`); seen.add(identity);
    if (!DIRECTIONS.includes(record.direction) || !Array.isArray(record.correspondentKeys)) throw new Error(`Invalid ${source} directed record at line ${String(lineNumber)}.`);
    result.rows += 1;
    const month = source === 'gmail' ? observedMonthGmail(record) : observedMonthOutlook(record);
    if (month) {
      result.datedRows += 1; result.earliestMonth = result.earliestMonth === undefined || month < result.earliestMonth ? month : result.earliestMonth; result.latestMonth = result.latestMonth === undefined || month > result.latestMonth ? month : result.latestMonth;
      const counts = result.recordsByMonth.get(month) ?? directionCounts(); counts[record.direction] += 1; result.recordsByMonth.set(month, counts);
    }
    const mailboxes = [...(record.sender ? [record.sender] : []), ...record.to, ...record.cc, ...record.bcc] as Array<NormalizedMailbox | GmailMailbox>; const names = new Map<string, string>();
    for (const mailbox of mailboxes) { const key = mailboxKey(mailbox); if (key && mailbox.name && !names.has(key)) names.set(key, mailbox.name); }
    for (const key of [...new Set(record.correspondentKeys.filter((value): value is string => typeof value === 'string' && value.length > 0))]) {
      const empty: Accumulator = { key, confidence: key.startsWith('name:') ? 'name-only' : 'address', total: 0, directions: directionCounts(), months: new Map<string, number>(), monthDirections: new Map<string, Set<MessageDirection>>(), names: new Map<string, number>() }; const accumulator = result.correspondents.get(key) ?? empty;
      accumulator.total += 1; accumulator.directions[record.direction] += 1;
      if (month) { accumulator.months.set(month, (accumulator.months.get(month) ?? 0) + 1); const values = accumulator.monthDirections.get(month) ?? new Set<MessageDirection>(); values.add(record.direction); accumulator.monthDirections.set(month, values); }
      const name = names.get(key); if (name) accumulator.names.set(name, (accumulator.names.get(name) ?? 0) + 1);
      result.correspondents.set(key, accumulator);
    }
  }
  if (seen.size !== result.rows) throw new Error(`${source} source rows do not reconcile.`);
  return result;
}

function metrics(value: Accumulator | undefined): ArchaeologySourceMetrics {
  if (!value) return { messageAppearances: 0, directionCounts: directionCounts(), activeMonthCount: 0, activeYearCount: 0, observedSpanMonths: 0, longestInactivityGapMonths: 0, revivalCount: 0, bulkCandidate: false };
  const months = [...value.months.keys()].sort(compareText); let longest = 0; let revivals = 0;
  for (let index = 1; index < months.length; index += 1) { const gap = monthIndex(months[index] as string) - monthIndex(months[index - 1] as string) - 1; longest = Math.max(longest, gap); revivals += Number(gap >= 12); }
  const known = value.directions.sent + value.directions.received + value.directions.self + value.directions.mixed;
  const bulk = (value.total >= 100 && known >= value.total * 0.9 && (value.directions.sent === 0 || value.directions.received === 0)) || (value.total >= 50 && months.length <= 3) || (value.directions.received >= 20 && value.directions.sent === 0 && known > 0);
  const ratio = reciprocity(value.directions); const first = months[0]; const last = months.at(-1);
  return { messageAppearances: value.total, directionCounts: value.directions, ...(first === undefined ? {} : { firstObservedYearMonth: first }), ...(last === undefined ? {} : { lastObservedYearMonth: last }), activeMonthCount: months.length, activeYearCount: new Set(months.map((month) => month.slice(0, 4))).size, observedSpanMonths: first === undefined || last === undefined ? 0 : monthIndex(last) - monthIndex(first) + 1, longestInactivityGapMonths: longest, revivalCount: revivals, ...(ratio === undefined ? {} : { reciprocity: ratio }), bulkCandidate: bulk };
}

function timeline(source: ArchaeologySource, value: Accumulator, presence: SourcePresence | 'source-scoped-name'): ArchaeologyCorrespondent {
  return { key: value.key, confidence: value.confidence, source, displayLabel: bestName(value), privateId: privateId(source, value.key), sourcePresence: presence, metrics: metrics(value), monthlyActivity: [...value.months].sort(([a], [b]) => compareText(a, b)).map(([yearMonth, messageCount]) => ({ yearMonth, messageCount })) };
}

export const reciprocalVolumeScore = (sent: number, received: number): number => sent + received === 0 ? 0 : 2 * sent * received / (sent + received);

const ranking = (rows: ArchaeologyCorrespondent[], value: (row: ArchaeologyCorrespondent) => number | undefined, filter: (row: ArchaeologyCorrespondent) => boolean = () => true): RankingRow[] => rows.filter(filter).map((row) => ({ row, value: value(row) })).filter((item): item is { row: ArchaeologyCorrespondent; value: number } => item.value !== undefined).sort((a, b) => b.value - a.value || b.row.metrics.messageAppearances - a.row.metrics.messageAppearances || compareText(a.row.privateId, b.row.privateId)).slice(0, RANKING_LIMIT).map(({ row, value: metricValue }) => ({ privateId: row.privateId, source: row.source, sourcePresence: row.sourcePresence, confidence: row.confidence, value: metricValue, messageAppearances: row.metrics.messageAppearances, ...(row.metrics.reciprocity === undefined ? {} : { reciprocity: row.metrics.reciprocity }), bulkCandidate: row.metrics.bulkCandidate }));

export function notableRelativeChange(current: number, comparison: number): { relativeChange?: number; notable: boolean; direction: 'increase' | 'decrease' | 'unchanged'; reason?: string } {
  if (comparison === 0) return { notable: false, direction: current === 0 ? 'unchanged' : 'increase', reason: 'zero-comparison-denominator' };
  const change = (current - comparison) / comparison; return { relativeChange: change, notable: Math.abs(change) >= NOTABLE_RATE_CHANGE, direction: change > 0 ? 'increase' : change < 0 ? 'decrease' : 'unchanged' };
}

export function comparisonWindowEligible(observedStart: string | undefined, observedEnd: string | undefined, activeMonthCount: number, start: string, end: string): boolean {
  return observedStart !== undefined && observedEnd !== undefined && start >= observedStart && end <= observedEnd && activeMonthCount >= 36;
}

function concentration(counts: number[]): { top1: number; top5: number; top10: number } {
  const sorted = [...counts].sort((a, b) => b - a); const total = sorted.reduce((sum, count) => sum + count, 0); const share = (limit: number): number => total === 0 ? 0 : sorted.slice(0, limit).reduce((sum, count) => sum + count, 0) / total;
  return { top1: share(1), top5: share(5), top10: share(10) };
}

function median(values: number[]): number | undefined { if (!values.length) return undefined; const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2; }

function sourceRankings(rows: ArchaeologyCorrespondent[]): Record<string, RankingRow[]> {
  const reciprocal = (row: ArchaeologyCorrespondent): boolean => !row.metrics.bulkCandidate && row.metrics.directionCounts.sent > 0 && row.metrics.directionCounts.received > 0;
  const volumeAware = (row: ArchaeologyCorrespondent): boolean => reciprocal(row) && row.metrics.messageAppearances >= 10 && row.metrics.activeMonthCount >= 3 && row.metrics.directionCounts.sent >= 2 && row.metrics.directionCounts.received >= 2;
  return { totalMessageAppearances: ranking(rows, (row) => row.metrics.messageAppearances), sent: ranking(rows, (row) => row.metrics.directionCounts.sent), received: ranking(rows, (row) => row.metrics.directionCounts.received), activeMonths: ranking(rows, (row) => row.metrics.activeMonthCount), activeYears: ranking(rows, (row) => row.metrics.activeYearCount), observedSpan: ranking(rows, (row) => row.metrics.observedSpanMonths), longestInactivityGap: ranking(rows, (row) => row.metrics.longestInactivityGapMonths), revivals: ranking(rows, (row) => row.metrics.revivalCount), ratioOnlyReciprocityNonBulk: ranking(rows, (row) => row.metrics.reciprocity, reciprocal), reciprocalVolume: ranking(rows, (row) => reciprocalVolumeScore(row.metrics.directionCounts.sent, row.metrics.directionCounts.received), volumeAware).map((row) => ({ ...row, reciprocalVolumeScore: row.value })), sentHeavy: ranking(rows, (row) => row.metrics.directionCounts.sent - row.metrics.directionCounts.received, (row) => row.metrics.directionCounts.sent > row.metrics.directionCounts.received), receivedHeavy: ranking(rows, (row) => row.metrics.directionCounts.received - row.metrics.directionCounts.sent, (row) => row.metrics.directionCounts.received > row.metrics.directionCounts.sent) };
}

function focusAnalysis(source: SourceData): Record<string, unknown> {
  const rows = [...source.correspondents.values()]; const years = [2016, 2017, 2018, 2019].map((year) => {
    const start = `${String(year)}-01`; const end = `${String(year)}-12`; const months = [...source.recordsByMonth].filter(([month]) => within(month, start, end)); const active = rows.filter((row) => [...row.months.keys()].some((month) => within(month, start, end))); const appearances = active.map((row) => [...row.months].filter(([month]) => within(month, start, end)).reduce((sum, [, count]) => sum + count, 0)); const counts = directionCounts(); for (const [, value] of months) for (const direction of DIRECTIONS) counts[direction] += value[direction];
    const first = active.filter((row) => [...row.months.keys()].sort(compareText)[0]?.startsWith(String(year))).length; const last = active.filter((row) => [...row.months.keys()].sort(compareText).at(-1)?.startsWith(String(year))).length; const nonBulk = active.filter((row) => !metrics(row).bulkCandidate).reduce((sum, row) => sum + [...row.months].filter(([month]) => within(month, start, end)).reduce((monthSum, [, count]) => monthSum + count, 0), 0);
    const activePerMonth = months.map(([month]) => rows.filter((row) => row.months.has(month)).length);
    return { year, messageRows: months.reduce((sum, [, value]) => sum + Object.values(value).reduce((inner, count) => inner + count, 0), 0), directionCounts: counts, uniqueActiveCorrespondents: active.length, exactAddressCorrespondents: active.filter((row) => row.confidence === 'address').length, nameOnlyCorrespondents: active.filter((row) => row.confidence === 'name-only').length, nonBulkCorrespondentAppearances: nonBulk, newFirstObservedCorrespondents: first, lastObservedCorrespondents: last, concentration: concentration(appearances), medianActiveCorrespondentsPerActiveMonth: median(activePerMonth) ?? 0 };
  });
  const monthRows = [...source.recordsByMonth].filter(([month]) => within(month, FOCUS_START, FOCUS_END)).sort(([a], [b]) => compareText(a, b)).map(([yearMonth, counts]) => ({ yearMonth, messageRows: Object.values(counts).reduce((sum, count) => sum + count, 0), directionCounts: counts, uniqueActiveCorrespondents: rows.filter((row) => row.months.has(yearMonth)).length }));
  return { window: { start: FOCUS_START, end: FOCUS_END }, byYear: years, byMonth: monthRows, coverageWarnings: source.datedRows < source.rows ? [`${String(source.rows - source.datedRows)} source rows lack a usable recorded month.`] : [] };
}

function outlookWindow(source: SourceData, start: string, end: string): WindowMetrics {
  const activeMonths = [...source.recordsByMonth.keys()].filter((month) => within(month, start, end)); const fullyObserved = source.earliestMonth !== undefined && source.latestMonth !== undefined && start >= source.earliestMonth && end <= source.latestMonth; const eligible = comparisonWindowEligible(source.earliestMonth, source.latestMonth, activeMonths.length, start, end); const appearances = [...source.correspondents.values()].map((row) => [...row.months].filter(([month]) => within(month, start, end)).reduce((sum, [, count]) => sum + count, 0)).filter((count) => count > 0); const messageRows = activeMonths.reduce((sum, month) => sum + Object.values(source.recordsByMonth.get(month) as Record<MessageDirection, number>).reduce((inner, count) => inner + count, 0), 0);
  return { start, end, fullyInsideObservedRange: fullyObserved, hasMinimumActiveMonths: activeMonths.length >= 36, individuallyEligible: eligible, activeMonthCount: activeMonths.length, eligible, messageRows, messageRowsPerActiveMonth: activeMonths.length ? messageRows / activeMonths.length : 0, uniqueActiveCorrespondents: appearances.length, concentration: concentration(appearances) };
}

function lastDirection(gmail: Accumulator | undefined, outlook: Accumulator | undefined, lastMonth: string): MessageDirection {
  const values = new Set<MessageDirection>([...(gmail?.monthDirections.get(lastMonth) ?? []), ...(outlook?.monthDirections.get(lastMonth) ?? [])]); return values.size === 1 ? [...values][0] as MessageDirection : values.size > 1 ? 'mixed' : 'unknown';
}

function lostContacts(gmail: SourceData, outlook: SourceData, latestMonth: string): LostContactCandidate[] {
  const keys = [...new Set([...gmail.correspondents.keys(), ...outlook.correspondents.keys()])].filter((key) => ADDRESS.test(key)).sort(compareText); const latest = monthIndex(latestMonth); const result: LostContactCandidate[] = [];
  for (const key of keys) {
    const ga = gmail.correspondents.get(key); const oa = outlook.correspondents.get(key); const gm = metrics(ga); const om = metrics(oa); if (gm.bulkCandidate || om.bulkCandidate) continue;
    const sent = gm.directionCounts.sent + om.directionCounts.sent; const received = gm.directionCounts.received + om.directionCounts.received; const months = [...new Set([...(ga?.months.keys() ?? []), ...(oa?.months.keys() ?? [])])].sort(compareText); if (!months.length) continue;
    const first = months[0] as string; const last = months.at(-1) as string; const stale = latest - monthIndex(last); const span = monthIndex(last) - monthIndex(first) + 1; const maximumVolume = Math.max(gm.messageAppearances, om.messageAppearances);
    if (sent < 1 || received < 1 || maximumVolume < 5 || months.length < 3 || span < 6 || stale < LOST_CONTACT_STALE_MONTHS) continue;
    const presence: SourcePresence = ga && oa ? 'shared' : ga ? 'gmail-only' : 'outlook-only'; const revivals = Math.max(gm.revivalCount, om.revivalCount); const components = { reciprocal: 2, volume: maximumVolume >= 25 ? 3 : maximumVolume >= 10 ? 2 : 1, activeMonths: months.length >= 12 ? 2 : 1, span: span >= 60 ? 2 : 1, stale: stale >= 60 ? 2 : 1, revival: revivals > 0 ? 1 : 0 };
    const candidateClass = presence === 'gmail-only' ? 'gmail-only-buried-contact' : presence === 'outlook-only' ? 'outlook-only-buried-contact' : revivals > 0 ? 'returned-after-long-gap' : maximumVolume >= 25 && months.length <= 6 ? 'brief-but-intense-correspondence' : span >= 60 ? 'long-running-but-faded' : sent > 0 && received > 0 && Math.min(sent, received) / Math.max(sent, received) >= 0.5 ? 'strong-dormant-reciprocal' : 'once-frequent-now-silent';
    const selected = ga ?? oa; if (!selected) continue; result.push({ privateId: privateId('shared', key), key, displayLabel: bestName(selected), sourcePresence: presence, candidateClass, firstObservedYearMonth: first, lastObservedYearMonth: last, lastObservedDirection: lastDirection(ga, oa, last), unionActiveMonthCount: months.length, unionActiveYearCount: new Set(months.map((month) => month.slice(0, 4))).size, observedSpanMonths: span, monthsSinceLastObservation: stale, score: Object.values(components).reduce((sum, value) => sum + value, 0), scoreComponents: components, gmail: gm, outlook: om, caveat: 'The last recorded message does not establish who ended contact or whether communication moved elsewhere.' });
  }
  return result.sort((a, b) => b.score - a.score || b.monthsSinceLastObservation - a.monthsSinceLastObservation || Math.max(b.gmail.messageAppearances, b.outlook.messageAppearances) - Math.max(a.gmail.messageAppearances, a.outlook.messageAppearances) || compareText(a.privateId, b.privateId));
}

function surprises(gmailRows: ArchaeologyCorrespondent[], outlookRows: ArchaeologyCorrespondent[], candidates: LostContactCandidate[]): SurpriseCard[] {
  const cards: SurpriseCard[] = []; const addSource = (source: ArchaeologySource, rows: ArchaeologyCorrespondent[]): void => {
    const eligible = rows.filter((row) => row.confidence === 'address'); const burst = [...eligible].filter((row) => row.metrics.activeMonthCount <= 3 && row.metrics.messageAppearances >= 20).sort((a, b) => b.metrics.messageAppearances - a.metrics.messageAppearances || compareText(a.privateId, b.privateId))[0]; if (burst) cards.push({ type: 'high-volume-short-burst', sourceContext: source, privateId: burst.privateId, title: 'High message volume in a short observed burst', timeRange: `${burst.metrics.firstObservedYearMonth ?? 'unknown'}–${burst.metrics.lastObservedYearMonth ?? 'unknown'}`, metrics: { messageAppearances: burst.metrics.messageAppearances, activeMonths: burst.metrics.activeMonthCount }, caveat: 'A mailbox may be shared or automated, and volume does not establish relationship importance.' });
    const sparse = [...eligible].filter((row) => row.metrics.observedSpanMonths >= 60 && row.metrics.activeMonthCount <= Math.max(12, row.metrics.observedSpanMonths / 6)).sort((a, b) => b.metrics.observedSpanMonths - a.metrics.observedSpanMonths || compareText(a.privateId, b.privateId))[0]; if (sparse) cards.push({ type: 'long-running-sparse', sourceContext: source, privateId: sparse.privateId, title: 'Long observed span with sparse active months', timeRange: `${sparse.metrics.firstObservedYearMonth ?? 'unknown'}–${sparse.metrics.lastObservedYearMonth ?? 'unknown'}`, metrics: { observedSpanMonths: sparse.metrics.observedSpanMonths, activeMonths: sparse.metrics.activeMonthCount, messageAppearances: sparse.metrics.messageAppearances }, caveat: 'First and last observations are archive boundaries, not proof of a relationship timeline.' });
    const reciprocal = [...eligible].filter((row) => !row.metrics.bulkCandidate && row.metrics.reciprocity !== undefined && row.metrics.messageAppearances >= 10).sort((a, b) => (b.metrics.reciprocity ?? 0) - (a.metrics.reciprocity ?? 0) || b.metrics.messageAppearances - a.metrics.messageAppearances || compareText(a.privateId, b.privateId))[0]; if (reciprocal) cards.push({ type: 'high-reciprocity', sourceContext: source, privateId: reciprocal.privateId, title: 'Highly reciprocal recorded direction', timeRange: `${reciprocal.metrics.firstObservedYearMonth ?? 'unknown'}–${reciprocal.metrics.lastObservedYearMonth ?? 'unknown'}`, metrics: { reciprocity: reciprocal.metrics.reciprocity ?? 0, sent: reciprocal.metrics.directionCounts.sent, received: reciprocal.metrics.directionCounts.received }, caveat: 'Direction reciprocity is descriptive and does not measure closeness or response quality.' });
  }; addSource('gmail', gmailRows); addSource('outlook', outlookRows);
  const revived = [...candidates].sort((a, b) => Math.max(b.gmail.longestInactivityGapMonths, b.outlook.longestInactivityGapMonths) - Math.max(a.gmail.longestInactivityGapMonths, a.outlook.longestInactivityGapMonths) || compareText(a.privateId, b.privateId))[0]; if (revived) cards.push({ type: 'long-silence-renewed', sourceContext: revived.sourcePresence, privateId: revived.privateId, title: 'Long silence followed by renewed recorded activity', timeRange: `${revived.firstObservedYearMonth}–${revived.lastObservedYearMonth}`, metrics: { longestGapMonths: Math.max(revived.gmail.longestInactivityGapMonths, revived.outlook.longestInactivityGapMonths), revivalCount: Math.max(revived.gmail.revivalCount, revived.outlook.revivalCount) }, caveat: revived.caveat });
  return cards.slice(0, 12);
}

export type ArchaeologySummary = Awaited<ReturnType<typeof analyzeCorrespondenceArchaeology>>;

export async function analyzeCorrespondenceArchaeology(paths: { gmailDirected: string; outlookDirected: string; gmailSummary: string; outlookSummary: string; sourceCoverage: string; output?: string; ghostOutput?: string }): Promise<Record<string, unknown>> {
  const missing: string[] = []; for (const path of Object.values(paths).filter((value): value is string => typeof value === 'string')) { if (path === paths.output || path === paths.ghostOutput) continue; try { await access(path); } catch { missing.push(path); } } if (missing.length) throw new Error(`Missing required derived input(s): ${missing.join(', ')}`);
  const [gmail, outlook, gmailSummary, outlookSummary, sourceCoverage] = await Promise.all([readSource(paths.gmailDirected, 'gmail'), readSource(paths.outlookDirected, 'outlook'), readFile(paths.gmailSummary, 'utf8').then((value) => JSON.parse(value) as { coverage: { totalMessageRows: number } }), readFile(paths.outlookSummary, 'utf8').then((value) => JSON.parse(value) as { coverage: { totalMessageRows: number } }), readFile(paths.sourceCoverage, 'utf8').then((value) => JSON.parse(value) as { coverage: { sharedExactAddressKeyCount: number }; exactAddressRows: Array<{ address: string; sourcePresence: SourcePresence }> })]);
  if (gmail.rows !== gmailSummary.coverage.totalMessageRows || outlook.rows !== outlookSummary.coverage.totalMessageRows) throw new Error('Directed-index rows do not reconcile with existing correspondent summaries.');
  const gmailExact = new Set([...gmail.correspondents].filter(([, row]) => row.confidence === 'address').map(([key]) => key)); const outlookExact = new Set([...outlook.correspondents].filter(([, row]) => row.confidence === 'address').map(([key]) => key)); const shared = new Set([...gmailExact].filter((key) => outlookExact.has(key))); if (shared.size !== sourceCoverage.coverage.sharedExactAddressKeyCount) throw new Error('Exact-address source alignment does not reconcile with existing coverage.');
  const presence = (key: string, confidence: 'address' | 'name-only', source: ArchaeologySource): SourcePresence | 'source-scoped-name' => confidence === 'name-only' ? 'source-scoped-name' : shared.has(key) ? 'shared' : source === 'gmail' ? 'gmail-only' : 'outlook-only';
  const gmailRows = [...gmail.correspondents.values()].map((row) => timeline('gmail', row, presence(row.key, row.confidence, 'gmail'))); const outlookRows = [...outlook.correspondents.values()].map((row) => timeline('outlook', row, presence(row.key, row.confidence, 'outlook')));
  const sharedRows = [...shared].map((key) => ({ privateId: privateId('shared', key), key, displayLabel: bestName(gmail.correspondents.get(key) ?? outlook.correspondents.get(key) as Accumulator), sourcePresence: 'shared' as const, gmail: metrics(gmail.correspondents.get(key)), outlook: metrics(outlook.correspondents.get(key)), rankingValue: Math.max(gmail.correspondents.get(key)?.total ?? 0, outlook.correspondents.get(key)?.total ?? 0) })).sort((a, b) => b.rankingValue - a.rankingValue || compareText(a.privateId, b.privateId)).slice(0, RANKING_LIMIT);
  const focus = focusAnalysis(gmail); const outlookWindows = { previous: outlookWindow(outlook, '2012-01', '2015-12'), focus: outlookWindow(outlook, FOCUS_START, FOCUS_END), next: outlookWindow(outlook, '2020-01', '2023-12') }; const focusRate = outlookWindows.focus.messageRowsPerActiveMonth; const comparisons = (['previous', 'next'] as const).map((name) => { const window = outlookWindows[name]; const supported = outlookWindows.focus.individuallyEligible && window.individuallyEligible; const reason = !outlookWindows.focus.individuallyEligible ? 'focus-window-incomplete' : !window.individuallyEligible ? 'adjacent-window-incomplete' : undefined; const rate = supported ? notableRelativeChange(focusRate, window.messageRowsPerActiveMonth) : { notable: false, direction: 'unchanged' as const, reason }; const focusConcentration = outlookWindows.focus.concentration.top10; return { comparisonWindow: name, comparisonUsable: supported, eligible: supported, focusWindowEligible: outlookWindows.focus.individuallyEligible, adjacentWindowEligible: window.individuallyEligible, unavailableReason: reason, rate, concentrationPointChange: supported ? focusConcentration - window.concentration.top10 : undefined, concentrationNotable: supported && Math.abs(focusConcentration - window.concentration.top10) >= NOTABLE_CONCENTRATION_POINT_CHANGE }; });
  const crossYears = [2016, 2017, 2018, 2019].map((year) => { const active = (row: Accumulator | undefined): boolean => [...(row?.months.keys() ?? [])].some((month) => Number(month.slice(0, 4)) === year); const firstYear = (row: Accumulator | undefined): number | undefined => { const first = [...(row?.months.keys() ?? [])].sort(compareText)[0]; return first === undefined ? undefined : Number(first.slice(0, 4)); }; const gmailActive = new Set([...gmailExact].filter((key) => active(gmail.correspondents.get(key)))); const outlookActive = new Set([...outlookExact].filter((key) => active(outlook.correspondents.get(key)))); return { year, gmailOnlyAddressesActive: [...gmailActive].filter((key) => !outlookExact.has(key)).length, outlookOnlyAddressesActive: [...outlookActive].filter((key) => !gmailExact.has(key)).length, sharedAddressesActiveInGmail: [...shared].filter((key) => gmailActive.has(key)).length, sharedAddressesActiveInOutlook: [...shared].filter((key) => outlookActive.has(key)).length, sharedAddressesActiveInBoth: [...shared].filter((key) => gmailActive.has(key) && outlookActive.has(key)).length, addressesFirstObservedInGmail: [...gmailExact].filter((key) => firstYear(gmail.correspondents.get(key)) === year).length, addressesFirstObservedInOutlook: [...outlookExact].filter((key) => firstYear(outlook.correspondents.get(key)) === year).length } });
  const latestMonth = [gmail.latestMonth, outlook.latestMonth].filter((value): value is string => value !== undefined).sort(compareText).at(-1); if (!latestMonth) throw new Error('No usable recorded months were found.'); const candidates = lostContacts(gmail, outlook, latestMonth); const cards = surprises(gmailRows, outlookRows, candidates);
  const summary = { version: 1, methodology: { sourceSeparationRule: 'Gmail and Outlook counts remain separate; no canonical merged total is calculated.', alignmentRule: 'exact-normalized-mailbox-address-only', reciprocityFormula: 'min(sent, received) / max(sent, received)', notableRateThreshold: NOTABLE_RATE_CHANGE, notableConcentrationPointThreshold: NOTABLE_CONCENTRATION_POINT_CHANGE, lostContactStaleMonths: LOST_CONTACT_STALE_MONTHS }, coverage: { gmailMessageRows: gmail.rows, outlookMessageRows: outlook.rows, gmailDatedRows: gmail.datedRows, outlookDatedRows: outlook.datedRows, gmailObservedRange: [gmail.earliestMonth, gmail.latestMonth], outlookObservedRange: [outlook.earliestMonth, outlook.latestMonth], latestObservedArchiveMonth: latestMonth, gmailCorrespondentKeys: gmailRows.length, outlookCorrespondentKeys: outlookRows.length, sharedExactAddressKeys: shared.size }, mostCorrespondence: { gmail: sourceRankings(gmailRows), outlook: sourceRankings(outlookRows), sharedExactAddresses: sharedRows }, focus2016To2019: { gmail: focus, outlookSameSourceWindows: outlookWindows, descriptiveComparisons: comparisons, crossSourceExactAddressesByYear: crossYears }, lostContactCandidates: candidates, surprisesInsideThisArchive: cards, privateLookup: { gmail: gmailRows.map((row) => ({ privateId: row.privateId, key: row.key, displayLabel: row.displayLabel })), outlook: outlookRows.map((row) => ({ privateId: row.privateId, key: row.key, displayLabel: row.displayLabel })), shared: [...new Set([...gmailRows, ...outlookRows].filter((row) => row.confidence === 'address').map((row) => row.key))].map((key) => ({ privateId: privateId('shared', key), key, displayLabel: bestName(gmail.correspondents.get(key) ?? outlook.correspondents.get(key) as Accumulator) })) }, reconciliation: { gmailRowsMatchExistingSummary: gmail.rows === gmailSummary.coverage.totalMessageRows, outlookRowsMatchExistingSummary: outlook.rows === outlookSummary.coverage.totalMessageRows, sharedExactAddressesMatchExistingCoverage: shared.size === sourceCoverage.coverage.sharedExactAddressKeyCount, sourceCountsKeptSeparate: true, canonicalMergedTotalPresent: false, passed: true } };
  const ghost = { version: 1, interpretation: 'Private experimental evidence for later manual GhostLynks mapping; not an import schema.', sourceSeparationRule: summary.methodology.sourceSeparationRule, candidates: candidates.map((row) => ({ localCorrespondentReference: row.privateId, manualPersonId: null, firstObservedYearMonth: row.firstObservedYearMonth, lastObservedYearMonth: row.lastObservedYearMonth, activeMonths: row.unionActiveMonthCount, activeYears: row.unionActiveYearCount, sourcePresence: row.sourcePresence, gmail: row.gmail, outlook: row.outlook, insightTypes: [row.candidateClass], explainableEvidence: row.scoreComponents, caveats: [row.caveat], possibleFutureUses: ['person-candidate', 'timeline-marker', 'relationship-gap'] })), eraFindings: { focus2016To2019: { gmail: focus, outlookComparison: comparisons, crossSource: crossYears } }, limitations: ['Mailbox addresses are not people.', 'No relationship type or life chapter is inferred.', 'Gmail and Outlook counts are not canonically merged.', 'No subjects or message content were analyzed.'] };
  if (paths.output) await atomicPrivateJson(paths.output, summary); if (paths.ghostOutput) await atomicPrivateJson(paths.ghostOutput, ghost); return summary;
}
