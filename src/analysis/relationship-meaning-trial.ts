import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { createGunzip } from 'node:zlib';

export type RelationshipKey = 'relationship-a' | 'relationship-b';
export type MessageDirection = 'sent' | 'received';
export type SourceName = 'outlook' | 'gmail';

export type RelationshipTrialPaths = {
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

export type RelationshipTrialOptions = {
  paths?: Partial<RelationshipTrialPaths>;
  expectedContextJsonSha256: string;
  expectedContextSummarySha256: string;
  relationshipAAddresses: readonly string[];
  relationshipBAddresses: readonly string[];
};

type AddressValue = {
  address?: unknown;
  normalizedAddress?: unknown;
};

type MessageIndexRow = {
  stableSourceIdentity?: unknown;
  contentRecordId?: unknown;
  messageId?: unknown;
  inReplyTo?: unknown;
  references?: unknown;
  recordedAt?: {
    value?: unknown;
    raw?: unknown;
    year?: unknown;
    month?: unknown;
    day?: unknown;
  };
  direction?: unknown;
  sender?: AddressValue;
  to?: AddressValue[];
  cc?: AddressValue[];
  bcc?: AddressValue[];
  correspondentKeys?: unknown;
  folderPath?: unknown;
  gmailLabels?: unknown;
  sourceParseStatus?: unknown;
  representationStatus?: unknown;
};

type ContentSpan = {
  kind?: unknown;
  start?: unknown;
  end?: unknown;
  confidence?: unknown;
  reasonCode?: unknown;
};

type MessageContentRow = {
  contentRecordId?: unknown;
  normalizedSubject?: unknown;
  canonicalText?: unknown;
  canonicalTextSource?: unknown;
  segmentation?: { spans?: ContentSpan[] };
  sourceParseStatus?: unknown;
  representationStatus?: unknown;
};

type ContextPerson = {
  id?: unknown;
  name?: unknown;
  rolesToUser?: unknown;
  relationshipStart?: unknown;
  relationshipEnd?: unknown;
  roleChanges?: unknown;
  knownEmailAddresses?: unknown;
  knownFacts?: unknown;
  memoriesInterpretations?: unknown;
  changesOverTime?: unknown;
  questionsToTest?: unknown;
  doNotInferNotes?: unknown;
  confidence?: unknown;
};

type HumanContext = {
  people?: ContextPerson[];
  timeline?: unknown[];
  places?: unknown[];
  channels?: unknown[];
  hypotheses?: unknown[];
};

export const THEME_NAMES = [
  'affection',
  'difficulty',
  'validation',
  'practical-help',
  'coordination',
  'financial',
  'question',
  'follow-up',
  'conflict',
  'repair',
  'humor',
  'brief-reply',
] as const;

export type ThemeName = (typeof THEME_NAMES)[number];

const THEME_PATTERNS: Readonly<Record<Exclude<ThemeName, 'brief-reply'>, RegExp>> = {
  affection: /\b(?:love|miss you|honey|sweetheart|xoxo|kiss|hug|dear)\b/iu,
  difficulty: /\b(?:hard|difficult|stress|worr|sad|afraid|scared|problem|struggl|overwhelm|sick|pain|crisis)\w*/iu,
  validation: /\b(?:i understand|i hear you|that makes sense|sorry you|proud of you|you are right|i agree|must be hard)\b/iu,
  'practical-help': /\b(?:send|bring|pick up|drop off|call|appointment|schedule|reservation|directions|confirm|forward|attached|help with)\b/iu,
  coordination: /\b(?:meet|schedule|calendar|today|tomorrow|tonight|weekend|flight|drive|house|work|office|school)\b/iu,
  financial: /\b(?:money|pay|paid|payment|bill|bank|account|credit|loan|mortgage|rent|cost|price|budget|tax|dollar)\w*\b|\$/iu,
  question: /\?|\b(?:what|why|how|when|where|could you|would you|can you|do you|did you|are you)\b/iu,
  'follow-up': /\b(?:following up|checking in|did you get|as i said|again|still|any update|let me know|haven't heard|have not heard)\b/iu,
  conflict: /\b(?:upset|angry|hurt|frustrat|disagree|argument|fight|unfair|blame|fault|should have|never listen|not okay)\w*/iu,
  repair: /\b(?:i(?: am|'m)? sorry|apolog|forgive|work this out|talk about|understand each other|make it right|resolve)\w*/iu,
  humor: /\b(?:haha|lol|funny|joke|laugh)\w*\b|(?:^|\s);?\)(?:\s|$)/iu,
};

const AUTOMATED_PROSE =
  /\b(?:unsubscribe|view this email in your browser|automated message|do not reply|manage preferences|privacy policy)\b/iu;
const LEGAL_PROSE =
  /\b(?:confidentiality notice|attorney-client|hereby|court filing|legal notice|settlement agreement)\b/iu;
const FORWARDED_AUTHORSHIP =
  /^(?:begin forwarded message|forwarded message|from:\s.+\n(?:sent|date):)/iu;
const SENSITIVE_EXCERPT =
  /\b(?:diagnos|medication|prescription|surgery|sexual|intercourse|nude|naked)\w*/iu;
const PEJORATIVE_EXCERPT =
  /\b(?:idiot|stupid|crazy|psycho|narcissist|sociopath|bitch|bastard)\b/iu;

export type PeriodDefinition = {
  id: string;
  label: string;
  startYear: number;
  endYear: number;
};

const PERIODS: Record<RelationshipKey, PeriodDefinition[]> = {
  'relationship-a': [
    { id: 'a-early', label: '2007–2013: early observed correspondence', startYear: 2007, endYear: 2013 },
    { id: 'a-middle', label: '2014–2018: middle observed correspondence', startYear: 2014, endYear: 2018 },
    { id: 'a-later', label: '2019–2023: later observed correspondence', startYear: 2019, endYear: 2023 },
    { id: 'a-current', label: '2024–2026: current observed correspondence', startYear: 2024, endYear: 2026 },
  ],
  'relationship-b': [
    { id: 'b-early', label: '2014–2015: coworker and dating period', startYear: 2014, endYear: 2015 },
    { id: 'b-married', label: '2016–2018: married, before Illinois', startYear: 2016, endYear: 2018 },
    { id: 'b-illinois', label: '2019–2023: Illinois period', startYear: 2019, endYear: 2023 },
    { id: 'b-separation', label: '2024–2026: separation and divorce period', startYear: 2024, endYear: 2026 },
  ],
};

export type QualifyingMessage = {
  id: string;
  relationship: RelationshipKey;
  source: SourceName;
  direction: MessageDirection;
  year: number;
  month: number | null;
  dateLabel: string;
  periodId: string;
  contentRecordId: string;
  messageId: string | null;
  inReplyTo: string | null;
  subject: string;
  folderOrLabels: string[];
  authoredText: string;
  wordCount: number;
  themes: ThemeName[];
};

export type ExclusionCounts = {
  unrelated: number;
  ambiguousDirection: number;
  mixedRecipient: number;
  missingContent: number;
  unreadableRepresentation: number;
  emptyAuthoredRegion: number;
  automatedOrServiceProse: number;
  legalProse: number;
  ambiguousAuthorship: number;
  exactCrossSourceOverlap: number;
  duplicateMaterial: number;
};

export type PeriodMetrics = {
  id: string;
  label: string;
  messages: number;
  sent: number;
  received: number;
  words: number;
  medianWords: number;
  themes: Record<ThemeName, number>;
  directRepliesByUser: number;
  directRepliesByOther: number;
  userDifficultyMessages: number;
  directRepliesToUserDifficulty: number;
  validatingRepliesToUserDifficulty: number;
  practicalRepliesToUserDifficulty: number;
  questionOrRedirectRepliesToUserDifficulty: number;
};

export type EvidenceExcerpt = {
  evidenceId: string;
  relationship: RelationshipKey;
  source: SourceName;
  direction: MessageDirection;
  dateLabel: string;
  periodLabel: string;
  subject: string;
  folderOrLabels: string[];
  selectionReasons: string[];
  authoredExcerpt: string;
  excerptUnicodeCharacters: number;
  contentRecordId: string;
};

export type RelationshipAnalysis = {
  key: RelationshipKey;
  contextPersonId: string;
  name: string;
  rolesToUser: string[];
  contextFieldCounts: Record<string, number>;
  addressCount: number;
  messages: QualifyingMessage[];
  counts: {
    qualifyingAuthoredMessages: number;
    sent: number;
    received: number;
    sources: Record<SourceName, number>;
    words: number;
    medianWords: number;
    directRepliesByUser: number;
    directRepliesByOther: number;
    exactHeaderLinkedExchangeCount: number;
  };
  exclusions: ExclusionCounts;
  periods: PeriodMetrics[];
  excerpts: EvidenceExcerpt[];
};

export type RelationshipTrialResult = {
  version: 1;
  generatedAt: string;
  contextBinding: {
    jsonPath: string;
    jsonSha256: string;
    summaryPath: string;
    summarySha256: string;
    passed: true;
  };
  overlayBindings: Array<{ path: string; sha256: string }>;
  inputBindings: Array<{ path: string; sha256: string; sizeBytes: number }>;
  relationshipA: RelationshipAnalysis;
  relationshipB: RelationshipAnalysis;
  sourceArchivesRead: false;
  contactsPayloadsRead: false;
  calendarPayloadsRead: false;
  attachmentMetadataRead: false;
  attachmentBinariesRead: false;
  externalServicesUsed: false;
};

export function defaultRelationshipTrialPaths(): RelationshipTrialPaths {
  return {
    contextJson: resolve('working/context/human-context.json'),
    contextSummary: resolve('working/context/human-context-summary.md'),
    reviewedCorrections: resolve('working/questions/corresponded-most/reviewed/corrections-applied.json'),
    supplementalCorrections: resolve('working/questions/corresponded-most/question-1-supplemental-corrections.json'),
    reviewedResults: resolve('working/questions/corresponded-most/reviewed/results.json'),
    outlookIndex: resolve('working/deep-context/outlook/message-index.ndjson'),
    outlookContent: resolve('working/deep-context/outlook/message-content.ndjson.gz'),
    gmailIndex: resolve('working/deep-context/gmail/message-index.ndjson'),
    gmailContent: resolve('working/deep-context/gmail/message-content.ndjson.gz'),
  };
}

const normalized = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLocaleLowerCase('en-US') : '';

const normalizedMessageId = (value: unknown): string =>
  normalized(value).replace(/^<|>$/gu, '');

const stringValue = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const stringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((item) => stringValue(item)).filter(Boolean)
    : [];

const sha256Buffer = (value: Buffer | string): string =>
  createHash('sha256').update(value).digest('hex');

async function sha256File(path: string): Promise<string> {
  return sha256Buffer(await readFile(path));
}

function displayPath(path: string): string {
  const resolved = resolve(path);
  const candidate = relative(process.cwd(), resolved);
  if (
    candidate === '..'
    || candidate.startsWith(`..${sep}`)
    || isAbsolute(candidate)
  ) return basename(resolved);
  return candidate.split(sep).join('/');
}

async function inputBinding(path: string): Promise<{ path: string; sha256: string; sizeBytes: number }> {
  const metadata = await stat(path);
  return {
    path: displayPath(path),
    sha256: await sha256File(path),
    sizeBytes: metadata.size,
  };
}

async function readNdjson<T>(path: string, compressed = false): Promise<T[]> {
  const input = compressed
    ? createReadStream(path).pipe(createGunzip())
    : createReadStream(path);
  input.setEncoding('utf8');
  const rows: T[] = [];
  let pending = '';
  for await (const chunk of input) {
    pending = pending.concat(String(chunk));
    let delimiter = pending.indexOf('\n');
    while (delimiter >= 0) {
      const line = pending.slice(0, delimiter).replace(/\r$/u, '');
      pending = pending.slice(delimiter + 1);
      if (line.trim()) rows.push(JSON.parse(line) as T);
      delimiter = pending.indexOf('\n');
    }
  }
  const finalLine = pending.replace(/\r$/u, '');
  if (finalLine.trim()) rows.push(JSON.parse(finalLine) as T);
  return rows;
}

function addressOf(value: AddressValue | undefined): string {
  return normalized(value?.normalizedAddress || value?.address);
}

function recipientAddresses(row: MessageIndexRow): string[] {
  return [...(row.to ?? []), ...(row.cc ?? []), ...(row.bcc ?? [])]
    .map((value) => addressOf(value))
    .filter(Boolean);
}

function correspondentAddresses(row: MessageIndexRow): string[] {
  if (!Array.isArray(row.correspondentKeys)) return [];
  return row.correspondentKeys
    .map((value) => normalized(value))
    .filter((value) => value.startsWith('address:'))
    .map((value) => value.slice('address:'.length));
}

function recordedParts(row: MessageIndexRow): {
  year: number;
  month: number | null;
  dateLabel: string;
} {
  const recordedAt = row.recordedAt ?? {};
  const year = Number(recordedAt.year);
  const month = Number(recordedAt.month);
  const raw = stringValue(recordedAt.value) || stringValue(recordedAt.raw);
  return {
    year: Number.isSafeInteger(year) ? year : 0,
    month: Number.isSafeInteger(month) && month >= 1 && month <= 12 ? month : null,
    dateLabel: raw ? raw.slice(0, 10) : String(year || 'unknown'),
  };
}

function authoredRegion(content: MessageContentRow): string {
  const canonicalText = stringValue(content.canonicalText);
  if (!canonicalText) return '';
  const spans = content.segmentation?.spans ?? [];
  const authored = spans
    .filter((span) =>
      span.kind === 'authored-text'
      && Number.isSafeInteger(span.start)
      && Number.isSafeInteger(span.end))
    .map((span) => canonicalText.slice(Number(span.start), Number(span.end)))
    .join('');
  return authored.trim();
}

function wordCount(value: string): number {
  return value.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu)?.length ?? 0;
}

function themeFlags(value: string): ThemeName[] {
  const themes: ThemeName[] = Object.entries(THEME_PATTERNS)
    .filter(([, pattern]) => pattern.test(value))
    .map(([theme]) => theme as Exclude<ThemeName, 'brief-reply'>);
  if (wordCount(value) <= 8) themes.push('brief-reply');
  return [...new Set(themes)];
}

function periodFor(key: RelationshipKey, year: number): PeriodDefinition | undefined {
  return PERIODS[key].find((period) => year >= period.startYear && year <= period.endYear);
}

function emptyExclusions(): ExclusionCounts {
  return {
    unrelated: 0,
    ambiguousDirection: 0,
    mixedRecipient: 0,
    missingContent: 0,
    unreadableRepresentation: 0,
    emptyAuthoredRegion: 0,
    automatedOrServiceProse: 0,
    legalProse: 0,
    ambiguousAuthorship: 0,
    exactCrossSourceOverlap: 0,
    duplicateMaterial: 0,
  };
}

function matchingContextPerson(
  people: ContextPerson[],
  addresses: Set<string>,
): ContextPerson {
  const matching = people.filter((person) => {
    const known = new Set(stringArray(person.knownEmailAddresses).map(normalized));
    return known.size === addresses.size && [...addresses].every((address) => known.has(address));
  });
  if (matching.length !== 1) {
    throw new Error('Each relationship target must match exactly one context person by the exact supplied address set.');
  }
  return matching[0] as ContextPerson;
}

function contextFieldCounts(person: ContextPerson): Record<string, number> {
  const fields = [
    'rolesToUser',
    'roleChanges',
    'knownFacts',
    'memoriesInterpretations',
    'changesOverTime',
    'questionsToTest',
    'doNotInferNotes',
  ] as const;
  return Object.fromEntries(fields.map((field) => [field, stringArray(person[field]).length]));
}

async function validateReviewedOverlayBindings(paths: RelationshipTrialPaths): Promise<void> {
  const [correctionsValue, resultsValue, supplementalSha256] = await Promise.all([
    readFile(paths.reviewedCorrections, 'utf8'),
    readFile(paths.reviewedResults, 'utf8'),
    sha256File(paths.supplementalCorrections),
  ]);
  const corrections = JSON.parse(correctionsValue) as {
    globalIdentityMapChanged?: unknown;
    mailboxEntitiesChanged?: unknown;
    originalQuestion1OutputsChanged?: unknown;
    supplementalBinding?: {
      bindingPassed?: unknown;
      decisionCount?: unknown;
      sha256?: unknown;
    };
  };
  const results = JSON.parse(resultsValue) as {
    supplementalBinding?: { sha256?: unknown };
  };
  if (
    corrections.globalIdentityMapChanged !== false
    || corrections.mailboxEntitiesChanged !== false
    || corrections.originalQuestion1OutputsChanged !== false
    || corrections.supplementalBinding?.bindingPassed !== true
    || corrections.supplementalBinding.decisionCount !== 3
    || normalized(corrections.supplementalBinding.sha256) !== supplementalSha256
    || normalized(results.supplementalBinding?.sha256) !== supplementalSha256
  ) throw new Error('Reviewed Question 1 overlay binding failed.');
}

type LoadedSource = {
  source: SourceName;
  index: MessageIndexRow[];
  content: Map<string, MessageContentRow>;
};

function selectRelationshipRows(
  key: RelationshipKey,
  addresses: Set<string>,
  sources: LoadedSource[],
): { messages: QualifyingMessage[]; exclusions: ExclusionCounts } {
  const exclusions = emptyExclusions();
  const candidates: QualifyingMessage[] = [];
  for (const source of sources) {
    for (const row of source.index) {
      const sender = addressOf(row.sender);
      const recipients = recipientAddresses(row);
      const senderMatches = addresses.has(sender);
      const recipientMatches = recipients.some((address) => addresses.has(address));
      if (!senderMatches && !recipientMatches) {
        exclusions.unrelated += 1;
        continue;
      }
      const direction = senderMatches && row.direction === 'received'
        ? 'received'
        : recipientMatches && row.direction === 'sent'
          ? 'sent'
          : null;
      if (direction === null) {
        exclusions.ambiguousDirection += 1;
        continue;
      }
      const correspondents = correspondentAddresses(row);
      if (
        direction === 'sent'
        && correspondents.some((address) => !addresses.has(address))
      ) {
        exclusions.mixedRecipient += 1;
        continue;
      }
      const contentRecordId = stringValue(row.contentRecordId);
      const content = source.content.get(contentRecordId);
      if (!content) {
        exclusions.missingContent += 1;
        continue;
      }
      if (content.representationStatus !== 'readable') {
        exclusions.unreadableRepresentation += 1;
        continue;
      }
      const authoredText = authoredRegion(content);
      if (!authoredText) {
        exclusions.emptyAuthoredRegion += 1;
        continue;
      }
      if (AUTOMATED_PROSE.test(authoredText)) {
        exclusions.automatedOrServiceProse += 1;
        continue;
      }
      if (LEGAL_PROSE.test(authoredText)) {
        exclusions.legalProse += 1;
        continue;
      }
      if (FORWARDED_AUTHORSHIP.test(authoredText)) {
        exclusions.ambiguousAuthorship += 1;
        continue;
      }
      const recorded = recordedParts(row);
      const period = periodFor(key, recorded.year);
      if (!period) {
        exclusions.ambiguousDirection += 1;
        continue;
      }
      const folderOrLabels = source.source === 'outlook'
        ? [stringValue(row.folderPath)].filter(Boolean)
        : stringArray(row.gmailLabels);
      candidates.push({
        id: `${source.source}:${stringValue(row.stableSourceIdentity) || contentRecordId}`,
        relationship: key,
        source: source.source,
        direction,
        year: recorded.year,
        month: recorded.month,
        dateLabel: recorded.dateLabel,
        periodId: period.id,
        contentRecordId,
        messageId: normalizedMessageId(row.messageId) || null,
        inReplyTo: normalizedMessageId(row.inReplyTo) || null,
        subject: stringValue(content.normalizedSubject),
        folderOrLabels,
        authoredText,
        wordCount: wordCount(authoredText),
        themes: themeFlags(authoredText),
      });
    }
  }

  const crossSourceIds = new Map<string, SourceName>();
  const overlapFiltered: QualifyingMessage[] = [];
  for (const message of candidates) {
    if (
      message.messageId
      && crossSourceIds.has(message.messageId)
      && crossSourceIds.get(message.messageId) !== message.source
    ) {
      exclusions.exactCrossSourceOverlap += 1;
      continue;
    }
    if (message.messageId) crossSourceIds.set(message.messageId, message.source);
    overlapFiltered.push(message);
  }

  const material = new Set<string>();
  const messages: QualifyingMessage[] = [];
  for (const message of overlapFiltered) {
    const canonical = message.authoredText.replace(/\s+/gu, ' ').trim();
    const digest = sha256Buffer(canonical);
    const keyValue = `${message.direction}:${String(message.year)}:${digest}`;
    if (material.has(keyValue)) {
      exclusions.duplicateMaterial += 1;
      continue;
    }
    material.add(keyValue);
    messages.push(message);
  }
  messages.sort((left, right) =>
    left.dateLabel.localeCompare(right.dateLabel, 'en-US')
    || left.id.localeCompare(right.id, 'en-US'));
  return { messages, exclusions };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function blankThemeCounts(): Record<ThemeName, number> {
  return Object.fromEntries(THEME_NAMES.map((theme) => [theme, 0])) as Record<ThemeName, number>;
}

type ReplyMaps = {
  directRepliesByUser: Set<string>;
  directRepliesByOther: Set<string>;
  replyToUserDifficulty: Map<string, QualifyingMessage>;
};

function buildReplyMaps(messages: QualifyingMessage[]): ReplyMaps {
  const bySourceMessageId = new Map<string, QualifyingMessage>();
  for (const message of messages) {
    if (message.messageId) {
      bySourceMessageId.set(`${message.source}:${message.messageId}`, message);
    }
  }
  const directRepliesByUser = new Set<string>();
  const directRepliesByOther = new Set<string>();
  const replyToUserDifficulty = new Map<string, QualifyingMessage>();
  for (const message of messages) {
    if (!message.inReplyTo) continue;
    const parent = bySourceMessageId.get(`${message.source}:${message.inReplyTo}`);
    if (!parent || parent.direction === message.direction) continue;
    if (message.direction === 'sent') directRepliesByUser.add(message.id);
    else directRepliesByOther.add(message.id);
    if (
      parent.direction === 'sent'
      && parent.themes.includes('difficulty')
      && message.direction === 'received'
    ) replyToUserDifficulty.set(parent.id, message);
  }
  return { directRepliesByUser, directRepliesByOther, replyToUserDifficulty };
}

function periodMetrics(
  key: RelationshipKey,
  messages: QualifyingMessage[],
  replyMaps: ReplyMaps,
): PeriodMetrics[] {
  return PERIODS[key].map((period) => {
    const rows = messages.filter((message) => message.periodId === period.id);
    const themes = blankThemeCounts();
    for (const row of rows) {
      for (const theme of row.themes) themes[theme] += 1;
    }
    const userDifficulty = rows.filter((row) =>
      row.direction === 'sent' && row.themes.includes('difficulty'));
    const difficultyReplies = userDifficulty
      .map((row) => replyMaps.replyToUserDifficulty.get(row.id))
      .filter((row): row is QualifyingMessage => row !== undefined);
    return {
      id: period.id,
      label: period.label,
      messages: rows.length,
      sent: rows.filter((row) => row.direction === 'sent').length,
      received: rows.filter((row) => row.direction === 'received').length,
      words: rows.reduce((sum, row) => sum + row.wordCount, 0),
      medianWords: median(rows.map((row) => row.wordCount)),
      themes,
      directRepliesByUser: rows.filter((row) => replyMaps.directRepliesByUser.has(row.id)).length,
      directRepliesByOther: rows.filter((row) => replyMaps.directRepliesByOther.has(row.id)).length,
      userDifficultyMessages: userDifficulty.length,
      directRepliesToUserDifficulty: difficultyReplies.length,
      validatingRepliesToUserDifficulty: difficultyReplies.filter((row) =>
        row.themes.includes('validation')).length,
      practicalRepliesToUserDifficulty: difficultyReplies.filter((row) =>
        row.themes.includes('practical-help')).length,
      questionOrRedirectRepliesToUserDifficulty: difficultyReplies.filter((row) =>
        row.themes.includes('question') && !row.themes.includes('validation')).length,
    };
  });
}

function excerptAroundSignal(message: QualifyingMessage): string {
  const text = message.authoredText.replace(/\s+/gu, ' ').trim();
  const sentences = text.split(/(?<=[.!?])\s+/u).filter(Boolean);
  const signalIndex = sentences.findIndex((sentence) =>
    message.themes.some((theme) => {
      if (theme === 'brief-reply') return false;
      return THEME_PATTERNS[theme].test(sentence);
    }));
  const center = signalIndex >= 0 ? signalIndex : 0;
  const selected: string[] = [];
  for (let offset = 0; offset < sentences.length; offset += 1) {
    const indexes = offset === 0 ? [center] : [center - offset, center + offset];
    for (const index of indexes) {
      const sentence = sentences[index];
      if (!sentence || selected.includes(sentence)) continue;
      const next = [...selected, sentence].join(' ');
      if (Array.from(next).length <= 500) selected.push(sentence);
    }
    if (Array.from(selected.join(' ')).length >= 300) break;
  }
  const value = selected.join(' ').trim() || Array.from(text).slice(0, 500).join('');
  return Array.from(value).slice(0, 500).join('');
}

function chooseExcerpts(
  key: RelationshipKey,
  messages: QualifyingMessage[],
): EvidenceExcerpt[] {
  const safe = messages.filter((message) =>
    !SENSITIVE_EXCERPT.test(message.authoredText)
    && !PEJORATIVE_EXCERPT.test(message.authoredText)
    && message.wordCount >= 4);
  const selected: QualifyingMessage[] = [];
  const select = (predicate: (message: QualifyingMessage) => boolean): void => {
    const candidate = safe
      .filter((message) => !selected.includes(message) && predicate(message))
      .sort((left, right) =>
        right.themes.length - left.themes.length
        || Math.abs(80 - left.wordCount) - Math.abs(80 - right.wordCount)
        || left.dateLabel.localeCompare(right.dateLabel, 'en-US'))[0];
    if (candidate) selected.push(candidate);
  };

  for (const period of PERIODS[key]) {
    select((message) =>
      message.periodId === period.id
      && message.direction === 'sent'
      && message.themes.some((theme) => ['difficulty', 'question', 'follow-up', 'financial', 'affection'].includes(theme)));
    select((message) =>
      message.periodId === period.id
      && message.direction === 'received'
      && message.themes.some((theme) => ['validation', 'practical-help', 'affection', 'question', 'coordination'].includes(theme)));
  }
  for (const theme of ['affection', 'difficulty', 'practical-help', 'financial', 'conflict', 'repair', 'humor'] as ThemeName[]) {
    if (selected.length >= 12) break;
    select((message) => message.themes.includes(theme));
  }
  while (selected.length < Math.min(12, safe.length)) {
    select(() => true);
  }

  return selected.slice(0, 12).map((message, index) => {
    const period = PERIODS[key].find((value) => value.id === message.periodId);
    const authoredExcerpt = excerptAroundSignal(message);
    return {
      evidenceId: `${key === 'relationship-a' ? 'A' : 'B'}-${String(index + 1).padStart(3, '0')}`,
      relationship: key,
      source: message.source,
      direction: message.direction,
      dateLabel: message.dateLabel,
      periodLabel: period?.label ?? message.periodId,
      subject: message.subject,
      folderOrLabels: message.folderOrLabels,
      selectionReasons: message.themes.slice(0, 4),
      authoredExcerpt,
      excerptUnicodeCharacters: Array.from(authoredExcerpt).length,
      contentRecordId: message.contentRecordId,
    };
  });
}

function analyzeRelationship(
  key: RelationshipKey,
  person: ContextPerson,
  addresses: Set<string>,
  sources: LoadedSource[],
): RelationshipAnalysis {
  const selected = selectRelationshipRows(key, addresses, sources);
  const replyMaps = buildReplyMaps(selected.messages);
  const name = stringValue(person.name);
  const contextPersonId = stringValue(person.id);
  if (!name || !contextPersonId) throw new Error('Matched context people require an opaque ID and name.');
  return {
    key,
    contextPersonId,
    name,
    rolesToUser: stringArray(person.rolesToUser),
    contextFieldCounts: contextFieldCounts(person),
    addressCount: addresses.size,
    messages: selected.messages,
    counts: {
      qualifyingAuthoredMessages: selected.messages.length,
      sent: selected.messages.filter((row) => row.direction === 'sent').length,
      received: selected.messages.filter((row) => row.direction === 'received').length,
      sources: {
        outlook: selected.messages.filter((row) => row.source === 'outlook').length,
        gmail: selected.messages.filter((row) => row.source === 'gmail').length,
      },
      words: selected.messages.reduce((sum, row) => sum + row.wordCount, 0),
      medianWords: median(selected.messages.map((row) => row.wordCount)),
      directRepliesByUser: replyMaps.directRepliesByUser.size,
      directRepliesByOther: replyMaps.directRepliesByOther.size,
      exactHeaderLinkedExchangeCount:
        replyMaps.directRepliesByUser.size + replyMaps.directRepliesByOther.size,
    },
    exclusions: selected.exclusions,
    periods: periodMetrics(key, selected.messages, replyMaps),
    excerpts: chooseExcerpts(key, selected.messages),
  };
}

export async function analyzeRelationshipMeaningTrial(
  options: RelationshipTrialOptions,
): Promise<RelationshipTrialResult> {
  const defaults = defaultRelationshipTrialPaths();
  const paths = { ...defaults, ...options.paths };
  const contextJsonSha256 = await sha256File(paths.contextJson);
  const contextSummarySha256 = await sha256File(paths.contextSummary);
  if (contextJsonSha256 !== options.expectedContextJsonSha256) {
    throw new Error('human-context.json SHA-256 binding failed.');
  }
  if (contextSummarySha256 !== options.expectedContextSummarySha256) {
    throw new Error('human-context-summary.md SHA-256 binding failed.');
  }
  const context = JSON.parse(await readFile(paths.contextJson, 'utf8')) as HumanContext;
  const relationshipAAddresses = new Set(options.relationshipAAddresses.map(normalized));
  const relationshipBAddresses = new Set(options.relationshipBAddresses.map(normalized));
  if (
    relationshipAAddresses.size !== options.relationshipAAddresses.length
    || relationshipBAddresses.size !== options.relationshipBAddresses.length
    || relationshipAAddresses.size === 0
    || relationshipBAddresses.size === 0
  ) throw new Error('Relationship address bindings must be nonempty, normalized, and unique.');
  for (const address of [...relationshipAAddresses, ...relationshipBAddresses]) {
    if (!/^[^@\s]+@[^@\s]+$/u.test(address)) {
      throw new Error('Relationship address bindings must be exact email addresses.');
    }
  }
  const people = context.people ?? [];
  const personA = matchingContextPerson(people, relationshipAAddresses);
  const personB = matchingContextPerson(people, relationshipBAddresses);
  await validateReviewedOverlayBindings(paths);

  const [outlookIndex, gmailIndex, outlookContentRows, gmailContentRows] = await Promise.all([
    readNdjson<MessageIndexRow>(paths.outlookIndex),
    readNdjson<MessageIndexRow>(paths.gmailIndex),
    readNdjson<MessageContentRow>(paths.outlookContent, true),
    readNdjson<MessageContentRow>(paths.gmailContent, true),
  ]);
  const sources: LoadedSource[] = [
    {
      source: 'outlook',
      index: outlookIndex,
      content: new Map(outlookContentRows.map((row) => [stringValue(row.contentRecordId), row])),
    },
    {
      source: 'gmail',
      index: gmailIndex,
      content: new Map(gmailContentRows.map((row) => [stringValue(row.contentRecordId), row])),
    },
  ];
  const inputPaths = [
    paths.contextJson,
    paths.contextSummary,
    paths.reviewedCorrections,
    paths.supplementalCorrections,
    paths.reviewedResults,
    paths.outlookIndex,
    paths.outlookContent,
    paths.gmailIndex,
    paths.gmailContent,
  ];
  const bindings = await Promise.all(inputPaths.map(inputBinding));
  const overlayPathSet = new Set([
    displayPath(paths.reviewedCorrections),
    displayPath(paths.supplementalCorrections),
    displayPath(paths.reviewedResults),
  ]);
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    contextBinding: {
      jsonPath: displayPath(paths.contextJson),
      jsonSha256: contextJsonSha256,
      summaryPath: displayPath(paths.contextSummary),
      summarySha256: contextSummarySha256,
      passed: true,
    },
    overlayBindings: bindings
      .filter((binding) => overlayPathSet.has(binding.path))
      .map(({ path, sha256 }) => ({ path, sha256 })),
    inputBindings: bindings,
    relationshipA: analyzeRelationship('relationship-a', personA, relationshipAAddresses, sources),
    relationshipB: analyzeRelationship('relationship-b', personB, relationshipBAddresses, sources),
    sourceArchivesRead: false,
    contactsPayloadsRead: false,
    calendarPayloadsRead: false,
    attachmentMetadataRead: false,
    attachmentBinariesRead: false,
    externalServicesUsed: false,
  };
}

export const relationshipTrialPeriods = PERIODS;
