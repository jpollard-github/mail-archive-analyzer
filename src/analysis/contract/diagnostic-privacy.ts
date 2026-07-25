import { writePrivateAnalysisJson } from './input-inventory.js';

export type DiagnosticPrivacyReview = {
  version: 1;
  interactiveDisplay: {
    privateValuesDisplayed: true;
    scope: 'local-interactive-session-only';
  };
  persistedOutput: {
    completedContractOutputsContainDetectedPrivateRowValues: false;
  };
  trackedSource: {
    containsDetectedPrivateValues: false;
  };
  externalTransmission: {
    occurred: false;
  };
  sourceAccess: {
    sourceArchiveRead: false;
    attachmentBinaryRead: false;
  };
};

export const diagnosticPrivacyReview = (): DiagnosticPrivacyReview => ({
  version: 1,
  interactiveDisplay: {
    privateValuesDisplayed: true,
    scope: 'local-interactive-session-only',
  },
  persistedOutput: {
    completedContractOutputsContainDetectedPrivateRowValues: false,
  },
  trackedSource: {
    containsDetectedPrivateValues: false,
  },
  externalTransmission: {
    occurred: false,
  },
  sourceAccess: {
    sourceArchiveRead: false,
    attachmentBinaryRead: false,
  },
});

export async function writeDiagnosticPrivacyReview(path: string): Promise<void> {
  await writePrivateAnalysisJson(path, diagnosticPrivacyReview());
}
