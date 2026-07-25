import type { DisplayNameAliasSignalGroup, MailboxEntity, PersonResolutionCandidateFile } from '../identity/model.js';
import {
  atomicPrivateText,
  compareText,
  defaultPersonResolutionPaths,
  readJson,
  readNdjson,
  type PersonResolutionPaths,
} from '../identity/paths.js';
import { bestPrivateLabel, escapeHtml, htmlShell, privateRevealScript } from './person-resolution-shared.js';

const REPORT_CANDIDATE_CAP = 500;
export async function generatePersonResolutionReviewReport(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<{ candidateRows: number; outputPath: string }> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const [entities, candidateFile, reconciliation, aliasSignals, inflationAudit] = await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<PersonResolutionCandidateFile>(paths.candidates),
    readJson<Record<string, unknown>>(paths.reconciliation),
    readJson<{ groups: DisplayNameAliasSignalGroup[]; signalGroupCount: number }>(
      paths.displayNameAliasSignals,
    ),
    readJson<{ passed: boolean; candidateFormingRuleVersion: string }>(
      paths.candidateInflationAudit,
    ),
  ]);
  if (reconciliation.passed !== true || !inflationAudit.passed) {
    throw new Error('phase5b-report-reconciliation-not-passed');
  }
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const rows = candidateFile.candidates.slice(0, REPORT_CANDIDATE_CAP);
  const renderedIds = new Set([
    ...rows.flatMap((candidate) => candidate.memberMailboxIds),
    ...aliasSignals.groups.flatMap((group) => group.memberMailboxIds),
  ]);
  const reveal = [...renderedIds].map((id) => {
    const entity = byId.get(id);
    if (!entity) throw new Error('phase5b-report-mailbox-reference-missing');
    return { id, value: bestPrivateLabel(entity) };
  }).sort((left, right) => compareText(left.id, right.id));
  const tableRows = rows.map((candidate) => `<tr>
<td><code>${escapeHtml(candidate.candidateId)}</code></td>
<td>${candidate.memberMailboxIds.map((id) => `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td>
<td>${escapeHtml(candidate.evidenceStrengthTier)}</td>
<td>${candidate.evidenceReasons.map((row) => `<span class="flag">${escapeHtml(row.type)} (${String(row.count)})</span>`).join(' ') || 'None'}</td>
<td>${candidate.contradictions.map((value) => `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>${candidate.cautionFlags.map((value) => `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>${escapeHtml(candidate.suggestedReviewDisposition)}</td>
<td>false</td>
</tr>`).join('\n');
  const aliasRows = aliasSignals.groups.map((group) => `<tr>
<td><code>${escapeHtml(group.signalGroupId)}</code></td>
<td>${group.memberMailboxIds.map((id) =>
    `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td>
<td>${String(group.mailboxCount)}</td>
<td>${escapeHtml(group.suggestedSignalStatus)}</td>
<td>${group.riskFlags.map((value) =>
    `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>false</td>
</tr>`).join('\n');
  const serviceCandidateCount = rows.filter((candidate) =>
    candidate.cautionFlags.includes('service-or-organization-risk')
    || candidate.cautionFlags.includes('shared-or-role-mailbox-risk')).length;
  const serviceAliasCount = aliasSignals.groups.filter((group) =>
    group.riskFlags.includes('service-or-organization-risk')
    || group.riskFlags.includes('shared-or-role-mailbox-risk')).length;
  const body = `
<h2>1. Independent decision candidates</h2>
<p>Candidate-forming rule: <code>${escapeHtml(inflationAudit.candidateFormingRuleVersion)}</code>. Only an existing explicit private human map or same-record Contact co-membership can form a row. Exact display names, timelines, folders, labels, frequency, signatures, phones, fax, Calendar, threads, and general activity are corroborating-only.</p>
<p>Decision candidates: ${String(candidateFile.candidateCount)}. Rendered: ${String(rows.length)}. Every candidate remains unaccepted.</p>
<table>
<thead><tr><th>Candidate</th><th>Mailbox members</th><th>Tier</th><th>Reasons</th><th>Contradictions</th><th>Cautions</th><th>Suggested review</th><th>Accepted</th></tr></thead>
<tbody>${tableRows}</tbody>
</table>
<h2>2. Display-name alias signal groups</h2>
<p>These ${String(aliasSignals.signalGroupCount)} bounded connected components preserve possible fragmentation signals without creating pairwise decision rows.</p>
<table>
<thead><tr><th>Signal group</th><th>Mailboxes</th><th>Count</th><th>Status</th><th>Risks</th><th>Decision required</th></tr></thead>
<tbody>${aliasRows}</tbody>
</table>
<h2>3. Service and organization risks</h2>
<p>Risk-marked independent candidates: ${String(serviceCandidateCount)}. Risk-marked alias groups: ${String(serviceAliasCount)}. Service, organization, shared, role, sender-mismatch, footer, household, and source-uncertainty cautions remain visible.</p>
<h2>4. Unresolved fragmentation</h2>
<p>Distinct mailbox IDs may still represent one natural person. Alias signals remain unresolved and influence no person totals.</p>
<h2>5. What mailbox-first analysis may safely do</h2>
<p>It may answer source-separated mailbox appearance, direction, duration, folder, label, and deterministic inactivity questions while retaining fragmentation warnings. Exact mailbox equality is the default cross-source alignment.</p>
<h2>6. What still requires person-level review</h2>
<p>Cross-address natural-person totals and any person-level interpretation require explicit human decisions and a separate future application workflow. <strong>Signature confidence is span-detection confidence only.</strong></p>`;
  await atomicPrivateText(
    paths.reviewReport,
    htmlShell('Phase 5B person-resolution candidate review', body, privateRevealScript(reveal)),
  );
  return { candidateRows: rows.length, outputPath: paths.reviewReport };
}
