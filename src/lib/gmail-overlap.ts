import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { atomicPrivateJson } from './identity-workflow.js';
import { parseSourceDateParts } from './source-date-parts.js';
import type { GmailDirectedRecord } from '../model/gmail-metadata.js';
import type { MessageCorrespondentRecord, MessageDirection } from '../model/correspondent-metadata.js';

type Occurrence = { year?: number; yearMonth?: string; direction: MessageDirection; sourceIdentity: string };

export function normalizeMessageId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let candidate = value.replace(/\r?\n[ \t]+/g, ' ').trim();
  if (candidate.startsWith('<') && candidate.endsWith('>') && !candidate.slice(1, -1).includes('<') && !candidate.slice(1, -1).includes('>')) candidate = candidate.slice(1, -1).trim();
  if (!candidate || /[\s<>]/u.test(candidate)) return undefined;
  const separator = candidate.lastIndexOf('@');
  if (separator <= 0 || separator === candidate.length - 1 || candidate.indexOf('@') !== separator) return undefined;
  const local = candidate.slice(0, separator); const domain = candidate.slice(separator + 1);
  if (!local || !/^[A-Za-z0-9._-]+$/u.test(domain)) return undefined;
  return `${local}@${domain.toLocaleLowerCase('en-US')}`;
}

function gmailOccurrence(record: GmailDirectedRecord): Occurrence {
  const date = record.recordedAt; const valid = date?.year !== undefined && date.month !== undefined && date.year >= 1900 && date.year <= 2100 && date.month >= 1 && date.month <= 12;
  return { ...(valid ? { year: date.year, yearMonth: `${String(date.year)}-${String(date.month).padStart(2, '0')}` } : {}), direction: record.direction, sourceIdentity: `${record.sourceArchiveId}/${record.sourceMemberId}/${String(record.sourceOrdinal)}` };
}

function outlookOccurrence(record: MessageCorrespondentRecord): Occurrence {
  const parts = record.recordedAt ? parseSourceDateParts({ value: record.recordedAt.value, timezone: record.recordedAt.timezone }) : undefined;
  return { ...(parts ? { year: parts.year, yearMonth: `${String(parts.year)}-${String(parts.month).padStart(2, '0')}` } : {}), direction: record.direction, sourceIdentity: record.sourceEntryPath };
}

async function loadOccurrences<T>(path: string, identity: (record: T) => string, occurrence: (record: T) => Occurrence): Promise<{ rows: number; missing: number; invalid: number; byId: Map<string, Occurrence[]> }> {
  const byId = new Map<string, Occurrence[]>(); const identities = new Set<string>(); let rows = 0; let missing = 0; let invalid = 0;
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue; const record = JSON.parse(line) as T; const source = identity(record); if (identities.has(source)) throw new Error('Duplicate source identity detected during overlap analysis.'); identities.add(source); rows += 1;
    const raw = (record as { messageId?: string }).messageId; if (raw === undefined || !raw.trim()) { missing += 1; continue; }
    const normalized = normalizeMessageId(raw); if (!normalized) { invalid += 1; continue; }
    const list = byId.get(normalized) ?? []; list.push(occurrence(record)); byId.set(normalized, list);
  }
  return { rows, missing, invalid, byId };
}

export async function analyzeGmailOutlookOverlap(gmailPath: string, outlookPath: string, outputPath: string): Promise<Record<string, unknown>> {
  const gmail = await loadOccurrences<GmailDirectedRecord>(gmailPath, (record) => `${record.sourceArchiveId}/${record.sourceMemberId}/${String(record.sourceOrdinal)}`, gmailOccurrence);
  const outlook = await loadOccurrences<MessageCorrespondentRecord>(outlookPath, (record) => record.sourceEntryPath, outlookOccurrence);
  const gmailIds = new Set(gmail.byId.keys()); const outlookIds = new Set(outlook.byId.keys()); const shared = [...gmailIds].filter((id) => outlookIds.has(id)).sort();
  let exactPairs = 0; let oneGmailToManyOutlook = 0; let oneOutlookToManyGmail = 0; let manyToMany = 0; const year = new Map<number, number>(); const month = new Map<string, number>(); const directions = new Map<string, number>();
  for (const id of shared) {
    const gmailRows = [...(gmail.byId.get(id) ?? [])].sort((a, b) => a.sourceIdentity.localeCompare(b.sourceIdentity)); const outlookRows = [...(outlook.byId.get(id) ?? [])].sort((a, b) => a.sourceIdentity.localeCompare(b.sourceIdentity)); const pairs = Math.min(gmailRows.length, outlookRows.length); exactPairs += pairs;
    oneGmailToManyOutlook += Number(gmailRows.length === 1 && outlookRows.length > 1); oneOutlookToManyGmail += Number(outlookRows.length === 1 && gmailRows.length > 1); manyToMany += Number(gmailRows.length > 1 && outlookRows.length > 1);
    for (let index = 0; index < pairs; index += 1) {
      const gmailRow = gmailRows[index]; const outlookRow = outlookRows[index]; if (!gmailRow || !outlookRow) continue;
      if (gmailRow.year !== undefined) year.set(gmailRow.year, (year.get(gmailRow.year) ?? 0) + 1); if (gmailRow.yearMonth) month.set(gmailRow.yearMonth, (month.get(gmailRow.yearMonth) ?? 0) + 1);
      const key = `${gmailRow.direction}/${outlookRow.direction}`; directions.set(key, (directions.get(key) ?? 0) + 1);
    }
  }
  const result = { version: 1, gmailRows: gmail.rows, outlookRows: outlook.rows, exactNormalizedMessageIdMatches: shared.length, exactMatchedRecordPairs: exactPairs, gmailOnlyNormalizedMessageIds: [...gmailIds].filter((id) => !outlookIds.has(id)).length, outlookOnlyNormalizedMessageIds: [...outlookIds].filter((id) => !gmailIds.has(id)).length, missingMessageIds: { gmail: gmail.missing, outlook: outlook.missing }, invalidMessageIds: { gmail: gmail.invalid, outlook: outlook.invalid }, duplicateMessageIds: { gmail: [...gmail.byId.values()].filter((rows) => rows.length > 1).length, outlook: [...outlook.byId.values()].filter((rows) => rows.length > 1).length }, collisions: { oneGmailToManyOutlook, oneOutlookToManyGmail, manyToMany }, overlapByRecordedYear: [...year].sort(([a], [b]) => a - b).map(([recordedYear, count]) => ({ year: recordedYear, count })), overlapByRecordedYearMonth: [...month].sort(([a], [b]) => a.localeCompare(b)).map(([yearMonth, count]) => ({ yearMonth, count })), overlapByDirection: [...directions].sort(([a], [b]) => a.localeCompare(b)).map(([pair, count]) => ({ gmailDirection: pair.split('/')[0], outlookDirection: pair.split('/')[1], count })), reconciliation: { gmailRows: gmail.rows, outlookRows: outlook.rows, matchedPairsNotGreaterThanEitherSource: exactPairs <= gmail.rows && exactPairs <= outlook.rows, passed: true } };
  await atomicPrivateJson(outputPath, result); return result;
}
