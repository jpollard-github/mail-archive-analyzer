import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { assertPrivatePacketAllowlisted, exportPrivateAnalysisReview } from '../../src/lib/private-analysis-review.js';
import { buildCorrespondentAtlasPreview } from '../../src/analysis/correspondent-atlas.js';
import { completeMailboxAnalysisReadiness } from '../../src/analysis/mailbox-readiness.js';
import { buildDisplayNameAliasSignals } from '../../src/identity/alias-signals.js';
import {
  preparePersonResolutionDecisions,
  supersedeUntouchedPersonResolutionDecisions,
  validatePersonResolutionDecisionBindings,
} from '../../src/identity/decisions.js';
import { buildMailboxEntityIndex } from '../../src/identity/mailbox-index.js';
import {
  defaultPersonResolutionPaths,
  sha256File,
  type PersonResolutionPaths,
} from '../../src/identity/paths.js';
import { buildPersonResolutionCandidates } from '../../src/identity/person-candidates.js';
import { reconcilePersonResolution } from '../../src/identity/reconciliation.js';
import { validatePersonResolutionEntry } from '../../src/identity/self-identities.js';
import { generateCorrespondentAtlasPreviewReport } from '../../src/reporting/correspondent-atlas-report.js';
import { generatePersonResolutionReviewReport } from '../../src/reporting/person-resolution-report.js';
import type { MailboxEntity, PersonResolutionCandidateFile } from '../../src/identity/model.js';

