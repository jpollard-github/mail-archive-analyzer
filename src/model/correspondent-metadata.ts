export type DisplayNameNormalization = {
  raw: string;
  normalized: string;
  changed: boolean;
  reason?: 'unicode-nfc' | 'reversible-utf8-latin1-mojibake' | 'trim-whitespace';
  confidence: 'exact-reversible' | 'normalization-only' | 'unchanged';
};
export type NormalizedMailbox = { rawName?: string; name?: string; address?: string; normalizedAddress?: string; domain?: string; nameNormalization?: Omit<DisplayNameNormalization, 'raw' | 'normalized'> };
export type MessageDirection = 'sent' | 'received' | 'self' | 'mixed' | 'unknown';
export type MessageCorrespondentRecord = {
  sourceEntryPath: string;
  folderPath: string;
  messageId?: string;
  recordedAt?: { value: string; year?: number; timezone: 'explicit-offset' | 'unknown' };
  sender?: NormalizedMailbox;
  to: NormalizedMailbox[];
  cc: NormalizedMailbox[];
  bcc: NormalizedMailbox[];
  direction: MessageDirection;
  correspondentKeys: string[];
  parseStatus: 'complete' | 'partial' | 'failed';
  warnings: string[];
};

export type CorrespondentTimeline = {
  key: string;
  displayLabel: string;
  maskedIdentifier: string;
  confidence: 'address' | 'name-only';
  totalMessages: number;
  sentCount: number;
  receivedCount: number;
  selfCount: number;
  mixedCount: number;
  unknownDirectionCount: number;
  firstObservedYearMonth?: string;
  lastObservedYearMonth?: string;
  activeMonthCount: number;
  activeYearCount: number;
  observedSpanMonths: number;
  peakYearMonth?: string;
  peakMonthCount: number;
  longestInactivityGapMonths: number;
  revivalCount: number;
  foldersObservedCount: number;
  multipleDisplayNameVariants: boolean;
  bulkSourceCandidate: boolean;
  bulkSourceReasons: string[];
};
