import type { DisplayNameNormalization, MessageDirection } from './correspondent-metadata.js';

export type GmailMailbox = {
  rawName?: string;
  name?: string;
  address?: string;
  normalizedAddress?: string;
  domain?: string;
  nameNormalization?: Omit<DisplayNameNormalization, 'raw' | 'normalized'>;
};

export type GmailRecordedAt = {
  raw: string;
  year?: number;
  month?: number;
  day?: number;
  hour?: number;
  minute?: number;
  second?: number;
  timezone: 'explicit-offset' | 'unknown';
};

export type GmailMessageMetadataRecord = {
  source: 'gmail-takeout';
  sourceArchiveId: string;
  sourceMemberId: string;
  sourceOrdinal: number;
  messageId?: string;
  recordedAt?: GmailRecordedAt;
  sender?: GmailMailbox;
  to: GmailMailbox[];
  cc: GmailMailbox[];
  bcc: GmailMailbox[];
  gmailLabels: string[];
  parseStatus: 'complete' | 'partial' | 'failed';
  warnings: string[];
};

export type GmailDirectedRecord = GmailMessageMetadataRecord & {
  direction: MessageDirection;
  correspondentKeys: string[];
};