const mailbox = (address: string, name?: string): Record<string, unknown> => ({
  address,
  normalizedAddress: address,
  domain: 'example.invalid',
  ...(name ? { rawName: name, name } : {}),
});
const outlook = (
  id: string,
  address: string | undefined,
  name: string | undefined,
  date: string,
  direction: string,
  folderPath = 'Inbox',
): Record<string, unknown> => ({
  sourceEntryPath: `fixture/${id}`,
  folderPath,
  recordedAt: { value: date, year: Number(date.slice(0, 4)), timezone: 'unknown' },
  ...(address ? { sender: mailbox(address, name) } : { sender: { name } }),
  to: [mailbox('self@example.invalid', 'Example Owner')],
  cc: [],
  bcc: [],
  direction,
  correspondentKeys: address ? [address] : [`name:${String(name).toLocaleLowerCase('en-US')}`],
  parseStatus: 'complete',
  warnings: [],
});
const gmail = (
  ordinal: number,
  address: string,
  name: string,
  direction: string,
): Record<string, unknown> => ({
  source: 'gmail-takeout',
  sourceArchiveId: 'fixture-archive',
  sourceMemberId: 'fixture-member',
  sourceOrdinal: ordinal,
  recordedAt: {
    raw: '2021-02-03T10:00:00+00:00',
    year: 2021,
    month: 2,
    day: 3,
    hour: 10,
    minute: 0,
    second: 0,
    timezone: 'explicit-offset',
  },
  sender: mailbox(address, name),
  to: [mailbox('self@example.invalid', 'Example Owner')],
  cc: [],
  bcc: [],
  gmailLabels: ['Inbox', 'Life'],
  parseStatus: 'complete',
  warnings: [],
  direction,
  correspondentKeys: [address],
});
async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
async function writeRows(path: string, rows: unknown[], compressed = false): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const text = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  await writeFile(path, compressed ? gzipSync(Buffer.from(text)) : text, { mode: 0o600 });
}
function readGzipRows<T>(path: string): T[] {
  const result = spawnSync('gzip', ['-dc', path], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  return result.stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function fixture(root: string): Promise<PersonResolutionPaths> {
  const workingRoot = join(root, 'working');
  const deepRoot = join(workingRoot, 'deep-context');
  const resolutionRoot = join(deepRoot, 'person-resolution');
  const privateRoot = join(root, 'private-data');
  const paths: PersonResolutionPaths = {
    ...defaultPersonResolutionPaths(),
    workingRoot,
    deepRoot,
    resolutionRoot,
    runState: join(deepRoot, 'run-state.json'),
    closeoutCompleted: join(deepRoot, 'integrity-closeout.completed.json'),
    closeoutCompletedReport: join(deepRoot, 'integrity-closeout-completed-report.html'),
    identities: join(privateRoot, 'mail-identities.json'),
    legacyPersonMap: join(privateRoot, 'person-email-map.json'),
    outlookDirected: join(workingRoot, 'message-correspondents-directed.ndjson'),
    gmailDirected: join(workingRoot, 'gmail-message-directed.ndjson'),
    outlookContacts: join(deepRoot, 'outlook/contacts.ndjson.gz'),
    gmailContacts: join(deepRoot, 'gmail/contacts.ndjson.gz'),
    identityEvidence: join(deepRoot, 'identity-evidence.ndjson.gz'),
    identityEvidenceReview: join(deepRoot, 'identity-evidence-review.json'),
    archaeologyEnriched: join(workingRoot, 'correspondence-archaeology-enriched-summary.json'),
    aliasReview: join(workingRoot, 'correspondent-alias-review.json'),
    selfIdentityDelta: join(deepRoot, 'phase5b-self-identity-delta.json'),
    mailboxEntities: join(resolutionRoot, 'mailbox-entities.ndjson.gz'),
    mailboxSummary: join(resolutionRoot, 'mailbox-entity-summary.json'),
    candidates: join(resolutionRoot, 'person-resolution-candidates.json'),
    candidateEvidence: join(resolutionRoot, 'person-resolution-candidate-evidence.ndjson.gz'),
    candidateInflationAudit: join(resolutionRoot, 'candidate-inflation-audit.json'),
    displayNameAliasSignals: join(resolutionRoot, 'display-name-alias-signals.json'),
    displayNameAliasSignalsReport: join(resolutionRoot, 'display-name-alias-signals-report.html'),
    reconciliation: join(resolutionRoot, 'person-resolution-reconciliation.json'),
    reviewReport: join(resolutionRoot, 'person-resolution-review-report.html'),
    atlasPreview: join(deepRoot, 'correspondent-atlas-preview.json'),
    atlasReport: join(deepRoot, 'correspondent-atlas-preview-report.html'),
    decisions: join(resolutionRoot, 'person-resolution.decisions.json'),
    decisionMetadata: join(resolutionRoot, 'person-resolution-decision-template-metadata.json'),
    supersededDecisionsRoot: join(resolutionRoot, 'superseded'),
    mailboxFirstCompleted: join(resolutionRoot, 'phase5b-mailbox-first.completed.json'),
    mailboxFirstCompletedReport: join(resolutionRoot, 'phase5b-mailbox-first-completed-report.html'),
    acceptedPersonMap: join(resolutionRoot, 'accepted-person-map.json'),
  };
  await writeJson(paths.closeoutCompleted, {
    decisionCount: 28,
    decisionCounts: { accepted: 28, pending: 0, rejected: 0, deferred: 0 },
    evidenceReviewedCount: 28,
    safetyAcknowledgedCount: 7,
    authorizePhase5B: true,
    validationPassed: true,
    evidenceCurrent: true,
    packetValidationPassed: true,
    integrityAuditsPassed: true,
    phase5BReady: true,
    phase5BAuthorizedByHuman: true,
    phase5BStartedAutomatically: false,
    boundedReasonCodes: [],
  });
  await writeFile(paths.closeoutCompletedReport, '<html data-private-revealed="false"></html>');
  await writeJson(paths.identities, {
    version: 1,
    identities: [{ label: 'Example Owner', addresses: ['self@example.invalid'], aliases: [] }],
  });
  await writeJson(paths.legacyPersonMap, {
    version: 1,
    people: [{
      personId: 'explicit-example-person',
      displayName: 'Explicit Example',
      addressKeys: ['manual-one@example.invalid', 'manual-two@example.invalid'],
    }],
  });
  const outlookRows: unknown[] = [
    outlook('same-outlook', 'same@example.invalid', 'Same Mailbox', '2020-01-01', 'received'),
    outlook('person-a', 'person-a@example.invalid', 'Example Person', '2020-02-01', 'received', 'Friends'),
    outlook('person-b', 'person-b@example.invalid', 'Example Person', '2020-03-01', 'received'),
    outlook('person-c', 'person-c@example.invalid', 'Different Person', '2040-03-01', 'received'),
    outlook('mismatch', 'mismatch@example.invalid', 'Mismatch Person', '2020-04-01', 'received'),
    outlook('service', 'support@example.invalid', 'Example Support', '2020-05-01', 'received'),
    outlook('organization', 'organization@example.invalid', 'Example Organization', '2020-06-01', 'received'),
    outlook('shared', 'shared@example.invalid', 'Shared Office', '2020-07-01', 'received'),
    outlook('role', 'office@example.invalid', 'Role Office', '2020-08-01', 'received'),
    outlook('manual-one', 'manual-one@example.invalid', 'Explicit Example', '2020-09-01', 'received'),
    outlook('manual-two', 'manual-two@example.invalid', 'Explicit Example', '2021-09-01', 'received'),
    outlook('alias-old', 'alias-old@example.invalid', 'Alias Example', '2010-01-01', 'received'),
    outlook('alias-new', 'alias-new@example.invalid', 'Alias Example', '2018-01-01', 'received'),
    outlook('exact-only-old', 'exact-only-old@example.invalid', 'Name Only Pair', '2000-01-01', 'received'),
    outlook('exact-only-new', 'exact-only-new@example.invalid', 'Name Only Pair', '2020-01-01', 'received'),
    outlook('name-timeline-one', 'name-timeline-one@example.invalid', 'Name Timeline Pair', '2020-01-01', 'received'),
    outlook('name-timeline-two', 'name-timeline-two@example.invalid', 'Name Timeline Pair', '2021-01-01', 'received'),
    outlook('name-folder-old', 'name-folder-old@example.invalid', 'Name Folder Pair', '2000-01-01', 'received', 'Friends'),
    outlook('name-folder-new', 'name-folder-new@example.invalid', 'Name Folder Pair', '2020-01-01', 'received', 'Friends'),
    outlook('name-all-one', 'name-all-one@example.invalid', 'Name All Pair', '2020-01-01', 'received', 'Friends'),
    outlook('name-all-two', 'name-all-two@example.invalid', 'Name All Pair', '2021-01-01', 'received', 'Friends'),
    outlook('component-third', 'component-third@example.invalid', 'Alias Example', '2019-01-01', 'received'),
    outlook('signature-only', 'envelope@example.invalid', 'Envelope Example', '2020-10-01', 'received'),
    outlook('name-only', undefined, 'Name Only Example', '2020-11-01', 'unknown'),
    outlook('tiny-received', 'tiny@example.invalid', 'Tiny Ratio', '2020-12-01', 'received'),
    {
      ...outlook('tiny-sent', 'self@example.invalid', 'Example Owner', '2021-01-01', 'sent'),
      to: [mailbox('tiny@example.invalid', 'Tiny Ratio')],
      correspondentKeys: ['tiny@example.invalid'],
    },
  ];
  for (let index = 0; index < 12; index += 1) {
    const sent = index % 2 === 0;
    outlookRows.push(sent ? {
      ...outlook(`strong-${String(index)}`, 'self@example.invalid', 'Example Owner', `2021-${String(index + 1).padStart(2, '0')}-01`, 'sent'),
      to: [mailbox('strong@example.invalid', 'Strong Reciprocal')],
      correspondentKeys: ['strong@example.invalid'],
    } : outlook(`strong-${String(index)}`, 'strong@example.invalid', 'Strong Reciprocal', `2021-${String(index + 1).padStart(2, '0')}-01`, 'received'));
  }
  const gmailRows = [
    gmail(1, 'same@example.invalid', 'Same Mailbox', 'received'),
    gmail(2, 'person-a@example.invalid', 'Example Person', 'received'),
  ];
  await writeRows(paths.outlookDirected, outlookRows);
  await writeRows(paths.gmailDirected, gmailRows);
  const contact = (id: string, addresses: string[], displayName: string, organization = '') => ({
    stableSourceIdentity: id,
    displayName,
    organization,
    emailAddresses: addresses.map((address) => ({ address, validAddressShape: true })),
    sourceParseStatus: 'complete',
  });
  await writeRows(paths.outlookContacts, [
    contact('contact-a-b', ['person-a@example.invalid', 'person-b@example.invalid'], 'Example Person'),
    contact('contact-b-c', ['person-b@example.invalid', 'person-c@example.invalid'], 'Mixed Names'),
    contact('contact-mismatch-a', ['mismatch@example.invalid', 'person-a@example.invalid'], 'Mismatch Pair'),
    contact('contact-service-org', ['support@example.invalid', 'organization@example.invalid'], 'Example Support', 'Example Organization'),
    contact('contact-shared-role', ['shared@example.invalid', 'office@example.invalid'], 'Shared Office', 'Example Organization'),
    contact('contact-self-a', ['self@example.invalid', 'person-a@example.invalid'], 'Owner and Person'),
  ], true);
  await writeRows(paths.gmailContacts, [], true);
  await writeRows(paths.identityEvidence, [
    { evidenceType: 'signature-address', source: 'outlook', address: 'signature-only@example.invalid', sourceMessageIdentity: 'sig-only', personMergeAsserted: false },
    { evidenceType: 'signature-address', source: 'outlook', address: 'mismatch@example.invalid', sourceMessageIdentity: 'mismatch', personMergeAsserted: false },
    { evidenceType: 'signature-phone', source: 'outlook', phone: '+1-555-0100', sourceMessageIdentity: 'phone', personMergeAsserted: false },
    { evidenceType: 'calendar-organizer', source: 'google-calendar', address: 'calendar@example.invalid', personMergeAsserted: false },
  ], true);
  await writeJson(paths.identityEvidenceReview, {
    samples: [{
      addresses: ['mismatch@example.invalid'],
      footerAdjacent: true,
      multipleDistinctAddresses: false,
      multipleDistinctPhones: false,
      addressRepeatedAcrossDistinctSenderEnvelopes: false,
      phoneRepeatedAcrossDistinctSenderEnvelopes: false,
      signatureAddressDiffersFromSenderAddress: true,
      senderEnvelopeMatchesSignatureAddress: false,
      reviewMarkers: ['service-or-legal-marker'],
    }],
  });
  await writeJson(paths.archaeologyEnriched, {
    lostContactCandidates: [{
      key: 'person-a@example.invalid',
      candidateClass: 'strong-dormant-reciprocal',
      monthsSinceLastObservation: 36,
      score: 8,
    }],
  });
  await writeJson(paths.aliasReview, {
    version: 1,
    automaticMergesApplied: false,
    candidates: [{
      reason: 'same-normalized-display-name',
      keys: [
        'alias-old@example.invalid',
        'alias-new@example.invalid',
        'component-third@example.invalid',
      ],
    }, {
      reason: 'same-normalized-display-name',
      keys: ['exact-only-old@example.invalid', 'exact-only-new@example.invalid'],
    }, {
      reason: 'same-normalized-display-name',
      keys: ['name-timeline-one@example.invalid', 'name-timeline-two@example.invalid'],
    }, {
      reason: 'same-normalized-display-name',
      keys: ['name-folder-old@example.invalid', 'name-folder-new@example.invalid'],
    }, {
      reason: 'same-normalized-display-name',
      keys: ['name-all-one@example.invalid', 'name-all-two@example.invalid'],
    }],
  });
  await writeJson(paths.runState, { version: 1, stages: { synthetic: { status: 'complete' } } });
  await writeJson(paths.selfIdentityDelta, {
    version: 1,
    addedCount: 0,
    sourceArchivesReopened: false,
    attachmentBinaryAccessed: false,
  });
  return paths;
}

async function buildAll(paths: PersonResolutionPaths): Promise<void> {
  assert.equal((await validatePersonResolutionEntry(paths)).passed, true);
  await buildMailboxEntityIndex({ paths });
  await buildPersonResolutionCandidates({ paths });
  await reconcilePersonResolution({ paths });
  await generatePersonResolutionReviewReport({ paths });
  await buildCorrespondentAtlasPreview({ paths });
  await generateCorrespondentAtlasPreviewReport({ paths });
  await completeMailboxAnalysisReadiness({ paths, now: new Date('2026-07-24T12:15:00Z') });
}

void test('mailbox entities align exact addresses without claiming people or converting name-only rows', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-entities-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await buildMailboxEntityIndex({ paths });
  const rows = readGzipRows<MailboxEntity>(paths.mailboxEntities);
  const same = rows.find((row) => row.normalizedAddress === 'same@example.invalid');
  assert.ok(same);
  assert.equal(same.sourcePresence, 'shared');
  assert.equal(same.reconciliation.mailboxEqualityClaimsNaturalPerson, false);
  assert.equal(rows.some((row) => row.normalizedAddress.includes('name-only')), false);
  assert.equal(rows.find((row) => row.normalizedAddress === 'self@example.invalid')?.authoritativeSelf, true);
  assert.equal(rows.find((row) => row.normalizedAddress === 'manual-one@example.invalid')?.authoritativeManualPersonMap, true);
});

void test('candidate formation is pairwise, conservative, and retains self, signature, service, conflict, and contradiction boundaries', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-candidates-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await buildMailboxEntityIndex({ paths });
  await buildPersonResolutionCandidates({ paths });
  const entities = readGzipRows<MailboxEntity>(paths.mailboxEntities);
  const byAddress = new Map(entities.map((row) => [row.normalizedAddress, row.mailboxId]));
  const file = JSON.parse(await readFile(paths.candidates, 'utf8')) as PersonResolutionCandidateFile;
  const hasPair = (left: string, right: string): boolean => file.candidates.some((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get(left) ?? '')
      && candidate.memberMailboxIds.includes(byAddress.get(right) ?? ''));
  assert.equal(hasPair('person-a@example.invalid', 'person-b@example.invalid'), true);
  assert.equal(hasPair('person-b@example.invalid', 'person-c@example.invalid'), true);
  assert.equal(hasPair('person-a@example.invalid', 'person-c@example.invalid'), false);
  assert.equal(hasPair('alias-old@example.invalid', 'alias-new@example.invalid'), false);
  assert.equal(hasPair('exact-only-old@example.invalid', 'exact-only-new@example.invalid'), false);
  assert.equal(hasPair('name-timeline-one@example.invalid', 'name-timeline-two@example.invalid'), false);
  assert.equal(hasPair('name-folder-old@example.invalid', 'name-folder-new@example.invalid'), false);
  assert.equal(hasPair('name-all-one@example.invalid', 'name-all-two@example.invalid'), false);
  assert.equal(file.candidates.some((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('self@example.invalid') ?? '')), false);
  assert.equal(file.candidates.some((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('signature-only@example.invalid') ?? '')), false);
  const mismatch = file.candidates.find((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('mismatch@example.invalid') ?? ''));
  assert.ok(mismatch?.cautionFlags.includes('signature-risk-evidence'));
  const service = file.candidates.find((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('support@example.invalid') ?? ''));
  assert.equal(service?.suggestedReviewDisposition, 'service-or-organization');
  const shared = file.candidates.find((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('shared@example.invalid') ?? ''));
  assert.equal(shared?.suggestedReviewDisposition, 'shared-or-role-mailbox');
  const contradiction = file.candidates.find((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('person-c@example.invalid') ?? ''));
  assert.ok((contradiction?.contradictions.length ?? 0) > 0);
  assert.ok(file.candidates.some((candidate) =>
    candidate.cautionFlags.includes('mailbox-in-multiple-candidates')));
  const explicit = file.candidates.find((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('manual-one@example.invalid') ?? ''));
  assert.equal(explicit?.evidenceStrengthTier, 'authoritative');
  const contactAndName = file.candidates.find((candidate) =>
    candidate.memberMailboxIds.includes(byAddress.get('person-a@example.invalid') ?? '')
    && candidate.memberMailboxIds.includes(byAddress.get('person-b@example.invalid') ?? ''));
  assert.equal(contactAndName?.suggestedReviewDisposition, 'likely-same-person');
  assert.ok(contactAndName);
  assert.equal(contactAndName.accepted, false);
  assert.equal(contactAndName.evidenceReasons.find((row) =>
    row.type === 'contact-co-membership')?.tier, 'candidate-forming');
  assert.equal(contactAndName.evidenceReasons.find((row) =>
    row.type === 'exact-compatible-display-name')?.tier, 'corroborating-only');
  assert.deepEqual(
    file.candidates.map((candidate) => (candidate as unknown as { accepted: boolean }).accepted),
    Array(file.candidates.length).fill(false),
  );
  const audit = JSON.parse(await readFile(paths.candidateInflationAudit, 'utf8')) as {
    passed: boolean;
    after: { candidatesWithoutIndependentCandidateFormingEvidence: number };
  };
  assert.equal(audit.passed, true);
  assert.equal(audit.after.candidatesWithoutIndependentCandidateFormingEvidence, 0);
  const signals = await buildDisplayNameAliasSignals({ paths }) as {
    groups: Array<{ mailboxCount: number; candidateDecisionRequired: boolean }>;
    influencesMergedPersonTotals: boolean;
  };
  assert.ok(signals.groups.some((group) => group.mailboxCount === 3));
  assert.equal(signals.groups.some((group) => group.candidateDecisionRequired), false);
  assert.equal(signals.influencesMergedPersonTotals, false);
});

