import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { DisplayNameNormalization, MessageCorrespondentRecord, NormalizedMailbox } from '../model/correspondent-metadata.js';

const MARKERS = new Set(['\uFFFD', 'Å', 'å', 'Ã', 'Â', 'â']);
const REPAIR_MARKERS = new Set(['\uFFFD', 'Ã', 'Â', 'â']);
const ZERO_WIDTH = new Set(['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF']);
const FIELD_GROUPS = ['displayNames', 'addresses', 'folderPaths'] as const;
type FieldGroup = typeof FIELD_GROUPS[number];
type Counts = Record<string, number>;

function markerCount(value: string, markers = MARKERS): number { return Array.from(value).filter((character) => markers.has(character)).length; }

export function normalizeDisplayName(raw: string): DisplayNameNormalization {
  const trimmed = raw.trim();
  const nfc = trimmed.normalize('NFC');
  let normalized = nfc;
  let reason: DisplayNameNormalization['reason'];
  let confidence: DisplayNameNormalization['confidence'] = 'unchanged';
  if (trimmed !== raw) { reason = 'trim-whitespace'; confidence = 'normalization-only'; }
  if (nfc !== trimmed) { reason = 'unicode-nfc'; confidence = 'normalization-only'; }
  if (markerCount(nfc, REPAIR_MARKERS) > 0 && Array.from(nfc).every((character) => (character.codePointAt(0) ?? 0) <= 255)) {
    try {
      const bytes = Uint8Array.from(Array.from(nfc).map((character) => character.codePointAt(0) ?? 0));
      const repaired = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const roundTrip = [...Buffer.from(repaired, 'utf8')].map((byte) => String.fromCodePoint(byte)).join('');
      if (roundTrip === nfc && markerCount(repaired, REPAIR_MARKERS) < markerCount(nfc, REPAIR_MARKERS) && !repaired.includes('\uFFFD')) {
        normalized = repaired.normalize('NFC'); reason = 'reversible-utf8-latin1-mojibake'; confidence = 'exact-reversible';
      }
    } catch { /* leave the source value unchanged */ }
  }
  return { raw, normalized, changed: normalized !== raw, ...(reason === undefined ? {} : { reason }), confidence };
}

export function inspectUnicode(value: string): Counts {
  const counts: Counts = { replacementCharacter: 0, uppercaseAring: 0, lowercaseAring: 0, latinCapitalAWithTilde: 0, latinCapitalAWithCircumflex: 0, mojibakePunctuationPrefix: 0, combiningMarks: 0, nonBreakingSpaces: 0, zeroWidthCharacters: 0, disallowedControlCharacters: 0, nonNfcStrings: 0, nfkcChangedStrings: 0, repeatedCharacterStrings: 0, malformedSurrogates: 0 };
  for (const character of value) {
    if (character === '\uFFFD') counts.replacementCharacter = (counts.replacementCharacter ?? 0) + 1;
    if (character === 'Å') counts.uppercaseAring = (counts.uppercaseAring ?? 0) + 1;
    if (character === 'å') counts.lowercaseAring = (counts.lowercaseAring ?? 0) + 1;
    if (character === 'Ã') counts.latinCapitalAWithTilde = (counts.latinCapitalAWithTilde ?? 0) + 1;
    if (character === 'Â') counts.latinCapitalAWithCircumflex = (counts.latinCapitalAWithCircumflex ?? 0) + 1;
    if (character === 'â') counts.mojibakePunctuationPrefix = (counts.mojibakePunctuationPrefix ?? 0) + 1;
    if (/\p{M}/u.test(character)) counts.combiningMarks = (counts.combiningMarks ?? 0) + 1;
    if (character === '\u00A0') counts.nonBreakingSpaces = (counts.nonBreakingSpaces ?? 0) + 1;
    if (ZERO_WIDTH.has(character)) counts.zeroWidthCharacters = (counts.zeroWidthCharacters ?? 0) + 1;
    const code = character.codePointAt(0) ?? 0;
    if ((code < 32 && !['\t', '\n', '\r'].includes(character)) || (code >= 127 && code <= 159)) counts.disallowedControlCharacters = (counts.disallowedControlCharacters ?? 0) + 1;
    if (code >= 0xD800 && code <= 0xDFFF) counts.malformedSurrogates = (counts.malformedSurrogates ?? 0) + 1;
  }
  counts.nonNfcStrings = Number(value !== value.normalize('NFC'));
  counts.nfkcChangedStrings = Number(value !== value.normalize('NFKC'));
  counts.repeatedCharacterStrings = Number(/([^\s])\1{2,}/u.test(value));
  return counts;
}

