import type { MessageDirection } from './correspondent-metadata.js';

export type ArchaeologySource = 'gmail' | 'outlook';
export type SourcePresence = 'shared' | 'gmail-only' | 'outlook-only';

export type ArchaeologySourceMetrics = {
  messageAppearances: number;
  directionCounts: Record<MessageDirection, number>;
  firstObservedYearMonth?: string;
  lastObservedYearMonth?: string;
  activeMonthCount: number;
  activeYearCount: number;
  observedSpanMonths: number;
  longestInactivityGapMonths: number;
  revivalCount: number;
  reciprocity?: number;
  bulkCandidate: boolean;
};

export type ArchaeologyCorrespondent = {
  key: string;
  confidence: 'address' | 'name-only';
  source: ArchaeologySource;
  displayLabel: string;
  privateId: string;
  sourcePresence: SourcePresence | 'source-scoped-name';
  metrics: ArchaeologySourceMetrics;
  monthlyActivity: Array<{ yearMonth: string; messageCount: number }>;
};

export type RankingRow = {
  privateId: string;
  source: ArchaeologySource;
  sourcePresence: SourcePresence | 'source-scoped-name';
  confidence: 'address' | 'name-only';
  value: number;
  messageAppearances: number;
  reciprocity?: number;
  reciprocalVolumeScore?: number;
  bulkCandidate: boolean;
};

export type CandidateEvidence = {
  outlookFolderCounts: Array<{ path: string; appearanceCount: number }>;
  topOutlookFolderPaths: Array<{ path: string; appearanceCount: number }>;
  gmailLabelCounts: Array<{ label: string; appearanceCount: number }>;
  topGmailLabels: Array<{ label: string; appearanceCount: number }>;
  friendsFolderAppearanceCount: number;
  userAuthoredCategoryAppearanceCount: number;
  selfIdentityEvidence: Array<{ type: 'exact-configured-address' | 'exact-full-known-name' | 'strong-local-part-match' | 'sent-only-or-self-direction' | 'identity-candidate-sender-evidence' | 'explicit-private-config'; compatible: boolean }>;
  selfIdentityConfidence: 'none' | 'low' | 'medium' | 'high';
  selfIdentityReviewNeeded: boolean;
  organizationOrServiceReviewNeeded: boolean;
  aliasFragmentationReviewNeeded: boolean;
  bulkHeuristicConflict: boolean;
  humanReviewPriority: number;
};

export type LostContactCandidate = {
  privateId: string;
  key: string;
  displayLabel: string;
  sourcePresence: SourcePresence;
  candidateClass: 'strong-dormant-reciprocal' | 'once-frequent-now-silent' | 'long-running-but-faded' | 'gmail-only-buried-contact' | 'outlook-only-buried-contact' | 'returned-after-long-gap' | 'brief-but-intense-correspondence';
  firstObservedYearMonth: string;
  lastObservedYearMonth: string;
  lastObservedDirection: MessageDirection;
  unionActiveMonthCount: number;
  unionActiveYearCount: number;
  observedSpanMonths: number;
  monthsSinceLastObservation: number;
  score: number;
  scoreComponents: Record<string, number>;
  gmail: ArchaeologySourceMetrics;
  outlook: ArchaeologySourceMetrics;
  caveat: string;
  evidence?: CandidateEvidence;
};

export type SurpriseCard = {
  type: string;
  sourceContext: ArchaeologySource | SourcePresence;
  privateId: string;
  title: string;
  timeRange: string;
  metrics: Record<string, number | string>;
  caveat: string;
};
