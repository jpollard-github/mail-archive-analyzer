import type { MessageDirection } from './correspondent-metadata.js';

export type SourceDirectionCounts = Record<MessageDirection, number>;

export type GmailCorrespondentTimeline = {
  key: string;
  maskedIdentifier: string;
  confidence: 'address' | 'name-only';
  displayLabel: string;
  totalMessages: number;
  directionCounts: SourceDirectionCounts;
  firstObservedYearMonth?: string;
  lastObservedYearMonth?: string;
  activeMonthCount: number;
  activeYearCount: number;
  observedSpanMonths: number;
  peakYearMonth?: string;
  peakMonthCount: number;
  longestInactivityGapMonths: number;
  revivalCount: number;
  distinctGmailLabelCount: number;
  multipleDisplayNameVariants: boolean;
  bulkSourceCandidate: boolean;
  bulkSourceReasons: string[];
  monthlyActivity: Array<{ yearMonth: string; messageCount: number }>;
};

export type SourceCorrespondentMetrics = {
  messageCount: number;
  directionCounts: SourceDirectionCounts;
  firstObservedYearMonth?: string;
  lastObservedYearMonth?: string;
  activeMonthCount: number;
  activeYearCount: number;
};

export type ExactAddressSourceRow = {
  address: string;
  displayLabel: string;
  maskedIdentifier: string;
  sourcePresence: 'shared' | 'gmail-only' | 'outlook-only';
  gmail: SourceCorrespondentMetrics;
  outlook: SourceCorrespondentMetrics;
};
