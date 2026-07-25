import type { DisplayNameAliasSignalGroup, MailboxEntity } from '../identity/model.js';
import {
  atomicPrivateText,
  defaultPersonResolutionPaths,
  readJson,
  readNdjson,
  sortedUnique,
  type PersonResolutionPaths,
} from '../identity/paths.js';
import { bestPrivateLabel, escapeHtml, htmlShell, privateRevealScript } from './person-resolution-shared.js';

export async function generateDisplayNameAliasSignalsReport(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<{ signalGroupRows: number; outputPath: string }> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const [entities, artifact] = await Promise.all([
    readNdjson<MailboxEntity>(paths.mailboxEntities, true),
    readJson<{ groups: DisplayNameAliasSignalGroup[]; signalGroupCount: number }>(
      paths.displayNameAliasSignals,
    ),
  ]);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const renderedIds = sortedUnique(artifact.groups.flatMap((group) => group.memberMailboxIds));
  const reveal = renderedIds.map((id) => {
    const entity = byId.get(id);
    if (!entity) throw new Error('phase5b-alias-report-mailbox-reference-missing');
    return { id, value: bestPrivateLabel(entity) };
  });
  const tableRows = artifact.groups.map((group) => `<tr>
<td><code>${escapeHtml(group.signalGroupId)}</code></td>
<td>${group.memberMailboxIds.map((id) =>
    `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td>
<td>${String(group.mailboxCount)}</td>
<td>${escapeHtml(group.suggestedSignalStatus)}</td>
<td>${String(group.totalMessageAppearances)}</td>
<td>${String(group.timelineOverlap.overlappingMailboxPairCount)}</td>
<td>${String(group.sharedUserCreatedContextCount)}</td>
<td>${group.riskFlags.map((value) =>
    `<span class="flag">${escapeHtml(value)}</span>`).join(' ') || 'None'}</td>
<td>${String(group.independentContactCoMembershipExists)}</td>
<td>false</td>
</tr>`).join('\n');
  const body = `
<h2>Display-name alias signals are not decisions</h2>
<p>Same-name mailbox observations are grouped into connected components. They are not expanded into pairwise cliques, do not enter the human decision queue, and never affect merged totals.</p>
<p>Bounded signal groups: ${String(artifact.signalGroupCount)}.</p>
<table>
<thead><tr><th>Signal group</th><th>Mailboxes</th><th>Count</th><th>Status</th><th>Appearances</th><th>Overlapping pairs</th><th>Shared contexts</th><th>Risks</th><th>Contact co-membership</th><th>Decision required</th></tr></thead>
<tbody>${tableRows}</tbody>
</table>`;
  await atomicPrivateText(
    paths.displayNameAliasSignalsReport,
    htmlShell('Phase 5B.1 display-name alias signals', body, privateRevealScript(reveal)),
  );
  return { signalGroupRows: artifact.groups.length, outputPath: paths.displayNameAliasSignalsReport };
}

