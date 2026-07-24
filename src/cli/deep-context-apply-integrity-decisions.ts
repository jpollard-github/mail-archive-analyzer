import { applyIntegrityDecisions } from '../lib/deep-context-integrity-decisions.js';

const result = await applyIntegrityDecisions();
console.log(JSON.stringify({
  status: result.validationPassed ? 'applied' : 'validation-failed',
  decisionCount: result.decisionCount,
  decisionCounts: result.decisionCounts,
  evidenceReviewedCount: result.evidenceReviewedCount,
  safetyAcknowledgedCount: result.safetyAcknowledgedCount,
  authorizePhase5B: result.authorizePhase5B,
  phase5BReady: result.phase5BReady,
  phase5BStartedAutomatically: result.phase5BStartedAutomatically,
  boundedReasonCodes: result.boundedReasonCodes,
}));
if (!result.validationPassed) process.exitCode = 2;
