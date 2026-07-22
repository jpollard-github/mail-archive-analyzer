import assert from 'node:assert/strict';
import test from 'node:test';
import { generateCorrespondentReport } from '../src/lib/correspondent-report.js';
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
  const html = generateCorrespondentReport(summary, activity);
  for (const id of ['coverage-direction', 'correspondent-timeline', 'correspondents-by-year', 'returns-after-gaps', 'long-running', 'bulk-source-candidates', 'methods-limitations']) assert.match(html, new RegExp(`id="${id}"`));
  assert.doesNotMatch(html, /messageId|sourceEntryPath|OPFMessage|bodyText|htmlBody|attachmentNames|T\d{2}:\d{2}:\d{2}/);
  assert.doesNotMatch(html, /aria-label="[^"]*example\.invalid|data-[^=]*="[^"]*example\.invalid/);
});