void test('decision template is create-once and hash-bound, reports are masked, and reconciliation blocks accepted merging', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-decisions-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await buildAll(paths);
  const template = await preparePersonResolutionDecisions({ paths, now: new Date('2026-07-24T12:00:00Z') });
  assert.equal(template.decisions.every((row) => row.decision === 'pending' && !row.evidenceReviewed), true);
  assert.equal(template.acceptedCrossAddressMapCreated, false);
  assert.equal((await validatePersonResolutionDecisionBindings({ paths })).passed, true);
  await assert.rejects(preparePersonResolutionDecisions({ paths }), /EEXIST/u);
  const report = await readFile(paths.reviewReport, 'utf8');
  const atlasReport = await readFile(paths.atlasReport, 'utf8');
  assert.match(report, /data-private-revealed="false"/u);
  assert.match(report, /TextDecoder\('utf-8',\{fatal:true\}\)/u);
  assert.doesNotMatch(report, /https?:\/\//u);
  assert.match(atlasReport, /data-private-revealed="false"/u);
  const reconciliation = JSON.parse(await readFile(paths.reconciliation, 'utf8')) as Record<string, unknown>;
  assert.equal(reconciliation.passed, true);
  assert.equal(reconciliation.acceptedCrossAddressPersonMapCreated, false);
  assert.equal(reconciliation.pendingCandidatesInfluenceMergedPersonTotals, false);
  assert.equal(reconciliation.displayNameAliasSignalsInfluenceMergedPersonTotals, false);
  const completion = JSON.parse(await readFile(paths.mailboxFirstCompleted, 'utf8')) as {
    mailboxFirstPhase5CReady: boolean;
    personResolvedPhase5CReady: boolean;
    phase5CStartedAutomatically: boolean;
  };
  assert.equal(completion.mailboxFirstPhase5CReady, true);
  assert.equal(completion.personResolvedPhase5CReady, false);
  assert.equal(completion.phase5CStartedAutomatically, false);
});

