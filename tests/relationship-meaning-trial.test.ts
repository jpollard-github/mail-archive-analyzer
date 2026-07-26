import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { analyzeRelationshipMeaningTrial } from '../src/analysis/relationship-meaning-trial.js';
import {
  relationshipTrialOutputNames,
  writeRelationshipMeaningTrialReports,
} from '../src/reporting/relationship-meaning-trial-report.js';

const sha256 = (value: Buffer | string): string =>
  createHash('sha256').update(value).digest('hex');

type Fixture = {
  root: string;
  paths: {
    contextJson: string;
    contextSummary: string;
    reviewedCorrections: string;
    supplementalCorrections: string;
    reviewedResults: string;
    outlookIndex: string;
    outlookContent: string;
    gmailIndex: string;
    gmailContent: string;
  };
  contextJsonSha256: string;
  contextSummarySha256: string;
};

function indexRow(
  id: string,
  year: number,
  direction: 'sent' | 'received',
  target: string,
  options: { inReplyTo?: string; messageId?: string; mixed?: boolean } = {},
): Record<string, unknown> {
  const messageId = options.messageId ?? `${id}@example.invalid`;
  return {
    stableSourceIdentity: id,
    contentRecordId: id,
    messageId,
    inReplyTo: options.inReplyTo ?? null,
    references: options.inReplyTo ? [options.inReplyTo] : [],
    recordedAt: { year, month: 6, day: 15, raw: `${String(year)}-06-15 12:00:00` },
    direction,
    sender: direction === 'received'
      ? { normalizedAddress: target }
      : { normalizedAddress: 'user@example.invalid' },
    to: direction === 'sent'
      ? [{ normalizedAddress: target }]
      : [{ normalizedAddress: 'user@example.invalid' }],
    cc: [],
    bcc: [],
    correspondentKeys: [
      `address:${target}`,
      ...(options.mixed ? ['address:third@example.invalid'] : []),
    ],
    gmailLabels: ['Fictional'],
    folderPath: 'Fictional/Inbox',
    sourceParseStatus: 'complete',
    representationStatus: 'readable',
  };
}

function contentRow(id: string, text: string): Record<string, unknown> {
  const authoredEnd = text.indexOf('\n> ');
  return {
    contentRecordId: id,
    normalizedSubject: `Fictional subject ${id}`,
    canonicalText: text,
    canonicalTextSource: 'plain',
    segmentation: {
      spans: [
        {
          kind: 'authored-text',
          start: 0,
          end: authoredEnd >= 0 ? authoredEnd : text.length,
          confidence: 0.9,
          reasonCode: 'fictional-test',
        },
        ...(authoredEnd >= 0
          ? [{
            kind: 'quoted-history',
            start: authoredEnd,
            end: text.length,
            confidence: 0.9,
            reasonCode: 'fictional-test',
          }]
          : []),
      ],
    },
    sourceParseStatus: 'complete',
    representationStatus: 'readable',
  };
}

