export type QuestionReadiness = 'ready' | 'partial' | 'blocked';
export type AnalysisSourceScope =
  | 'gmail'
  | 'outlook'
  | 'cross-source-exact-mailbox'
  | 'phase5a'
  | 'phase5b'
  | 'private-configuration'
  | 'documentation';
export type InputContainer = 'json' | 'ndjson' | 'gzip-ndjson' | 'markdown';
export type AlignmentMethod = 'exact-mailbox' | 'explicit-person-map';
export type AlignmentPolicy = {
  allowedMethods: readonly AlignmentMethod[];
  candidateMerges: 'forbidden';
  aliasSignalMerges: 'forbidden';
  sourceAggregation: 'separate';
};

export type AnalysisBaselineCounts = {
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

export type AnalysisInputDefinition = {
  contractId: string;
  path: string;
  required: boolean;
  containerType: InputContainer;
  sourceScope: AnalysisSourceScope;
  requiredFieldPaths: string[];
  privateContentClassification: string;
  jsonRowCountFieldPath?: string;
};

export type InputInventoryEntry = {
  contractId: string;
  path: string;
  exists: boolean;
  regularFile: boolean;
  symbolicLink: boolean;
  byteSize: number | null;
  sha256: string | null;
  compressionContainerType: InputContainer;
  rowCount: number | null;
  sourceScope: AnalysisSourceScope;
  schemaFieldPathsObserved: string[];
  requiredFieldPathsPresent: string[];
  requiredFieldPathsAbsent: string[];
  privateContentClassification: string;
  sourceArchivePath: false;
  attachmentBinaryPath: false;
  suitabilityReasonCodes: string[];
};

export type QuestionReadinessAssessment = {
  questionId: number;
  title: string;
  status: QuestionReadiness;
  requiredContractIds: string[];
  optionalEnrichmentContractIds: string[];
  availableRequiredContractIds: string[];
  missingRequiredContractIds: string[];
  availableOptionalContractIds: string[];
  unavailableOptionalContractIds: string[];
  unavailableSubdimensions: string[];
  capabilities: {
    deterministicCalculation: 'available' | 'unavailable';
    boundedAuthoredText: 'available' | 'unavailable';
    threadEvidence: {
      availability: 'available' | 'unavailable';
      canonicality: 'canonical' | 'noncanonical' | 'not-applicable';
      permittedUse: 'canonical-sequence' | 'bounded-secondary' | 'none';
    };
    folderOrLabelEvidence: 'available' | 'unavailable';
    exactMailboxSourceAlignment: 'available' | 'unavailable';
    explicitPersonMap: 'available' | 'unavailable';
    serviceOrOrganizationRiskEvidence: 'available' | 'unavailable';
    fragmentationWarning: 'available' | 'unavailable';
  };
  reasonCodes: string[];
  technicalNote: string;
};

export type MailboxMetricSpecification = {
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
    sourceAggregation: 'separate';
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
  alignmentPolicy: AlignmentPolicy;
  resultScope: 'contract-only';
};

export type AnalysisStageStatus = 'running' | 'complete' | 'failed';
export type AnalysisStageRecord = {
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
  status: AnalysisStageStatus;
  reasonCodes: string[];
};
export type MailboxAnalysisRunState = {
  version: 1;
  stateScope: 'mailbox-analysis';
  historicalGlobalRunStateIncluded: false;
  stages: Partial<Record<AnalysisStageRecord['stageId'], AnalysisStageRecord>>;
};
