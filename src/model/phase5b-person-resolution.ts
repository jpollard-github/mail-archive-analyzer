import type { MessageDirection } from './correspondent-metadata.js';

export type Phase5BSource = 'gmail' | 'outlook';
export type MailboxSourcePresence = 'gmail-only' | 'outlook-only' | 'shared';
export type PersonCandidateDisposition =
  | 'likely-same-person'
  | 'likely-distinct'
  | 'service-or-organization'
  | 'shared-or-role-mailbox'
  | 'insufficient-evidence';
export type PersonCandidateEvidenceTier =
  | 'authoritative'
  | 'candidate-forming'
  | 'corroborating-only';

export type CountedPrivateValue = {
  value: string;
  count: number;
  firstObservedDate?: string;
  lastObservedDate?: string;
};

export type MailboxSourceEvidence = {
  present: boolean;
  messageAppearances: number;
  directionCounts: Record<MessageDirection, number>;
  firstObservedDate?: string;
  lastObservedDate?: string;
  activeMonths: string[];
  displayNameVariants: CountedPrivateValue[];
  folderOrLabelEvidence: Array<{ value: string; count: number }>;
  parseUncertaintyRows: number;
};

export type MailboxEntity = {
  mailboxId: string;
  normalizedAddress: string;
  sourcePresence: MailboxSourcePresence;
  firstObservedDate?: string;
  lastObservedDate?: string;
  sources: Record<Phase5BSource, MailboxSourceEvidence>;
  contactEvidence: {
    recordCount: number;
    sourceRecordCounts: Record<Phase5BSource, number>;
    coMemberMailboxIds: string[];
    displayNameContexts: string[];
    organizationContextCount: number;
  };
  calendarEvidence: {
    organizerCount: number;
    attendeeCount: number;
    sourceCounts: Record<Phase5BSource, number>;
  };
  signatureEvidence: {
    addressObservationCount: number;
    senderEnvelopeMatchCount: number;
    boundedSampleRiskFlags: string[];
  };
  riskSignals: {
    serviceOrOrganization: boolean;
    sharedOrRoleMailbox: boolean;
    signals: string[];
  };
  authoritativeSelf: boolean;
  authoritativeManualPersonMap: boolean;
  authoritativeManualPersonIds: string[];
  sourceDigests: Record<string, string>;
  reconciliation: {
    sourceCountsKeptSeparate: true;
    mailboxEqualityClaimsNaturalPerson: false;
  };
};

export type CandidateEvidenceReason = {
  type:
    | 'explicit-private-human-map'
    | 'contact-co-membership'
    | 'exact-compatible-display-name'
    | 'name-token-overlap'
    | 'display-name-frequency-or-stability'
    | 'timeline-compatible'
    | 'folder-or-label-context'
    | 'signature-envelope-corroboration'
    | 'phone-or-fax-corroboration'
    | 'calendar-co-occurrence'
    | 'noncanonical-thread-evidence'
    | 'general-activity-evidence';
  tier: PersonCandidateEvidenceTier;
  count: number;
};

export type PersonResolutionCandidate = {
  candidateId: string;
  memberMailboxIds: [string, string];
  evidenceReasons: CandidateEvidenceReason[];
  evidenceStrengthTier: PersonCandidateEvidenceTier;
  contradictions: string[];
  cautionFlags: string[];
  sourceSpecificCounts: Record<Phase5BSource, {
    memberMessageAppearances: [number, number];
  }>;
  timelineCompatibility: {
    overlapObserved: boolean;
    nonOverlappingHistoricallyPlausible: boolean;
  };
  existingExplicitMappingAlreadyResolves: boolean;
  suggestedReviewDisposition: PersonCandidateDisposition;
  accepted: false;
};

export type PersonResolutionCandidateFile = {
  version: 2;
  bounded: true;
  containsAllMailboxIdentities: false;
  containsFullPrivateLookup: false;
  containsAllMessages: false;
  containsFullBodies: false;
  containsAttachmentBytes: false;
  containsFullContacts: false;
  containsFullCalendar: false;
  selectionRules: string[];
  rowCountsBySection: Record<string, number>;
  truncatedSections: string[];
  candidateCount: number;
  candidateCap: number;
  candidateFormingRuleVersion: string;
  candidates: PersonResolutionCandidate[];
};

export type DisplayNameAliasSignalStatus =
  | 'possible-fragmentation'
  | 'likely-common-name-or-organization'
  | 'too-little-evidence';

export type DisplayNameAliasSignalGroup = {
  signalGroupId: string;
  memberMailboxIds: string[];
  mailboxCount: number;
  sourcePresenceDistribution: Record<MailboxSourcePresence, number>;
  totalMessageAppearances: number;
  timelineOverlap: {
    anyOverlapObserved: boolean;
    overlappingMailboxPairCount: number;
  };
  sharedUserCreatedContextCount: number;
  riskFlags: string[];
  independentContactCoMembershipExists: boolean;
  suggestedSignalStatus: DisplayNameAliasSignalStatus;
  candidateDecisionRequired: false;
};