function merge(target: Counts, source: Counts): void { for (const [key, count] of Object.entries(source)) target[key] = (target[key] ?? 0) + count; }
function suspicious(counts: Counts): boolean { return Object.entries(counts).some(([key, count]) => count > 0 && key !== 'nfkcChangedStrings'); }

export function sanitizeUnicodePattern(value: string): string {
  return Array.from(value).map((character) => MARKERS.has(character) || /[\s\p{P}\p{S}]/u.test(character) ? character : '•').join('');
}

function recordMailboxes(record: MessageCorrespondentRecord): NormalizedMailbox[] { return [...(record.sender ? [record.sender] : []), ...record.to, ...record.cc, ...record.bcc]; }

export async function auditCorrespondentUnicode(inputPath: string): Promise<{ privateAudit: Record<string, unknown>; sanitizedAudit: Record<string, unknown>; suspiciousSelections: Array<{ sourceEntryPath: string; nameHashes: string[] }> }> {
  const totals = Object.fromEntries(FIELD_GROUPS.map((group) => [group, {}])) as Record<FieldGroup, Counts>;
  const patterns = new Map<string, { pattern: string; codePoints: Set<string>; count: number; maskedRecordIds: string[] }>();
  const selections = new Map<string, Set<string>>(); let rows = 0; let strings = 0; let exactRepairs = 0; let nfcChanges = 0; let trimChanges = 0; let unresolved = 0;
  const lines = createInterface({ input: createReadStream(inputPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue; rows += 1;
    const record = JSON.parse(line) as MessageCorrespondentRecord;
    const values: Array<[FieldGroup, string]> = [["folderPaths", record.folderPath]];
    for (const mailbox of recordMailboxes(record)) { if (mailbox.name) values.push(['displayNames', mailbox.name]); if (mailbox.address) values.push(['addresses', mailbox.address]); }
    for (const [group, value] of values) {
      strings += 1; const counts = inspectUnicode(value); merge(totals[group], counts);
      if (group === 'displayNames') {
        const normalized = normalizeDisplayName(value);
        if (normalized.reason === 'reversible-utf8-latin1-mojibake') exactRepairs += 1;
        else if (normalized.reason === 'unicode-nfc') nfcChanges += 1;
        else if (normalized.reason === 'trim-whitespace') trimChanges += 1;
        if (suspicious(counts) && !normalized.changed) unresolved += 1;
        if (suspicious(counts)) {
          const hashes = selections.get(record.sourceEntryPath) ?? new Set<string>(); hashes.add(createHash('sha256').update(value).digest('hex')); selections.set(record.sourceEntryPath, hashes);
          const pattern = sanitizeUnicodePattern(value); const codePoints = [...new Set(Array.from(value).filter((character) => MARKERS.has(character)).map((character) => `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`))];
          const key = `${pattern}|${codePoints.join(',')}`; const existing = patterns.get(key) ?? { pattern, codePoints: new Set<string>(), count: 0, maskedRecordIds: [] }; existing.count += 1; codePoints.forEach((code) => existing.codePoints.add(code));
          if (existing.maskedRecordIds.length < 3) existing.maskedRecordIds.push(`Record-${createHash('sha256').update(record.sourceEntryPath).digest('hex').slice(0, 10)}`); patterns.set(key, existing);
        }
      }
    }
  }
  const privateAudit = { version: 1, rows, stringsAudited: strings, fieldCounts: totals, normalizationCandidates: { exactReversibleRepairs: exactRepairs, nfcOnlyChanges: nfcChanges, trimOnlyChanges: trimChanges, unresolvedSuspiciousDisplayNames: unresolved }, sourceComparison: { status: selections.size ? 'pending-source-probe' : 'not-needed', suspiciousRecordsSelected: selections.size } };
  const sanitizedAudit = { version: 1, rows, fieldCounts: totals, normalizationCandidates: privateAudit.normalizationCandidates, patterns: [...patterns.values()].sort((a, b) => a.pattern.localeCompare(b.pattern)).map((item) => ({ pattern: item.pattern, codePoints: [...item.codePoints].sort(), sourceLayer: 'pending-source-comparison', count: item.count, maskedRecordIds: item.maskedRecordIds })) };
  return { privateAudit, sanitizedAudit, suspiciousSelections: [...selections].sort(([a], [b]) => a.localeCompare(b)).slice(0, 50).map(([sourceEntryPath, hashes]) => ({ sourceEntryPath, nameHashes: [...hashes].sort() })) };
}

export function normalizeRecordNames(record: MessageCorrespondentRecord): { record: MessageCorrespondentRecord; changedNames: number; manualReviewNames: number } {
  let changedNames = 0; let manualReviewNames = 0;
  const transform = (mailbox: NormalizedMailbox): NormalizedMailbox => {
    if (mailbox.name === undefined) return mailbox;
    const result = normalizeDisplayName(mailbox.name); changedNames += Number(result.changed); manualReviewNames += Number(suspicious(inspectUnicode(result.normalized)) && !result.changed);
    return { ...mailbox, rawName: result.raw, name: result.normalized, nameNormalization: { changed: result.changed, ...(result.reason ? { reason: result.reason } : {}), confidence: result.confidence } };
  };
  const sender = record.sender === undefined ? undefined : transform(record.sender); const to = record.to.map(transform); const cc = record.cc.map(transform); const bcc = record.bcc.map(transform);
  const mailboxes = [...(sender ? [sender] : []), ...to, ...cc, ...bcc]; const keys = [...new Set(mailboxes.map((mailbox) => mailbox.normalizedAddress ?? (mailbox.name ? `name:${mailbox.name.toLocaleLowerCase('en-US')}` : undefined)).filter((key): key is string => key !== undefined))].sort();
  return { record: { ...record, ...(sender ? { sender } : {}), to, cc, bcc, correspondentKeys: keys }, changedNames, manualReviewNames };
}

export async function normalizeCorrespondentNames(inputPath: string, outputPath = resolve('working/message-correspondents-normalized.ndjson')): Promise<{ rows: number; changedNames: number; unchangedNames: number; manualReviewNames: number; addressesChanged: number; outputPath: string }> {
  await mkdir(resolve(outputPath, '..'), { recursive: true, mode: 0o700 }); const temporary = `${outputPath}.${String(process.pid)}.tmp`; let rows = 0; let names = 0; let changedNames = 0; let manualReviewNames = 0;
  const output = await import('node:fs').then(({ createWriteStream }) => createWriteStream(temporary, { encoding: 'utf8', mode: 0o600 }));
  const lines = createInterface({ input: createReadStream(inputPath, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) { if (!line.trim()) continue; const original = JSON.parse(line) as MessageCorrespondentRecord; const beforeAddresses = recordMailboxes(original).map((mailbox) => mailbox.address); names += recordMailboxes(original).filter((mailbox) => mailbox.name !== undefined).length; const transformed = normalizeRecordNames(original); const afterAddresses = recordMailboxes(transformed.record).map((mailbox) => mailbox.address); if (JSON.stringify(beforeAddresses) !== JSON.stringify(afterAddresses)) throw new Error('Address mutation detected.'); output.write(`${JSON.stringify(transformed.record)}\n`); rows += 1; changedNames += transformed.changedNames; manualReviewNames += transformed.manualReviewNames; }
  await new Promise<void>((accept, reject) => { output.end(accept); output.on('error', reject); }); await rename(temporary, outputPath);
  return { rows, changedNames, unchangedNames: names - changedNames, manualReviewNames, addressesChanged: 0, outputPath };
}

export async function writePrivateJson(path: string, value: unknown): Promise<void> { await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 }); const temporary = `${path}.${String(process.pid)}.tmp`; await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); await rename(temporary, path); }
