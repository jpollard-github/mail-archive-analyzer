import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const PHASE4_FILES = new Set([
  'correspondence-archaeology-summary.phase4.bounded.json', 'review-context.phase4.bounded.json',
  'correspondence-archaeology-supplement.json', 'ghostlynks-correspondence-candidates.json',
  'lost-contact.review.json', 'bulk-heuristic.review.json', 'evidence-semantics.review.json',
  'archaeology-derivation-config.review.json', 'mail-correspondence-archaeology-report.html',
  'mail-correspondence-archaeology-supplement.html',
]);
const EARLY_NAMES = new Set(['00-index.md', '01-who-and-person-fragmentation.md', '02-gmail-2016-2019.md', '03-friends-cliff.md', '04-life-categories.md', '05-phase-4-review-findings.md', '06-phase-5-charter.md', '07-phase-4-7-corrections.md']);
const DEEP_EXTRACTION_QUALITY_FILES = new Set([
  'deep-context/resource-preflight.json',
  'deep-context/probes/outlook-message.json',
  'deep-context/probes/outlook-contacts.json',
  'deep-context/probes/outlook-calendar.json',
  'deep-context/probes/gmail-message.json',
  'deep-context/probes/google-contacts.json',
  'deep-context/probes/google-calendar.json',
  'deep-context/probes/olm-attachment-reference.json',
  'deep-context/probes/gmail-attachment-mime.json',
  'deep-context/probes/probe-decision.json',
  'deep-context/outlook/extraction-summary.json',
  'deep-context/outlook/contacts-summary.json',
  'deep-context/outlook/calendar-summary.json',
  'deep-context/gmail/extraction-summary.json',
  'deep-context/gmail/contacts-summary.json',
  'deep-context/gmail/calendar-summary.json',
  'deep-context/segmentation-validation.json',
  'deep-context/thread-header-evidence-summary.json',
  'deep-context/deep-context-reconciliation.json',
  'deep-context/deep-context-quality-report.html',
  'deep-context/deep-extraction-quality-samples.json',
  'deep-context/deep-extraction-storage-manifest.json',
  'self-identities.deep-review.json',
  'person-resolution-preflight.json',
]);
const DEEP_CONTEXT_INTEGRITY_FILES = new Set([
  'deep-context/probes/google-contacts.json',
  'deep-context/probes/google-calendar.json',
  'deep-context/probes/probe-decision.json',
  'deep-context/outlook/extraction-summary.json',
  'deep-context/outlook/body-representation-audit.json',
  'deep-context/outlook/contacts-summary.json',
  'deep-context/outlook/calendar-summary.json',
  'deep-context/outlook/attachment-reference-reconciliation.json',
  'deep-context/gmail/extraction-summary.json',
  'deep-context/gmail/contacts-summary.json',
  'deep-context/gmail/google-contacts-property-reconciliation.json',
  'deep-context/gmail/calendar-summary.json',
  'deep-context/gmail/google-calendar-line-audit.json',
  'deep-context/segmentation-validation.json',
  'deep-context/thread-header-evidence-summary.json',
  'deep-context/thread-evidence-before-after.json',
  'deep-context/identity-evidence-summary.json',
  'deep-context/identity-evidence-before-after.json',
  'deep-context/deep-context-reconciliation.json',
  'deep-context/message-coverage-exceptions.json',
  'deep-context/message-coverage-exceptions-report.html',
  'deep-context/person-resolution-evidence-quality-report.html',
  'deep-context/deep-context-quality-report.html',
  'deep-context/deep-extraction-quality-samples.json',
  'deep-context/deep-extraction-storage-manifest.json',
  'self-identities.deep-review.json',
  'person-resolution-preflight.json',
]);
const DEEP_CONTEXT_INTEGRITY_CLOSEOUT_FILES = new Set([
  'deep-context/outlook/extraction-summary.json',
  'deep-context/outlook/body-representation-audit.json',
  'deep-context/outlook/contacts-summary.json',
  'deep-context/outlook/contact-field-coverage-audit.json',
  'deep-context/outlook/calendar-summary.json',
  'deep-context/outlook/attachment-reference-reconciliation.json',
  'deep-context/gmail/extraction-summary.json',
  'deep-context/gmail/contacts-summary.json',
  'deep-context/gmail/google-contacts-property-reconciliation.json',
  'deep-context/gmail/calendar-summary.json',
  'deep-context/gmail/google-calendar-line-audit.json',
  'deep-context/failed-representation-audit.json',
  'deep-context/failed-representation-review.html',
  'deep-context/canonical-markup-residue-audit.json',
  'deep-context/quality-selection-coverage.json',
  'deep-context/deep-extraction-quality-samples.json',
  'deep-context/deep-extraction-storage-manifest.json',
  'deep-context/deep-context-quality-report.html',
  'deep-context/segmentation-validation.json',
  'deep-context/thread-header-evidence-summary.json',
  'deep-context/thread-evidence-before-after.json',
  'deep-context/identity-evidence-summary.json',
  'deep-context/identity-evidence-before-after.json',
  'deep-context/identity-evidence-review.json',
  'deep-context/person-resolution-evidence-quality-report.html',
  'deep-context/deep-context-reconciliation.json',
  'deep-context/message-coverage-exceptions.json',
  'deep-context/message-coverage-exceptions-report.html',
  'deep-context/integrity-closeout.review.json',
  'deep-context/integrity-closeout-report.html',
  'self-identities.deep-review.json',
  'person-resolution-preflight.json',
]);
const PHASE5B_PERSON_RESOLUTION_FILES = new Set([
  'deep-context/phase5b-self-identity-delta.json',
  'deep-context/person-resolution/mailbox-entity-summary.json',
  'deep-context/person-resolution/person-resolution-candidates.json',
  'deep-context/person-resolution/person-resolution-candidate-evidence.ndjson.gz',
  'deep-context/person-resolution/candidate-inflation-audit.json',
  'deep-context/person-resolution/display-name-alias-signals.json',
  'deep-context/person-resolution/display-name-alias-signals-report.html',
  'deep-context/person-resolution/person-resolution-decision-template-metadata.json',
  'deep-context/person-resolution/person-resolution-reconciliation.json',
  'deep-context/person-resolution/person-resolution-review-report.html',
  'deep-context/person-resolution/phase5b-mailbox-first.completed.json',
  'deep-context/person-resolution/phase5b-mailbox-first-completed-report.html',
  'deep-context/correspondent-atlas-preview.json',
  'deep-context/correspondent-atlas-preview-report.html',
]);
const MAILBOX_ANALYSIS_CONTRACT_FILES = new Set([
  'deep-context/human-questions/phase5c-entry-gate.json',
  'deep-context/human-questions/phase5c-input-contract.json',
  'deep-context/human-questions/phase5c-metric-spec.json',
  'deep-context/human-questions/phase5c-input-contract-report.html',
  'deep-context/human-questions/phase5c-input-contract.completed.json',
  'deep-context/human-questions/diagnostic-privacy-review.json',
]);
const MAILBOX_ANALYSIS_RUN_STATE_SUMMARY =
  'deep-context/human-questions/mailbox-analysis-run-state-summary.json';
