import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeBase64Utf8, encodeBase64Utf8, generateCorrespondentReport } from '../src/lib/correspondent-report.js';
import type { CorrespondentTimeline } from '../src/model/correspondent-metadata.js';

const timeline: CorrespondentTimeline = { key: 'person@example.invalid', displayLabel: 'Fictional Person', maskedIdentifier: 'Contact-abcdef1234', confidence: 'address', totalMessages: 3, sentCount: 1, receivedCount: 1, selfCount: 0, mixedCount: 0, unknownDirectionCount: 1, firstObservedYearMonth: '2020-01', lastObservedYearMonth: '2021-02', activeMonthCount: 2, activeYearCount: 2, observedSpanMonths: 14, peakYearMonth: '2020-01', peakMonthCount: 2, longestInactivityGapMonths: 12, revivalCount: 1, foldersObservedCount: 1, multipleDisplayNameVariants: false, bulkSourceCandidate: false, bulkSourceReasons: [] };
const summary = { coverage: { totalMessageRows: 3, recordsWithSender: 3, recordsWithRecipients: 2, recordsWithOneOrMoreCorrespondents: 3, recordsWithoutUsableCorrespondents: 0, directionCounts: { sent: 1, received: 1, self: 0, mixed: 0, unknown: 1 }, uniqueNormalizedAddressKeys: 1, uniqueLowConfidenceNameOnlyKeys: 0 }, correspondentTimelines: [timeline], changeOverTime: { byYear: [{ year: 2020, uniqueActiveCorrespondents: 1, firstObservedCorrespondents: 1, topCorrespondents: [{ key: timeline.key, messageCount: 2 }] }], longestObservedSpans: [timeline], mostRevivals: [timeline] }, bulkSourceCandidates: [] };
const activity = { folderLifecycles: [{ folderPath: 'fixture.invalid/Inbox', totalMessages: 3, firstObservedYearMonth: '2020-01', lastObservedYearMonth: '2021-02' }] };

void test('correspondent report is deterministic, self-contained, and independently masked', () => {
  const first = generateCorrespondentReport(summary, activity); const second = generateCorrespondentReport(summary, activity);
  assert.equal(first, second); assert.doesNotMatch(first, /https?:\/\//i); assert.doesNotMatch(first, /<script\s+[^>]*src=|<link\s+[^>]*stylesheet/i);
  assert.match(first, /data-contacts-revealed="false"/); assert.match(first, /data-folders-revealed="false"/); assert.match(first, /Reveal names and addresses/); assert.match(first, /Reveal folder names/); assert.match(first, />Contact 001</);
});

void test('report contains required sections and excludes prohibited record fields', () => {
  const html = generateCorrespondentReport(summary, activity, { normalizationCandidates: { exactReversibleRepairs: 0, nfcOnlyChanges: 0, unresolvedSuspiciousDisplayNames: 2 } });
  for (const id of ['coverage-direction', 'correspondent-timeline', 'correspondents-by-year', 'returns-after-gaps', 'long-running', 'bulk-source-candidates', 'methods-limitations']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /id="unicode-normalization"/); assert.match(html, /Private mailbox identities are configured/); assert.match(html, /2 unresolved manual-review diagnostics/);
  assert.doesNotMatch(html, /messageId|sourceEntryPath|OPFMessage|bodyText|htmlBody|attachmentNames|T\d{2}:\d{2}:\d{2}/);
  assert.doesNotMatch(html, /aria-label="[^"]*example\.invalid|data-[^=]*="[^"]*example\.invalid/);
});

void test('UTF-8 Base64 reveal data round-trips exact multilingual contacts and folders', () => {
  const labels = ['José Example', 'Åsa Example', 'Zoë Example', 'Jose\u0301 Example', '李 Example'];
  const timelines = labels.map((displayLabel, index): CorrespondentTimeline => ({
    ...timeline,
    key: `person-${String(index + 1)}@example.invalid`,
    displayLabel,
    maskedIdentifier: `Contact-fixture${String(index + 1)}`,
    totalMessages: labels.length - index,
  }));
  const unicodeSummary = { ...summary, correspondentTimelines: timelines, changeOverTime: { byYear: [], longestObservedSpans: timelines, mostRevivals: timelines } };
  const unicodeActivity = { folderLifecycles: [{ folderPath: 'Fictional/邮件-Å', totalMessages: 5, firstObservedYearMonth: '2020-01', lastObservedYearMonth: '2021-02' }] };
  const html = generateCorrespondentReport(unicodeSummary, unicodeActivity);
  const payloads = [...html.matchAll(/JSON\.parse\(decodeBase64Utf8\('([^']+)'\)\)/g)].map((match) => match[1]);
  assert.equal(payloads.length, 2);
  const contacts = JSON.parse(decodeBase64Utf8(payloads[0] ?? '')) as Array<{ label: string }>;
  const folders = JSON.parse(decodeBase64Utf8(payloads[1] ?? '')) as Array<{ label: string }>;
  assert.deepEqual(contacts.map((row) => row.label), timelines.map((row) => `${row.displayLabel} | ${row.key}`));
  assert.equal(folders[0]?.label, unicodeActivity.folderLifecycles[0]?.folderPath);
  assert.equal(decodeBase64Utf8(encodeBase64Utf8(labels.join(' | '))), labels.join(' | '));
  assert.doesNotMatch(contacts.map((row) => row.label).join('\n'), /Â|Ã|Å·|�/);
  for (const value of [...labels, unicodeActivity.folderLifecycles[0]?.folderPath ?? '', 'example.invalid']) assert.doesNotMatch(html, new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(html, />Contact 001</);
  assert.match(html, /data-contacts-revealed="false"/);
  assert.match(html, /data-folders-revealed="false"/);
  assert.match(html, /revealContacts\.addEventListener/);
  assert.match(html, /revealFolders\.addEventListener/);
  assert.match(html, /new TextDecoder\('utf-8',\{fatal:true\}\)/);
  assert.doesNotMatch(html, /JSON\.parse\(atob\(/);
  assert.equal(html, generateCorrespondentReport(unicodeSummary, unicodeActivity));
});

void test('UTF-8 Base64 decoding fails closed for invalid bytes', () => {
  assert.throws(() => decodeBase64Utf8('/w=='), /encoded data was not valid|The encoded data was not valid/i);
});