void test('untouched decision supersession is hash-bound and preserves the original, while human edits refuse supersession', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-supersede-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await buildAll(paths);
  const template = await preparePersonResolutionDecisions({
    paths,
    now: new Date('2026-07-24T12:00:00Z'),
  });
  const originalHash = await sha256File(paths.decisions);
  const superseded = await supersedeUntouchedPersonResolutionDecisions({
    paths,
    now: new Date('2026-07-24T12:20:00Z'),
    expectedOriginalSha256: originalHash,
    expectedCandidateCount: template.decisions.length,
  });
  assert.equal(superseded.noHumanDecisionsLost, true);
  assert.equal(await sha256File(superseded.supersededTemplatePath), originalHash);
  const companion = JSON.parse(await readFile(superseded.companionMetadataPath, 'utf8')) as {
    reason: string;
    noHumanDecisionsLost: boolean;
  };
  assert.equal(companion.reason, 'candidate-forming-rule-correction');
  assert.equal(companion.noHumanDecisionsLost, true);
  assert.ok((await readdir(paths.supersededDecisionsRoot)).length >= 2);

  const editedRoot = await mkdtemp(join(tmpdir(), 'phase5b-supersede-edited-'));
  context.after(async () => rm(editedRoot, { recursive: true, force: true }));
  const editedPaths = await fixture(editedRoot);
  await buildAll(editedPaths);
  const edited = await preparePersonResolutionDecisions({
    paths: editedPaths,
    now: new Date('2026-07-24T12:00:00Z'),
  });
  const first = edited.decisions[0];
  assert.ok(first);
  first.reviewerNote = 'Synthetic reviewed note';
  await writeJson(editedPaths.decisions, edited);
  const editedHash = await sha256File(editedPaths.decisions);
  await assert.rejects(
    supersedeUntouchedPersonResolutionDecisions({
      paths: editedPaths,
      expectedOriginalSha256: editedHash,
      expectedCandidateCount: edited.decisions.length,
    }),
    /human-edits-or-state-mismatch/u,
  );
});

