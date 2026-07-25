import type { ContractEntryResult } from './baseline.js';
import type { InputInventoryEntry, QuestionReadinessAssessment } from './model.js';

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export function generateContractReport(options: {
  entry: ContractEntryResult;
  inventory: InputInventoryEntry[];
  questions: QuestionReadinessAssessment[];
  phase5BRunStateUnchanged: boolean;
  phase5BDecisionBindingPreserved: boolean;
}): string {
  const inventoryRows = options.inventory.map((row) => `<tr>
<td><code>${escapeHtml(row.contractId)}</code></td>
<td>${escapeHtml(row.sourceScope)}</td>
<td>${String(row.exists && row.regularFile && !row.symbolicLink)}</td>
<td>${row.rowCount === null ? 'not applicable' : String(row.rowCount)}</td>
<td>${String(row.schemaFieldPathsObserved.length)}</td>
<td>${escapeHtml(row.suitabilityReasonCodes.join(', ') || 'none')}</td>
</tr>`).join('');
  const questionRows = options.questions.map((row) => `<tr>
<td>${String(row.questionId)}</td>
<td>${escapeHtml(row.title)}</td>
<td>${escapeHtml(row.status)}</td>
<td>${escapeHtml(row.reasonCodes.join(', ') || 'none')}</td>
<td>${escapeHtml(row.technicalNote)}</td>
</tr>`).join('');
  const gateRows = options.entry.exactFieldNamesRequired.map((field) => `<tr>
<td><code>${escapeHtml(field)}</code></td>
<td>${String(options.entry.gateFieldValueMatches[field] === true)}</td>
</tr>`).join('');
  return `<!doctype html>
<html lang="en" data-private-values-included="false">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'">
<title>Phase 5C.0 input contract</title>
<style>body{font:15px/1.45 system-ui,sans-serif;max-width:1180px;margin:auto;padding:2rem;background:#f6f4ef;color:#20262d}table{border-collapse:collapse;width:100%;background:#fff;margin:1rem 0 2rem}th,td{border:1px solid #d8d3c9;padding:.5rem;text-align:left;vertical-align:top}th{background:#ece8df}.ready{color:#176b3a}.partial{color:#8a5a00}.blocked{color:#9b2c2c}code{overflow-wrap:anywhere}</style>
</head>
<body>
<h1>Phase 5C.0 input contract and metric specification</h1>
<p>This report contains schema, counts, hashes, readiness statuses, and technical limitations only. It contains no private row values and no human-question results.</p>
<h2>Entry gate</h2>
<p>Passed: ${String(options.entry.passed)}. Hash bindings passed: ${String(options.entry.hashBindings.every((row) => row.matches))}.</p>
<table><thead><tr><th>Exact required field</th><th>Exact value matched</th></tr></thead><tbody>${gateRows}</tbody></table>
<h2>Input inventory</h2>
<table><thead><tr><th>Contract ID</th><th>Scope</th><th>Suitable file</th><th>Rows</th><th>Schema paths</th><th>Reasons</th></tr></thead><tbody>${inventoryRows}</tbody></table>
<h2>Question feasibility</h2>
<table><thead><tr><th>ID</th><th>Section</th><th>Status</th><th>Reason codes</th><th>Technical note</th></tr></thead><tbody>${questionRows}</tbody></table>
<h2>Binding and stop boundary</h2>
<p>Phase 5B run-state unchanged: ${String(options.phase5BRunStateUnchanged)}. Phase 5B decision binding preserved: ${String(options.phase5BDecisionBindingPreserved)}.</p>
<p>No Phase 5C human-question analysis has started. No result rows, excerpts, evidence cards, final report, checklist, or private packet were created.</p>
</body>
</html>
`;
}