async function writeNdjson(path: string, rows: unknown[], compressed = false): Promise<void> {
  const value = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  await writeFile(path, compressed ? gzipSync(value) : value);
}

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'relationship-trial-'));
  const contextJson = join(root, 'human-context.json');
  const contextSummary = join(root, 'human-context-summary.md');
  const reviewedCorrections = join(root, 'corrections-applied.json');
  const supplementalCorrections = join(root, 'supplemental-corrections.json');
  const reviewedResults = join(root, 'reviewed-results.json');
  const outlookIndex = join(root, 'outlook-index.ndjson');
  const outlookContent = join(root, 'outlook-content.ndjson.gz');
  const gmailIndex = join(root, 'gmail-index.ndjson');
  const gmailContent = join(root, 'gmail-content.ndjson.gz');
  const context = {
    version: 1,
    people: [
      {
        id: 'person-fictional-a',
        name: 'Morgan Example',
        rolesToUser: ['parent'],
        roleChanges: ['Fictional change'],
        knownEmailAddresses: ['morgan@example.invalid'],
        knownFacts: ['Fictional known fact'],
        memoriesInterpretations: ['Fictional memory'],
        changesOverTime: ['Fictional change'],
        questionsToTest: ['Fictional question'],
        doNotInferNotes: ['Do not infer motive'],
        confidence: 'medium',
      },
      {
        id: 'person-fictional-b',
        name: 'Riley Example',
        rolesToUser: ['former spouse'],
        roleChanges: ['Fictional change'],
        knownEmailAddresses: ['riley.one@example.invalid', 'riley.two@example.invalid'],
        knownFacts: ['Fictional known fact'],
        memoriesInterpretations: ['Fictional memory'],
        changesOverTime: ['Fictional change'],
        questionsToTest: ['Fictional question'],
        doNotInferNotes: ['Do not infer motive'],
        confidence: 'medium',
      },
    ],
    timeline: [],
    places: [],
    channels: [],
    hypotheses: [],
  };
  const contextValue = `${JSON.stringify(context, null, 2)}\n`;
  const summaryValue = '# Fictional human context summary\n';
  await writeFile(contextJson, contextValue);
  await writeFile(contextSummary, summaryValue);
  const supplementalValue = '{"fictional":true}\n';
  const supplementalSha256 = sha256(supplementalValue);
  await writeFile(reviewedCorrections, `${JSON.stringify({
    globalIdentityMapChanged: false,
    mailboxEntitiesChanged: false,
    originalQuestion1OutputsChanged: false,
    supplementalBinding: {
      bindingPassed: true,
      decisionCount: 3,
      sha256: supplementalSha256,
    },
  })}\n`);
  await writeFile(supplementalCorrections, supplementalValue);
  await writeFile(reviewedResults, `${JSON.stringify({
    supplementalBinding: { sha256: supplementalSha256 },
  })}\n`);

  const aYears = [2008, 2015, 2021, 2025];
  const bYears = [2015, 2017, 2021, 2024];
  const outlookRows: unknown[] = [];
  const outlookBodies: unknown[] = [];
  for (const [index, year] of aYears.entries()) {
    const sentId = `a-sent-${String(index)}`;
    const receivedId = `a-received-${String(index)}`;
    const sentMessageId = `${sentId}@example.invalid`;
    outlookRows.push(indexRow(sentId, year, 'sent', 'morgan@example.invalid', { messageId: sentMessageId }));
    outlookRows.push(indexRow(receivedId, year, 'received', 'morgan@example.invalid', {
      inReplyTo: sentMessageId,
    }));
    outlookBodies.push(contentRow(
      sentId,
      `I love you and I am checking in.\u2028This has been hard. Could you call tomorrow?\n> old quoted text`,
    ));
    outlookBodies.push(contentRow(
      receivedId,
      'I love you too. I understand. I can help with the appointment tomorrow.',
    ));
  }
  for (const [index, year] of bYears.entries()) {
    const sentId = `b-sent-${String(index)}`;
    const receivedId = `b-received-${String(index)}`;
    const sentMessageId = `${sentId}@example.invalid`;
    const target = index % 2 === 0
      ? 'riley.one@example.invalid'
      : 'riley.two@example.invalid';
    outlookRows.push(indexRow(sentId, year, 'sent', target, { messageId: sentMessageId }));
    outlookRows.push(indexRow(receivedId, year, 'received', target, {
      inReplyTo: sentMessageId,
    }));
    outlookBodies.push(contentRow(
      sentId,
      'I love you. Can we meet tomorrow to discuss the house payment and budget? I am following up.',
    ));
    outlookBodies.push(contentRow(
      receivedId,
      'Yes, I can meet. I understand and will bring the account details. That joke was funny.',
    ));
  }
  outlookRows.push(indexRow('mixed', 2022, 'sent', 'morgan@example.invalid', { mixed: true }));
  outlookBodies.push(contentRow('mixed', 'This should be excluded because another recipient is present.'));
  outlookRows.push(indexRow('empty', 2022, 'received', 'morgan@example.invalid'));
  outlookBodies.push(contentRow('empty', ''));
  outlookRows.push(indexRow('automated', 2022, 'received', 'morgan@example.invalid'));
  outlookBodies.push(contentRow('automated', 'This is an automated message. Manage preferences or unsubscribe.'));
  outlookRows.push(indexRow('duplicate', 2021, 'sent', 'morgan@example.invalid'));
  outlookBodies.push(contentRow(
    'duplicate',
    `I love you and I am checking in.\u2028This has been hard. Could you call tomorrow?\n> old quoted text`,
  ));
  await writeNdjson(outlookIndex, outlookRows);
  await writeNdjson(outlookContent, outlookBodies, true);
  await writeNdjson(gmailIndex, []);
  await writeNdjson(gmailContent, [], true);
  return {
    root,
    paths: {
      contextJson,
      contextSummary,
      reviewedCorrections,
      supplementalCorrections,
      reviewedResults,
      outlookIndex,
      outlookContent,
      gmailIndex,
      gmailContent,
    },
    contextJsonSha256: sha256(contextValue),
    contextSummarySha256: sha256(summaryValue),
  };
}