void test('an empty corrected decision queue is valid and mailbox-first readiness remains non-person-resolved', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-empty-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await writeJson(paths.legacyPersonMap, { version: 1, people: [] });
  await writeRows(paths.outlookContacts, [], true);
  await writeRows(paths.gmailContacts, [], true);
  await writeJson(paths.aliasReview, {
    version: 1,
    automaticMergesApplied: false,
    candidates: [],
  });
  await buildAll(paths);
  const candidateFile = JSON.parse(await readFile(
    paths.candidates,
    'utf8',
  )) as PersonResolutionCandidateFile;
  assert.equal(candidateFile.candidateCount, 0);
  const template = await preparePersonResolutionDecisions({
    paths,
    now: new Date('2026-07-24T12:30:00Z'),
  });
  assert.deepEqual(template.decisions, []);
  assert.equal((await validatePersonResolutionDecisionBindings({ paths })).passed, true);
  const completion = JSON.parse(await readFile(paths.mailboxFirstCompleted, 'utf8')) as {
    mailboxFirstPhase5CReady: boolean;
    personResolvedPhase5CReady: boolean;
    pendingCandidateCount: number;
  };
  assert.equal(completion.mailboxFirstPhase5CReady, true);
  assert.equal(completion.personResolvedPhase5CReady, false);
  assert.equal(completion.pendingCandidateCount, 0);
});