const MAILBOX_ANALYSIS_CONTRACT_MAX_BYTES = 2 * 1024 * 1024;
const FORBIDDEN_EXTENSIONS = new Set(['.olm', '.mbox', '.ics', '.vcf', '.vcard', '.pst', '.ost', '.bin', '.jpg', '.jpeg', '.png', '.gif', '.pdf', '.doc', '.docx']);

export function assertPrivatePacketAllowlisted(path: string, profile = 'phase4'): void {
  if (!new Set(['phase4', 'deep-extraction-quality', 'deep-context-integrity', 'deep-context-integrity-closeout', 'phase5b-person-resolution', 'mailbox-analysis-contract']).has(profile)) throw new Error(`Unknown private review profile: ${profile}`);
  if (!path || isAbsolute(path) || path.includes('\\') || path.split('/').some((part) => !part || part === '..')) throw new Error(`Private packet path is unsafe: ${path}`);
  if (path.toLocaleLowerCase('en-US').includes('private-data/') || FORBIDDEN_EXTENSIONS.has(extname(path).toLocaleLowerCase('en-US'))) throw new Error(`Private packet path is forbidden: ${path}`);
  const allowed = profile === 'phase4'
    ? PHASE4_FILES.has(path) || (path.startsWith('early-insights/') && EARLY_NAMES.has(path.slice('early-insights/'.length)))
    : profile === 'deep-extraction-quality'
      ? DEEP_EXTRACTION_QUALITY_FILES.has(path)
      : profile === 'deep-context-integrity'
        ? DEEP_CONTEXT_INTEGRITY_FILES.has(path)
        : profile === 'deep-context-integrity-closeout'
          ? DEEP_CONTEXT_INTEGRITY_CLOSEOUT_FILES.has(path)
          : profile === 'phase5b-person-resolution'
            ? PHASE5B_PERSON_RESOLUTION_FILES.has(path)
            : MAILBOX_ANALYSIS_CONTRACT_FILES.has(path)
              || path === MAILBOX_ANALYSIS_RUN_STATE_SUMMARY;
  if (!allowed) throw new Error(`Private packet path is outside the profile allowlist: ${path}`);
}

