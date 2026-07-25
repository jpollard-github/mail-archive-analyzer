import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  abruptCliffCandidate,
  activeMonthDensity,
  assertPhase5CInputPathAllowed,
  buildPhase5CInputDefinitions,
  buildQuestionFeasibility,
  defaultPhase5CPaths,
  emptyWholeMonthGap,
  exactTerminalFriendsFolder,
  gapPattern,
  generatePhase5CInputContractReport,
  gradualFadeCandidate,
  inclusiveObservedSpanMonths,
  inventoryPhase5CInput,
  PHASE5C_EXPECTED_COUNTS,
  PHASE5C_EXPECTED_GATE_VALUES,
  PHASE5C_EXPECTED_PHASE5B_HASHES,
  phase5CMetricSpecification,
  phase5CSha256File,
  question1Eligible,
  recurringExactContext,
  runPhase5CStage,
  validatePhase5CEntryGate,
  volumeAwareReciprocity,
  type Phase5CEntryGateResult,
  type Phase5CPaths,
} from '../src/lib/phase5c-mailbox-first.js';
import type {
  Phase5CInputDefinition,
  Phase5CInputInventoryRow,
  Phase5CNonprivateCounts,
} from '../src/model/phase5c-mailbox-first.js';

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

async function writeRows(
  path: string,
  rows: unknown[],
  compressed = false,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const text = rows.length === 0 ? '' : `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  await writeFile(path, compressed ? gzipSync(Buffer.from(text)) : text, { mode: 0o600 });
}

type EntryFixture = {
  paths: Phase5CPaths;
  expectedHashes: Record<string, string>;
  expectedCounts: Phase5CNonprivateCounts;
};

async function makeEntryFixture(root: string): Promise<EntryFixture> {
  const paths = defaultPhase5CPaths(root);
  await writeJson(paths.phase5BMailboxCompletion, PHASE5C_EXPECTED_GATE_VALUES);
  await writeJson(paths.phase5BMailboxSummary, {
    mailboxEntityCount: 3,
    sourcePresenceDistribution: {
      'gmail-only': 1,
      'outlook-only': 1,
      shared: 1,
    },
    authoritativeSelfEntityCount: 1,
    authoritativeManualMapEntityCount: 0,
  });
  await writeJson(paths.phase5BCandidates, { candidateCount: 0 });
  await writeJson(paths.phase5BAliasSignals, { signalGroupCount: 91 });
  await writeRows(join(paths.workingRoot, 'message-correspondents-directed.ndjson'), [
    { fixtureId: 'outlook-row-1' },
    { fixtureId: 'outlook-row-2' },
  ]);
  await writeRows(join(paths.workingRoot, 'gmail-message-directed.ndjson'), [
    { fixtureId: 'gmail-row-1' },
  ]);
  await writeRows(paths.phase5BCandidateEvidence, [], true);
  await writeJson(paths.phase5BRunState, { version: 1, stages: {} });
  await writeJson(paths.phase5BDecisionMetadata, { version: 1, pendingCount: 0 });
  await writeJson(paths.phase5BDecisionTemplate, { version: 1, decisions: [] });
  const completionRelative =
    'deep-context/person-resolution/phase5b-mailbox-first.completed.json';
  const expectedHashes = {
    [completionRelative]: await phase5CSha256File(paths.phase5BMailboxCompletion),
  };
  return {
    paths,
    expectedHashes,
    expectedCounts: {
      mailboxEntities: 3,
      gmailOnlyMailboxEntities: 1,
      outlookOnlyMailboxEntities: 1,
      sharedMailboxEntities: 1,
      authoritativeSelfEntities: 1,
      authoritativeManualMapMailboxEntities: 0,
      outlookDirectedRows: 2,
      gmailDirectedRows: 1,
      candidateRows: 0,
      candidateEvidenceRows: 0,
      aliasSignalGroups: 91,
    },
  };
}

void test('Phase 5B entry contract uses exact field names and fixed packet hashes', () => {
  assert.equal(Object.keys(PHASE5C_EXPECTED_GATE_VALUES).length, 20);
  assert.equal(PHASE5C_EXPECTED_GATE_VALUES.mailboxFirstPhase5CReady, true);
  assert.equal(PHASE5C_EXPECTED_GATE_VALUES.personResolvedPhase5CReady, false);
  assert.deepEqual(PHASE5C_EXPECTED_GATE_VALUES.reasonCodes, []);
  assert.equal(Object.hasOwn(PHASE5C_EXPECTED_GATE_VALUES, 'phase5CReady'), false);
  assert.equal(Object.keys(PHASE5C_EXPECTED_PHASE5B_HASHES).length, 10);
  assert.equal(
    PHASE5C_EXPECTED_PHASE5B_HASHES[
      'deep-context/person-resolution/phase5b-mailbox-first.completed.json'
    ],
    'f012402587ce383536df0097a838b04f0345820b4602ea71989a4f1c5083a295',
  );
});

void test('entry gate binds counts, zero candidates, alias boundary, and rejects stale or obsolete fields', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5c-entry-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const fixture = await makeEntryFixture(root);
  const options = {
    paths: fixture.paths,
    expectedHashes: fixture.expectedHashes,
    expectedCounts: fixture.expectedCounts,
    decisionBindingResult: { passed: true, reasonCodes: [], pendingCount: 0 },
  };
  const passed = await validatePhase5CEntryGate(options);
  assert.equal(passed.passed, true);
  assert.deepEqual(passed.currentNonprivateCounts, fixture.expectedCounts);
  assert.equal(passed.currentNonprivateCounts.candidateRows, 0);
  assert.equal(passed.currentNonprivateCounts.aliasSignalGroups, 91);
  assert.equal(passed.hashBindings.every((row) => row.matches), true);

  const stale = await validatePhase5CEntryGate({
    ...options,
    expectedHashes: Object.fromEntries(
      Object.keys(fixture.expectedHashes).map((path) => [path, '0'.repeat(64)]),
    ),
  });
  assert.equal(stale.passed, false);
  assert.equal(
    stale.reasonCodes.some((code) => code.startsWith('phase5c-entry-hash-mismatch:')),
    true,
  );

  await writeJson(fixture.paths.phase5BMailboxCompletion, {
    ...PHASE5C_EXPECTED_GATE_VALUES,
    phase5CReady: true,
  });
  const obsolete = await validatePhase5CEntryGate({
    ...options,
    expectedHashes: {},
  });
  assert.equal(obsolete.passed, false);
  assert.equal(
    obsolete.reasonCodes.includes('phase5c-entry-obsolete-gate-field:phase5CReady'),
    true,
  );
});

void test('production expected nonprivate count binding is exact', () => {
  assert.deepEqual(PHASE5C_EXPECTED_COUNTS, {
    mailboxEntities: 2476,
    gmailOnlyMailboxEntities: 1022,
    outlookOnlyMailboxEntities: 1258,
    sharedMailboxEntities: 196,
    authoritativeSelfEntities: 9,
    authoritativeManualMapMailboxEntities: 0,
    outlookDirectedRows: 8046,
    gmailDirectedRows: 12427,
    candidateRows: 0,
    candidateEvidenceRows: 0,
    aliasSignalGroups: 91,
  });
});

void test('path allowlist rejects archives, attachment binaries, and paths outside derived inputs', () => {
  const root = '/fixture-repository';
  assert.doesNotThrow(() =>
    assertPhase5CInputPathAllowed(
      join(root, 'working/deep-context/mailbox-summary.json'),
      root,
    ));
  assert.doesNotThrow(() =>
    assertPhase5CInputPathAllowed(join(root, 'private-data/person-email-map.json'), root));
  assert.throws(() =>
    assertPhase5CInputPathAllowed(join(root, 'private-data/mail.olm'), root));
  assert.throws(() =>
    assertPhase5CInputPathAllowed(join(root, 'working/deep-context/attachments/item.bin'), root));
  assert.throws(() =>
    assertPhase5CInputPathAllowed(join(root, 'tracked/input.json'), root));
});

void test('schema inventory emits schema and counts without sample values', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5c-schema-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'working/fictional.ndjson');
  await writeRows(path, [{
    stableId: 'opaque-fixture-001',
    nested: { count: 2 },
    privateFixtureValue: 'fictional-secret-value',
  }]);
  const definition: Phase5CInputDefinition = {
    contractId: 'fictional-schema',
    path,
    required: true,
    containerType: 'ndjson',
    sourceScope: 'phase5a',
    requiredFieldPaths: ['stableId', 'nested.count'],
    privateContentClassification: 'private-existing-derived-input',
  };
  const inventory = await inventoryPhase5CInput(definition, root);
  assert.equal(inventory.rowCount, 1);
  assert.deepEqual(inventory.requiredFieldPathsAbsent, []);
  assert.equal(inventory.schemaFieldPathsObserved.includes('nested.count'), true);
  assert.equal(JSON.stringify(inventory).includes('fictional-secret-value'), false);
});

const suitableInventory = (contractId: string): Phase5CInputInventoryRow => ({
  contractId,
  path: `working/fictional/${contractId}.json`,
  exists: true,
  regularFile: true,
  symbolicLink: false,
  byteSize: 10,
  sha256: 'a'.repeat(64),
  compressionContainerType: 'json',
  rowCount: null,
  sourceScope: 'phase5a',
  schemaFieldPathsObserved: [],
  requiredFieldPathsPresent: [],
  requiredFieldPathsAbsent: [],
  privateContentClassification: 'private-existing-derived-input',
  sourceArchivePath: false,
  attachmentBinaryPath: false,
  suitabilityReasonCodes: [],
});

void test('question feasibility is mailbox-first and Questions 6, 7, and 8 fail closed', async () => {
  const definitions = await buildPhase5CInputDefinitions(
    defaultPhase5CPaths('/fixture-repository'),
  );
  const inventory = definitions
    .filter((row) => row.contractId !== 'explicit-private-person-map')
    .map((row) => suitableInventory(row.contractId));
  const feasibility = buildQuestionFeasibility(inventory, PHASE5C_EXPECTED_COUNTS);
  assert.deepEqual(feasibility.map((row) => row.status), [
    'ready', 'ready', 'ready', 'partial', 'partial',
    'partial', 'partial', 'partial', 'partial', 'ready',
  ]);
  assert.equal(feasibility[5]?.reasonCodes.includes(
    'legal-block-and-service-prose-exclusion-not-fail-closed',
  ), true);
  assert.equal(feasibility[6]?.reasonCodes.includes('thread-evidence-is-noncanonical'), true);
  assert.equal(feasibility[7]?.reasonCodes.includes(
    'explicit-no-contact-boundary-evidence-unavailable',
  ), true);

  const withoutSegmentation = inventory.filter((row) =>
    row.contractId !== 'segmentation-validation');
  const failClosed = buildQuestionFeasibility(withoutSegmentation, PHASE5C_EXPECTED_COUNTS);
  assert.equal(failClosed[5]?.status, 'blocked');
  assert.equal(failClosed[6]?.status, 'blocked');
});

void test('identity units preserve exact mailboxes, explicit maps, fragmentation warnings, and sources', () => {
  const specification = phase5CMetricSpecification(0);
  assert.match(specification.identityUnits.exactMailbox, /not a natural-person claim/u);
  assert.match(specification.identityUnits.explicitMappedPerson, /creates or modifies no map/u);
  assert.match(specification.identityUnits.unresolvedFragmentationSignal, /cannot merge rows/u);
  assert.equal(specification.identityUnits.authoritativeManualMapMailboxEntityCount, 0);
  assert.equal(specification.sourceBoundariesRemainSeparate, true);
  assert.equal(specification.combinedRowsAllowedOnlyForExactMailboxOrExistingExplicitMap, true);
  assert.equal(specification.realResultsCalculated, false);
});

void test('metric v1 implements reciprocity, support thresholds, and month arithmetic', () => {
  assert.equal(volumeAwareReciprocity(8, 2), 0.4);
  assert.equal(volumeAwareReciprocity(0, 0), 0);
  assert.equal(question1Eligible({
    qualifyingMessageCount: 10,
    activeMonthCount: 4,
    sentCount: 2,
    receivedCount: 2,
  }), true);
  assert.equal(question1Eligible({
    qualifyingMessageCount: 9,
    activeMonthCount: 4,
    sentCount: 2,
    receivedCount: 2,
  }), false);
  assert.equal(inclusiveObservedSpanMonths('2020-01', '2020-12'), 12);
  assert.equal(activeMonthDensity(3, 12), 0.25);
  assert.equal(emptyWholeMonthGap('2020-01', '2021-02'), 12);
  assert.deepEqual(gapPattern(12), { longGap: true, revival: true });
  assert.deepEqual(gapPattern(6), { longGap: false, revival: true });
});

void test('cliff and fade rules exclude archive-boundary artifacts', () => {
  assert.equal(abruptCliffCandidate({
    preWindowCount: 8,
    postWindowCount: 2,
    furtherObservableMonths: 6,
    archiveBoundaryCaution: false,
  }), true);
  assert.equal(abruptCliffCandidate({
    preWindowCount: 8,
    postWindowCount: 2,
    furtherObservableMonths: 6,
    archiveBoundaryCaution: true,
  }), false);
  assert.equal(gradualFadeCandidate({
    sixMonthWindowCounts: [10, 7, 5],
    abruptBoundaryPresent: false,
    archiveBoundaryCaution: false,
  }), true);
  assert.equal(gradualFadeCandidate({
    sixMonthWindowCounts: [10, 7, 5],
    abruptBoundaryPresent: true,
    archiveBoundaryCaution: false,
  }), false);
});

void test('folder, context, Gmail-year, and bounded-text contracts are exact', () => {
  assert.equal(exactTerminalFriendsFolder('Projects/Friends'), true);
  assert.equal(exactTerminalFriendsFolder(' projects / FRIENDS '), true);
  assert.equal(exactTerminalFriendsFolder('Projects/Best Friends'), false);
  assert.equal(exactTerminalFriendsFolder('Friends Archive'), false);
  assert.equal(recurringExactContext(['Context A', 'Context A']), false);
  assert.equal(recurringExactContext(['Context A', 'Context B']), true);
  const specification = phase5CMetricSpecification();
  assert.deepEqual(specification.question5.calendarYears, [2016, 2017, 2018, 2019]);
  assert.equal(specification.question5.humanLookingClassifierInvented, false);
  assert.deepEqual(specification.laterBoundedTextCaps, {
    maximumStoredExcerptCharacters: 800,
    maximumRenderedExcerptCharacters: 400,
    maximumEvidenceCardsPerResultRow: 3,
    maximumResultRowsPerQuestionSection: 30,
    maximumEvidenceCardsAcrossFinalPacket: 400,
    maximumCompressedPrivatePacketBytes: 25 * 1024 * 1024,
    completeMessageBodyAllowed: false,
    completeCorrespondenceHistoryAllowed: false,
    activeHtmlAllowed: false,
  });
});

void test('separate Phase 5C run-state is private, idempotent, stale-refusing, and leaves Phase 5B untouched', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5c-state-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const phase5BState = join(root, 'working/deep-context/run-state.json');
  const phase5CState = join(
    root,
    'working/deep-context/human-questions/phase5c-run-state.json',
  );
  const input = join(root, 'working/fictional-input.json');
  const implementation = join(root, 'tracked-implementation.ts');
  const output = join(root, 'working/deep-context/human-questions/fictional-output.json');
  await writeJson(phase5BState, { version: 1, phase: 'five-b' });
  await writeJson(input, { count: 1 });
  await writeFile(implementation, 'export const version = 1;\n');
  const phase5BBefore = await phase5CSha256File(phase5BState);
  let executions = 0;
  const run = () => runPhase5CStage({
    statePath: phase5CState,
    stageId: 'phase5c-entry-gate',
    implementationVersion: '1',
    implementationPaths: [implementation],
    inputs: [{ id: 'fictional', path: input }],
    outputPaths: [output],
    execute: async () => {
      executions += 1;
      await writeJson(output, { status: 'fictional-complete' });
      return { aggregateRecordCounts: { rows: 1 } };
    },
  });
  assert.equal((await run()).reused, false);
  assert.equal((await run()).reused, true);
  assert.equal(executions, 1);
  assert.equal(await phase5CSha256File(phase5BState), phase5BBefore);
  const state = JSON.parse(await readFile(phase5CState, 'utf8')) as Record<string, unknown>;
  assert.equal(state.stateScope, 'phase5c-only');
  assert.equal(state.phase5BRunStatePathIncluded, false);
  assert.equal((await stat(phase5CState)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(phase5CState))).mode & 0o777, 0o700);
  await writeJson(input, { count: 2 });
  await assert.rejects(run, /phase5c-stage-stale-input-refused/u);
});

void test('contract report contains no supplied row values and blocks external access', () => {
  const entry = {
    passed: true,
    exactFieldNamesRequired: Object.keys(PHASE5C_EXPECTED_GATE_VALUES),
    gateFieldValueMatches: Object.fromEntries(
      Object.keys(PHASE5C_EXPECTED_GATE_VALUES).map((field) => [field, true]),
    ),
    hashBindings: [{ matches: true }],
  } as Phase5CEntryGateResult;
  const inventory = [{
    ...suitableInventory('fictional-contract'),
    schemaFieldPathsObserved: ['displayName', 'nested.value'],
  }];
  const questions = buildQuestionFeasibility([], PHASE5C_EXPECTED_COUNTS);
  const report = generatePhase5CInputContractReport({
    entry,
    inventory,
    questions,
    phase5BRunStateUnchanged: true,
    phase5BDecisionBindingPreserved: true,
  });
  assert.equal(report.includes('private-fixture-person'), false);
  assert.match(report, /Content-Security-Policy/u);
  assert.match(report, /default-src 'none'/u);
  assert.match(report, /No Phase 5C human-question analysis has started/u);
  assert.match(report, /ready/u);
  assert.match(report, /partial/u);
  assert.match(report, /blocked/u);
});

void test('tracked Phase 5C fixture source uses fictional values only', async () => {
  const source = await readFile(new URL(import.meta.url), 'utf8');
  assert.equal(source.includes(['@', 'gmail.com'].join('')), false);
  assert.equal(source.includes(['@', 'outlook.com'].join('')), false);
  assert.equal(source.includes('private-fixture-person'), true);
});

void test('run-state implementation rejects non-Phase-5C stage IDs', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'phase5c-state-id-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const implementation = join(root, 'implementation.ts');
  await writeFile(implementation, 'export const version = 1;\n');
  await assert.rejects(
    runPhase5CStage({
      statePath: join(root, 'phase5c-run-state.json'),
      stageId: 'phase5a-closeout' as 'phase5c-entry-gate',
      implementationVersion: '1',
      implementationPaths: [implementation],
      inputs: [],
      outputPaths: [],
      execute: () => Promise.resolve({ aggregateRecordCounts: {} }),
    }),
    /phase5c-stage-id-not-allowed/u,
  );
});