void test('atlas preserves source counts and volume-aware support excludes tiny perfect reciprocity', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-atlas-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await buildAll(paths);
  const atlas = JSON.parse(await readFile(paths.atlasPreview, 'utf8')) as {
    sections: {
      highestSustainedReciprocalMailboxRelationships: {
        outlook: Array<{ mailboxId: string }>;
        gmail: Array<{ mailboxId: string }>;
      };
    };
    pendingCandidatesUsedAsAcceptedPeople: boolean;
    sourceSeparationRule: string;
  };
  const entities = readGzipRows<MailboxEntity>(paths.mailboxEntities);
  const strongId = entities.find((row) => row.normalizedAddress === 'strong@example.invalid')?.mailboxId;
  const tinyId = entities.find((row) => row.normalizedAddress === 'tiny@example.invalid')?.mailboxId;
  const outlookRows = atlas.sections.highestSustainedReciprocalMailboxRelationships.outlook;
  assert.ok(outlookRows.some((row) => row.mailboxId === strongId));
  assert.equal(outlookRows.some((row) => row.mailboxId === tinyId), false);
  assert.deepEqual(atlas.sections.highestSustainedReciprocalMailboxRelationships.gmail, []);
  assert.equal(atlas.pendingCandidatesUsedAsAcceptedPeople, false);
  assert.match(atlas.sourceSeparationRule, /remain separate/u);
});