async function sha256(path: string): Promise<string> { return createHash('sha256').update(await readFile(path)).digest('hex'); }
function run(command: string, args: string[], cwd: string): string { const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }); if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr.trim() || result.stdout.trim() || 'unknown error'}`); return result.stdout; }
const timestampName = (date: Date): string => date.toISOString().replaceAll(':', '').replaceAll('-', '').replace(/\.\d{3}Z$/u, 'Z');

function assertBounded(value: unknown, name: string): void {
  const row = value as Record<string, unknown>; for (const key of ['bounded']) if (row[key] !== true) throw new Error(`${name} is not explicitly bounded.`);
  for (const key of ['containsAllMailboxIdentities', 'containsFullPrivateLookup', 'containsAllMessages', 'containsFullBodies']) if (row[key] !== false) throw new Error(`${name} does not explicitly exclude ${key}.`);
  if ('privateLookup' in row) throw new Error(`${name} contains a full private lookup.`); if (!row.selectionRules || !row.rowCountsBySection || !row.truncatedSections) throw new Error(`${name} lacks bounded selection metadata.`);
}

type HistoricalAnalysisStage = {
  stageId?: unknown;
  status?: unknown;
  outputPaths?: unknown;
  outputSizes?: unknown;
  outputDigests?: unknown;
  aggregateRecordCounts?: unknown;
};

const stringValue = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;

function normalizeWorkingPath(path: string, repositoryRoot: string): string {
  if (!isAbsolute(path)) {
    if (path.includes('\\') || path.split('/').some((part) => part === '..')) {
      throw new Error('Historical run-state contains an unsafe relative output path.');
    }
    return path.startsWith('working/') ? path : `working/${path}`;
  }
  const normalized = relative(repositoryRoot, path);
  if (
    normalized === '..'
    || normalized.startsWith(`..${sep}`)
    || isAbsolute(normalized)
    || !normalized.startsWith(`working${sep}`)
  ) throw new Error('Historical run-state output escapes the repository working directory.');
  return normalized.split(sep).join('/');
}

async function writeMailboxAnalysisRunStateSummary(
  workingRoot: string,
  destination: string,
): Promise<void> {
  const repositoryRoot = dirname(workingRoot);
  const sourcePath = join(
    workingRoot,
    'deep-context/human-questions/phase5c-run-state.json',
  );
  const metadata = await lstat(sourcePath);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error('Historical mailbox-analysis run state must be a regular file.');
  }
  const historical = JSON.parse(await readFile(sourcePath, 'utf8')) as {
    stages?: Record<string, HistoricalAnalysisStage>;
  };
  const stages = Object.entries(historical.stages ?? {})
    .sort(([left], [right]) => left.localeCompare(right, 'en-US'))
    .map(([stageKey, stage]) => {
      const outputPaths = Array.isArray(stage.outputPaths)
        ? stage.outputPaths.map((path) => normalizeWorkingPath(String(path), repositoryRoot))
        : [];
      const sizes = stage.outputSizes as Record<string, unknown> | undefined;
      const digests = stage.outputDigests as Record<string, unknown> | undefined;
      return {
        stageId: stringValue(stage.stageId, stageKey),
        status: stringValue(stage.status, 'unknown'),
        aggregateRecordCounts: stage.aggregateRecordCounts ?? {},
        outputs: outputPaths.map((path, index) => {
          const historicalPath = (stage.outputPaths as unknown[])[index];
          const historicalKey = stringValue(historicalPath, '');
          return {
            path,
            sizeBytes: Number(sizes?.[historicalKey] ?? 0),
            sha256: stringValue(digests?.[historicalKey], ''),
          };
        }),
      };
    });
  const summary = {
    version: 1,
    sourceArtifact: 'working/deep-context/human-questions/phase5c-run-state.json',
    pathRepresentation: 'repository-relative',
    originalRunStateIncluded: false,
    stages,
  };
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await writeFile(destination, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
}

function collectKnownPrivateTokens(value: unknown, tokens: Set<string>): void {
  if (typeof value === 'string') {
    const normalized = value.trim().toLocaleLowerCase('en-US');
    if (normalized.includes('@') || normalized.length >= 6) tokens.add(normalized);
  } else if (Array.isArray(value)) {
    for (const item of value) collectKnownPrivateTokens(item, tokens);
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectKnownPrivateTokens(item, tokens);
    }
  }
}

async function knownPrivateTokens(repositoryRoot: string): Promise<Set<string>> {
  const tokens = new Set<string>();
  const path = join(repositoryRoot, 'private-data/mail-identities.json');
  try {
    const metadata = await lstat(path);
    if (!metadata.isFile() || metadata.isSymbolicLink()) return tokens;
    collectKnownPrivateTokens(JSON.parse(await readFile(path, 'utf8')), tokens);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return tokens;
}

async function assertContractPacketTextSafe(
  staging: string,
  archiveEntries: string[],
  repositoryRoot: string,
): Promise<void> {
  const tokens = await knownPrivateTokens(repositoryRoot);
  for (const path of archiveEntries) {
    if (path === 'manifest.json') continue;
    const text = await readFile(join(staging, path), 'utf8');
    if (
      /(?:^|["'\s])\/(?:Users|home)\//u.test(text)
      || /[A-Za-z]:\\(?:Users|Documents and Settings)\\/u.test(text)
    ) throw new Error('Mailbox-analysis contract packet contains an absolute user path.');
    if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.test(text)) {
      throw new Error('Mailbox-analysis contract packet contains an email-address pattern.');
    }
    const normalized = text.toLocaleLowerCase('en-US');
    if ([...tokens].some((token) => normalized.includes(token))) {
      throw new Error('Mailbox-analysis contract packet contains a known private token.');
    }
  }
}

export async function exportPrivateAnalysisReview(options: { workingRoot?: string; outputDirectory?: string; profile?: string; now?: Date; maxBytes?: number; allowOversize?: boolean } = {}): Promise<{ packetPath: string; archiveEntryCount: number; hashedPayloadEntryCount: number; sizeBytes: number }> {
  const workingRoot = resolve(options.workingRoot ?? 'working'); const outputDirectory = resolve(options.outputDirectory ?? join(workingRoot, 'review-packets')); const profile = options.profile ?? 'phase4'; const now = options.now ?? new Date(); const maxBytes = profile === 'mailbox-analysis-contract' ? MAILBOX_ANALYSIS_CONTRACT_MAX_BYTES : options.maxBytes ?? (profile === 'deep-extraction-quality' || profile === 'deep-context-integrity' || profile === 'deep-context-integrity-closeout' || profile === 'phase5b-person-resolution' ? 25 * 1024 * 1024 : 15 * 1024 * 1024);
  if (profile === 'mailbox-analysis-contract' && options.allowOversize === true) {
    throw new Error('The mailbox-analysis contract packet has no oversize override.');
  }
  let selected: string[];
  if (profile === 'phase4') {
    const earlyDirectory = join(workingRoot, 'early-insights'); const earlyNames = (await readdir(earlyDirectory)).filter((name) => /^0\d-[a-z0-9-]+\.md$/u.test(name)).sort(); if (JSON.stringify(earlyNames) !== JSON.stringify([...EARLY_NAMES].sort())) throw new Error('Private packet requires exactly the eight expected early-insight files.');
    selected = [...PHASE4_FILES, ...earlyNames.map((name) => `early-insights/${name}`)].sort();
    assertBounded(JSON.parse(await readFile(join(workingRoot, 'correspondence-archaeology-summary.phase4.bounded.json'), 'utf8')), 'bounded summary'); assertBounded(JSON.parse(await readFile(join(workingRoot, 'review-context.phase4.bounded.json'), 'utf8')), 'bounded review context');
  } else if (profile === 'deep-extraction-quality') {
    selected = [...DEEP_EXTRACTION_QUALITY_FILES].sort();
    assertBounded(JSON.parse(await readFile(join(workingRoot, 'deep-context/deep-extraction-quality-samples.json'), 'utf8')), 'deep extraction quality samples');
  } else if (profile === 'deep-context-integrity') {
    selected = [...DEEP_CONTEXT_INTEGRITY_FILES].sort();
    const bounded = JSON.parse(await readFile(join(workingRoot, 'deep-context/deep-extraction-quality-samples.json'), 'utf8')) as Record<string, unknown>;
    assertBounded(bounded, 'deep context integrity samples');
    for (const key of ['containsAttachmentBytes', 'containsFullContacts', 'containsFullCalendar']) if (bounded[key] !== false) throw new Error(`Integrity samples do not explicitly exclude ${key}.`);
  } else if (profile === 'deep-context-integrity-closeout') {
    selected = [...DEEP_CONTEXT_INTEGRITY_CLOSEOUT_FILES].sort();
    const bounded = JSON.parse(await readFile(join(workingRoot, 'deep-context/deep-extraction-quality-samples.json'), 'utf8')) as Record<string, unknown>;
    assertBounded(bounded, 'deep context integrity closeout samples');
    for (const key of ['containsAttachmentBytes', 'containsFullContacts', 'containsFullCalendar']) if (bounded[key] !== false) throw new Error(`Integrity closeout samples do not explicitly exclude ${key}.`);
    const closeout = JSON.parse(await readFile(join(workingRoot, 'deep-context/integrity-closeout.review.json'), 'utf8')) as Record<string, unknown>;
    if (closeout.phase5BBlocked !== true || closeout.pendingDecisionCount !== closeout.decisionCount || closeout.acceptedDecisionCount !== 0) throw new Error('Integrity closeout review decisions are not all pending.');
  } else if (profile === 'phase5b-person-resolution') {
    selected = [...PHASE5B_PERSON_RESOLUTION_FILES].sort();
    const candidates = JSON.parse(await readFile(join(workingRoot, 'deep-context/person-resolution/person-resolution-candidates.json'), 'utf8')) as Record<string, unknown>;
    const aliasSignals = JSON.parse(await readFile(join(workingRoot, 'deep-context/person-resolution/display-name-alias-signals.json'), 'utf8')) as Record<string, unknown>;
    const atlas = JSON.parse(await readFile(join(workingRoot, 'deep-context/correspondent-atlas-preview.json'), 'utf8')) as Record<string, unknown>;
    assertBounded(candidates, 'Phase 5B person-resolution candidates');
    assertBounded(aliasSignals, 'Phase 5B display-name alias signals');
    assertBounded(atlas, 'Phase 5B correspondent atlas preview');
    for (const row of [candidates, aliasSignals, atlas]) {
      for (const key of ['containsAttachmentBytes', 'containsFullContacts', 'containsFullCalendar']) {
        if (row[key] !== false) throw new Error(`Phase 5B packet input does not explicitly exclude ${key}.`);
      }
    }
    const metadata = JSON.parse(await readFile(join(workingRoot, 'deep-context/person-resolution/person-resolution-decision-template-metadata.json'), 'utf8')) as Record<string, unknown>;
    if (metadata.humanDecisionContentsIncluded !== false || metadata.reviewerNotesIncluded !== false || metadata.acceptedCrossAddressMapCreated !== false) throw new Error('Phase 5B decision metadata violates the packet boundary.');
    const audit = JSON.parse(await readFile(join(workingRoot, 'deep-context/person-resolution/candidate-inflation-audit.json'), 'utf8')) as Record<string, unknown>;
    if (audit.passed !== true || audit.afterStateCorroboratingOnlyCandidateCount !== 0) throw new Error('Phase 5B candidate-inflation audit did not pass.');
    const completion = JSON.parse(await readFile(join(workingRoot, 'deep-context/person-resolution/phase5b-mailbox-first.completed.json'), 'utf8')) as Record<string, unknown>;
    if (completion.mailboxFirstPhase5CReady !== true || completion.personResolvedPhase5CReady !== false || completion.phase5CStartedAutomatically !== false) throw new Error('Phase 5B mailbox-first completion boundary is invalid.');
  } else if (profile === 'mailbox-analysis-contract') {
    selected = [...MAILBOX_ANALYSIS_CONTRACT_FILES].sort();
  } else {
    throw new Error(`Unknown private review profile: ${profile}`);
  }
  for (const path of selected) { assertPrivatePacketAllowlisted(path, profile); const absolute = resolve(workingRoot, path); const rel = relative(workingRoot, absolute); if (rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) throw new Error(`Private packet path escapes working root: ${path}`); const metadata = await lstat(absolute); if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error(`Private packet input must be a regular file: ${path}`); }
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 }); await chmod(outputDirectory, 0o700); const staging = join(outputDirectory, `.${profile}-${String(process.pid)}.tmp`); await rm(staging, { recursive: true, force: true }); await mkdir(staging, { recursive: true, mode: 0o700 });
  const archiveName = `mail-analysis-private-${profile}-${timestampName(now)}.zip`; const packetPath = join(outputDirectory, archiveName);
  try {
    const entries = []; for (const sourceRelativePath of selected) { const source = join(workingRoot, sourceRelativePath); const destination = join(staging, sourceRelativePath); await mkdir(dirname(destination), { recursive: true, mode: 0o700 }); await copyFile(source, destination); await chmod(destination, 0o600); const metadata = await stat(destination); entries.push({ packetPath: sourceRelativePath, sourceRelativePath: `working/${sourceRelativePath}`, privacyClassification: 'private-real-mail-metadata', containsRealPrivateData: true, safeToSharePublicly: false, sizeBytes: metadata.size, sha256: await sha256(destination) }); }
    if (profile === 'mailbox-analysis-contract') {
      const summaryPath = join(staging, MAILBOX_ANALYSIS_RUN_STATE_SUMMARY);
      await writeMailboxAnalysisRunStateSummary(workingRoot, summaryPath);
      const summaryMetadata = await stat(summaryPath);
      entries.push({
        packetPath: MAILBOX_ANALYSIS_RUN_STATE_SUMMARY,
        sourceRelativePath: `generated/${MAILBOX_ANALYSIS_RUN_STATE_SUMMARY}`,
        privacyClassification: 'private-derived-run-state-metadata',
        containsRealPrivateData: false,
        safeToSharePublicly: false,
        sizeBytes: summaryMetadata.size,
        sha256: await sha256(summaryPath),
      });
    }
    const notice = '# NOT SANITIZED — PRIVATE MAIL ANALYSIS\n\nThis packet contains bounded derived private analysis. It is not safe to share publicly. Source archives, full directed indexes, complete private lookup tables, full message bodies, full Calendar and Contacts streams, and binary attachments are excluded.\n'; await writeFile(join(staging, 'NOT-SANITIZED.md'), notice, { mode: 0o600 }); const noticeMetadata = await stat(join(staging, 'NOT-SANITIZED.md')); entries.push({ packetPath: 'NOT-SANITIZED.md', sourceRelativePath: 'generated/NOT-SANITIZED.md', privacyClassification: 'private-warning', containsRealPrivateData: true, safeToSharePublicly: false, sizeBytes: noticeMetadata.size, sha256: await sha256(join(staging, 'NOT-SANITIZED.md')) });
    const qualityStorage = profile === 'deep-extraction-quality' || profile === 'deep-context-integrity' || profile === 'deep-context-integrity-closeout' ? JSON.parse(await readFile(join(workingRoot, 'deep-context/deep-extraction-storage-manifest.json'), 'utf8')) as Record<string, unknown> : undefined;
    const uncompressedPayloadBytes = entries.reduce((sum, entry) => sum + entry.sizeBytes, 0); const archiveEntries = [...selected, ...(profile === 'mailbox-analysis-contract' ? [MAILBOX_ANALYSIS_RUN_STATE_SUMMARY] : []), 'NOT-SANITIZED.md', 'manifest.json'].sort(); const manifest = { generatedAt: now.toISOString(), profile, archiveEntryCount: archiveEntries.length, hashedPayloadEntryCount: entries.length, manifestSelfHashIncluded: false, uncompressedPayloadBytes, archiveBytes: 0, archiveBytesSelfReference: 'The manifest is stored without compression; archiveBytes is iterated to an exact fixed point and the manifest itself is intentionally not hashed.', containsRealPrivateData: true, safeToSharePublicly: false, sourceArchivesIncluded: false, fullDirectedIndexesIncluded: false, messageContentStreamsIncluded: false, containsAllMailboxIdentities: false, containsFullPrivateLookup: false, containsAllMessages: false, containsFullBodies: false, containsExcerpts: false, containsEvidenceCards: false, containsPersonDecisionContents: false, containsPrivateSelfConfiguration: false, containsAttachmentBytes: false, containsFullContacts: false, containsFullCalendar: false, ...(qualityStorage === undefined ? {} : { rowAndExcerptCaps: qualityStorage.rowAndExcerptCaps, selectionRules: qualityStorage.selectionRules, truncationIndicators: qualityStorage.truncationIndicators, sourceCounts: qualityStorage.sourceCounts, archiveAndPayloadByteCounts: qualityStorage.archiveAndPayloadByteCounts }), files: entries };
    if (profile === 'mailbox-analysis-contract') {
      await assertContractPacketTextSafe(staging, archiveEntries, dirname(workingRoot));
    }
    let converged = false; for (let attempt = 0; attempt < 8; attempt += 1) { await writeFile(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 }); await rm(packetPath, { force: true }); run('zip', ['-q', packetPath, '--', ...archiveEntries.filter((entry) => entry !== 'manifest.json')], staging); run('zip', ['-0', '-q', packetPath, '--', 'manifest.json'], staging); const current = (await stat(packetPath)).size; if (current === manifest.archiveBytes) { converged = true; break; } manifest.archiveBytes = current; } if (!converged) throw new Error('Private packet archiveBytes did not converge.');
    const listing = run('unzip', ['-Z1', packetPath], staging).split('\n').filter(Boolean).sort(); if (JSON.stringify(listing) !== JSON.stringify(archiveEntries)) throw new Error('Private packet ZIP listing differs from the allowlist.'); const metadata = await stat(packetPath); const archivedManifest = JSON.parse(run('unzip', ['-p', packetPath, 'manifest.json'], staging)) as typeof manifest; if (archivedManifest.archiveBytes !== metadata.size) throw new Error('Manifest archiveBytes does not match the final archive.'); if (archivedManifest.archiveEntryCount !== archiveEntries.length || archivedManifest.hashedPayloadEntryCount !== entries.length) throw new Error('Private packet manifest counts do not match the archive.'); for (const entry of entries) { const archived = spawnSync('unzip', ['-p', packetPath, entry.packetPath], { cwd: staging, maxBuffer: 10 * 1024 * 1024 }); if (archived.status !== 0 || createHash('sha256').update(archived.stdout).digest('hex') !== entry.sha256) throw new Error('Private packet payload hash verification failed.'); } run('unzip', ['-tqq', packetPath], staging); if (metadata.size > maxBytes && !options.allowOversize) { await rm(packetPath, { force: true }); throw new Error(`Private packet is ${String(metadata.size)} bytes, above the ${String(maxBytes)} byte cap; pass the explicit oversize override to proceed.`); } await chmod(packetPath, 0o600); return { packetPath, archiveEntryCount: archiveEntries.length, hashedPayloadEntryCount: entries.length, sizeBytes: metadata.size };
  } finally { await rm(staging, { recursive: true, force: true }); }
}

export const privatePacketBasename = (path: string): string => basename(path);