void test('trial binds context, uses exact addresses, authored regions, and source-scoped replies', async () => {
  const data = await fixture();
  const result = await analyzeRelationshipMeaningTrial({
    paths: data.paths,
    expectedContextJsonSha256: data.contextJsonSha256,
    expectedContextSummarySha256: data.contextSummarySha256,
    relationshipAAddresses: ['morgan@example.invalid'],
    relationshipBAddresses: ['riley.one@example.invalid', 'riley.two@example.invalid'],
  });
  assert.equal(result.relationshipA.counts.qualifyingAuthoredMessages, 8);
  assert.equal(result.relationshipB.counts.qualifyingAuthoredMessages, 8);
  assert.equal(result.relationshipA.counts.directRepliesByOther, 4);
  assert.equal(result.relationshipB.counts.directRepliesByOther, 4);
  assert.equal(result.relationshipA.exclusions.mixedRecipient, 1);
  assert.equal(result.relationshipA.exclusions.emptyAuthoredRegion, 1);
  assert.equal(result.relationshipA.exclusions.automatedOrServiceProse, 1);
  assert.equal(result.relationshipA.exclusions.duplicateMaterial, 1);
  assert.ok(result.relationshipA.messages.every((message) =>
    !message.authoredText.includes('old quoted text')));
  assert.equal(result.sourceArchivesRead, false);
  assert.equal(result.contactsPayloadsRead, false);
  assert.equal(result.calendarPayloadsRead, false);
  assert.equal(result.attachmentMetadataRead, false);
  assert.equal(result.attachmentBinariesRead, false);
});

void test('trial stops on a context hash mismatch', async () => {
  const data = await fixture();
  await assert.rejects(
    analyzeRelationshipMeaningTrial({
      paths: data.paths,
      expectedContextJsonSha256: '0'.repeat(64),
      expectedContextSummarySha256: data.contextSummarySha256,
      relationshipAAddresses: ['morgan@example.invalid'],
      relationshipBAddresses: ['riley.one@example.invalid', 'riley.two@example.invalid'],
    }),
    /SHA-256 binding failed/u,
  );
});

void test('reports are bounded, masked, offline, path-safe, and packeted', async () => {
  const data = await fixture();
  const result = await analyzeRelationshipMeaningTrial({
    paths: data.paths,
    expectedContextJsonSha256: data.contextJsonSha256,
    expectedContextSummarySha256: data.contextSummarySha256,
    relationshipAAddresses: ['morgan@example.invalid'],
    relationshipBAddresses: ['riley.one@example.invalid', 'riley.two@example.invalid'],
  });
  const outputDirectory = join(data.root, 'answers');
  const packetDirectory = join(data.root, 'packets');
  const report = await writeRelationshipMeaningTrialReports(result, {
    outputDirectory,
    packetDirectory,
    now: new Date('2026-01-02T03:04:05Z'),
  });
  assert.deepEqual(
    report.outputFiles.map((path) => path.slice(outputDirectory.length + 1)).sort(),
    [...relationshipTrialOutputNames].sort(),
  );
  assert.ok(report.packetSizeBytes < 15 * 1024 * 1024);
  assert.equal(report.packetEntryCount, relationshipTrialOutputNames.length + 2);
  for (const name of ['overview.html', 'helen.html', 'relationship-b.html', 'comparison.html', 'evidence.html']) {
    const html = await readFile(join(outputDirectory, name), 'utf8');
    assert.match(html, /data-revealed="false"/u);
    assert.match(html, /Reveal on this device/u);
    assert.match(html, /connect-src 'none'/u);
    assert.doesNotMatch(html, /https?:\/\//u);
    assert.doesNotMatch(html, /Morgan Example|Riley Example/u);
  }
  const method = await readFile(join(outputDirectory, 'method.md'), 'utf8');
  assert.match(method, /```mermaid/u);
  assert.doesNotMatch(method, /\/(?:Users|home)\//u);
  const provenance = JSON.parse(
    await readFile(join(outputDirectory, 'provenance.json'), 'utf8'),
  ) as Record<string, unknown>;
  assert.equal(provenance.sourceArchivesRead, false);
  assert.equal(provenance.contactsPayloadsRead, false);
  assert.equal(provenance.calendarPayloadsRead, false);
  assert.equal(provenance.financialRecordsRead, false);
  assert.equal(provenance.attachmentMetadataRead, false);
  assert.equal(provenance.attachmentBinariesRead, false);
});