void test('Phase 5B private packet is capped, hashed, allowlisted, and excludes complete lookups and decisions', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5b-packet-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const paths = await fixture(root);
  await buildAll(paths);
  await preparePersonResolutionDecisions({ paths, now: new Date('2026-07-24T12:00:00Z') });
  const packet = await exportPrivateAnalysisReview({
    workingRoot: paths.workingRoot,
    outputDirectory: join(paths.workingRoot, 'review-packets'),
    profile: 'phase5b-person-resolution',
    now: new Date('2026-07-24T12:30:00Z'),
  });
  assert.ok(packet.sizeBytes < 25 * 1024 * 1024);
  const listingResult = spawnSync('unzip', ['-Z1', packet.packetPath], { encoding: 'utf8' });
  assert.equal(listingResult.status, 0);
  const listing = listingResult.stdout.trim().split('\n');
  assert.ok(listing.includes('manifest.json'));
  assert.ok(listing.includes('NOT-SANITIZED.md'));
  assert.ok(listing.includes('deep-context/person-resolution/candidate-inflation-audit.json'));
  assert.ok(listing.includes('deep-context/person-resolution/display-name-alias-signals.json'));
  assert.ok(listing.includes('deep-context/person-resolution/phase5b-mailbox-first.completed.json'));
  assert.equal(listing.some((path) => path.includes('mailbox-entities.ndjson.gz')), false);
  assert.equal(listing.some((path) => path.endsWith('person-resolution.decisions.json')), false);
  assert.equal(listing.some((path) => path.includes('/superseded/')), false);
  assert.equal(listing.some((path) => /private-data|attachment|message-content|contacts\.ndjson|calendar-events|identity-evidence\.ndjson/u.test(path)), false);
  for (const path of listing.filter((path) => path !== 'manifest.json' && path !== 'NOT-SANITIZED.md')) {
    assert.doesNotThrow(() => assertPrivatePacketAllowlisted(path, 'phase5b-person-resolution'));
  }
  const manifestResult = spawnSync('unzip', ['-p', packet.packetPath, 'manifest.json'], { encoding: 'utf8' });
  assert.equal(manifestResult.status, 0);
  const manifest = JSON.parse(manifestResult.stdout) as Record<string, unknown>;
  assert.equal(manifest.containsAttachmentBytes, false);
  assert.equal(manifest.containsAllMailboxIdentities, false);
  assert.equal(manifest.containsFullPrivateLookup, false);
  assert.equal(manifest.containsFullBodies, false);
});

void test('default Phase 5B paths contain no source-archive or attachment-binary access path', () => {
  const serialized = JSON.stringify(defaultPersonResolutionPaths());
  assert.doesNotMatch(serialized, /\.(?:olm|mbox|pst|ost|ics|vcf|vcard|bin)\b/iu);
  assert.doesNotMatch(serialized, /attachments?\.ndjson|physical-attachment|message-content/iu);
});
