export type Phase5CQuestionStatus = 'ready' | 'partial' | 'blocked';
export type Phase5CSourceScope =
  | 'gmail'
  | 'outlook'
  | 'cross-source-exact-mailbox'
  | 'phase5a'
  | 'phase5b'
  | 'private-configuration'
  | 'documentation';
export type Phase5CContainerType = 'json' | 'ndjson' | 'gzip-ndjson' | 'markdown';

export type Phase5CNonprivateCounts = {
  mailboxEntities: number;
  gmailOnlyMailboxEntities: number;
  outlookOnlyMailboxEntities: number;
  sharedMailboxEntities: number;
  authoritativeSelfEntities: number;
  authoritativeManualMapMailboxEntities: number;
  outlookDirectedRows: number;
  gmailDirectedRows: number;
  candidateRows: number;
  candidateEvidenceRows: number;
  aliasSignalGroups: number;
};

export type Phase5CInputDefinition = {
  contractId: string;
  path: string;
  required: boolean;
  containerType: Phase5CContainerType;
  sourceScope: Phase5CSourceScope;
  requiredFieldPaths: string[];
  privateContentClassification: string;
  jsonRowCountFieldPath?: string;
};

export type Phase5CInputInventoryRow = {
  contractId: string;
  path: string;
  exists: boolean;
  regularFile: boolean;
  symbolicLink: boolean;
  byteSize: number | null;
  sha256: string | null;
  compressionContainerType: Phase5CContainerType;
  rowCount: number | null;
  sourceScope: Phase5CSourceScope;
  schemaFieldPathsObserved: string[];
  requiredFieldPathsPresent: string[];
  requiredFieldPathsAbsent: string[];
  privateContentClassification: string;
  sourceArchivePath: false;
  attachmentBinaryPath: false;
  suitabilityReasonCodes: string[];
};

export type Phase5CQuestionFeasibility = {
  questionId: number;
  title: string;
  status: Phase5CQuestionStatus;
  requiredContractIds: string[];
  availableContractIds: string[];
  missingContractIds: string[];
  deterministicCalculationAvailable: boolean;
  boundedAuthoredTextAvailable: boolean;
  reliableThreadEvidenceAvailable: boolean;
  folderOrLabelEvidenceAvailable: boolean;
  exactMailboxSourceAlignmentAvailable: boolean;
  explicitMapAvailable: boolean;
  serviceOrOrganizationRiskEvidenceAvailable: boolean;
  fragmentationWarningAvailable: boolean;
  reasonCodes: string[];
  technicalNote: string;
};

export type Phase5CMetricSpecification = {
  version: 1;
  identityUnits: {
    exactMailbox: string;
    explicitMappedPerson: string;
    unresolvedFragmentationSignal: string;
    authoritativeManualMapMailboxEntityCount: number;
  };
  commonTimeDefinitions: Record<string, string>;
  question1: {
    minimumQualifyingMessages: 10;
    minimumActiveMonths: 4;
    minimumSent: 2;
    minimumReceived: 2;
    reciprocityFormula: string;
    ordering: string[];
    supportCountsDisplayedBesideReciprocity: true;
    opaqueCompositeScoreCreated: false;
  };
  question2: {
    longGapMinimumEmptyWholeMonths: 12;
    revivalMinimumEmptyWholeMonths: 6;
    windowMonths: 6;
    cliffMinimumPreWindowMessages: 8;
    cliffMaximumPostToPreRatio: 0.25;
    cliffMinimumFurtherObservableMonths: 6;
    fadeWindowCount: 3;
    fadeMinimumFirstWindowMessages: 8;
    fadeMaximumThirdToFirstRatio: 0.5;
    fadeRequiresStrictlyDecreasingWindows: true;
    fadeDisallowedWhenCliffBoundaryPresent: true;
    archiveBoundaryCautionRequired: true;
    archiveBoundaryAloneMayCreateCliffOrRevival: false;
    activityPatternLabelsAssertCauseOrRelationshipMeaning: false;
  };
  question3: {
    terminalFolderExactMatch: string;
    normalization: string[];
    substringMatchingAllowed: false;
    fuzzyMatchingAllowed: false;
    displayNameMatchingAllowed: false;
    semanticMatchingAllowed: false;
  };
  question4: {
    minimumDistinctExactContexts: 2;
    fixedOntologyInvented: false;
    rawContextValuesRemainInIgnoredPrivateOutputs: true;
    configuredArchaeologyCategoriesAreSecondaryEvidenceOnly: true;
    sourceFolderOrLabelProvenanceRequired: true;
  };
  question5: {
    calendarYears: [2016, 2017, 2018, 2019];
    sourceRowsRemainSeparate: true;
    humanLookingClassifierInvented: false;
    separatelyReportedDimensions: string[];
    humanRiskFilteredSubmetricsRequireExistingDeterministicModelWithProvenance: true;
    unavailableSubmetricsRemainExplicitlyUnavailable: true;
  };
  laterBoundedTextCaps: {
    maximumStoredExcerptCharacters: 800;
    maximumRenderedExcerptCharacters: 400;
    maximumEvidenceCardsPerResultRow: 3;
    maximumResultRowsPerQuestionSection: 30;
    maximumEvidenceCardsAcrossFinalPacket: 400;
    maximumCompressedPrivatePacketBytes: number;
    completeMessageBodyAllowed: false;
    completeCorrespondenceHistoryAllowed: false;
    activeHtmlAllowed: false;
  };
  sourceBoundariesRemainSeparate: true;
  combinedRowsAllowedOnlyForExactMailboxOrExistingExplicitMap: true;
  realResultsCalculated: false;
};

export type Phase5CStageStatus = 'running' | 'complete' | 'failed';
export type Phase5CStageRecord = {
  stageId: 'phase5c-entry-gate' | 'phase5c-input-contract';
  implementationVersion: string;
  implementationFingerprint: string;
  inputFingerprints: Record<string, string>;
  outputPaths: string[];
  outputSizes: Record<string, number>;
  outputDigests: Record<string, string>;
  startedAt: string;
  completedAt?: string;
  aggregateRecordCounts: Record<string, number>;
  status: Phase5CStageStatus;
  reasonCodes: string[];
};
export type Phase5CRunState = {
  version: 1;
  stateScope: 'phase5c-only';
  phase5BRunStatePathIncluded: false;
  stages: Partial<Record<Phase5CStageRecord['stageId'], Phase5CStageRecord>>;
};
