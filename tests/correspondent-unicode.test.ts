import assert from 'node:assert/strict'; import test from 'node:test';
import { inspectUnicode, normalizeDisplayName, normalizeRecordNames, sanitizeUnicodePattern } from '../src/lib/correspondent-unicode.js';
import type { MessageCorrespondentRecord } from '../src/model/correspondent-metadata.js';

void test('legitimate accents and lone Aring remain unchanged', () => { assert.equal(normalizeDisplayName('Élodie').changed, false); assert.equal(normalizeDisplayName('Å').changed, false); });
void test('NFC and reversible UTF-8-as-Latin-1 repairs are conservative', () => {
  const nfc = normalizeDisplayName('Jose\u0301'); assert.equal(nfc.normalized, 'José'); assert.equal(nfc.reason, 'unicode-nfc'); assert.equal(nfc.raw, 'Jose\u0301');
  const repaired = normalizeDisplayName('FranÃ§ois'); assert.equal(repaired.normalized, 'François'); assert.equal(repaired.reason, 'reversible-utf8-latin1-mojibake'); assert.equal(repaired.confidence, 'exact-reversible');
  assert.equal(normalizeDisplayName('Ãx').changed, false);
});
void test('audit flags replacement, zero-width, controls, combining marks, and sanitizes text', () => { const counts = inspectUnicode('Private\uFFFD\u200B\u0001e\u0301'); assert.equal(counts.replacementCharacter, 1); assert.equal(counts.zeroWidthCharacters, 1); assert.equal(counts.disallowedControlCharacters, 1); assert.equal(counts.combiningMarks, 1); const pattern = sanitizeUnicodePattern('Private Person Å'); assert.doesNotMatch(pattern, /Private|Person/); assert.match(pattern, /Å/); });
void test('record normalization preserves raw names and never changes addresses', () => { const record: MessageCorrespondentRecord = { sourceEntryPath: 'fixture', folderPath: 'Folder', sender: { name: 'FranÃ§ois', address: 'Owner@Example.invalid', normalizedAddress: 'owner@example.invalid', domain: 'example.invalid' }, to: [], cc: [], bcc: [], direction: 'unknown', correspondentKeys: ['owner@example.invalid'], parseStatus: 'complete', warnings: [] }; const result = normalizeRecordNames(record).record; assert.ok(result.sender); assert.equal(result.sender.rawName, 'FranÃ§ois'); assert.equal(result.sender.name, 'François'); assert.equal(result.sender.address, 'Owner@Example.invalid'); });
