import { prepareIntegrityDecisions } from '../lib/deep-context-integrity-decisions.js';

const result = await prepareIntegrityDecisions();
console.log(JSON.stringify({
  status: 'prepared',
  decisionCount: result.decisions.length,
  pendingDecisionCount: result.decisions.filter((row) => row.decision === 'pending').length,
  safetyAcknowledgementCount: Object.keys(result.safetyAcknowledgements).length,
  safetyAcknowledgedCount: Object.values(result.safetyAcknowledgements).filter(Boolean).length,
  authorizePhase5B: result.authorizePhase5B,
  phase5BReady: false,
}));
