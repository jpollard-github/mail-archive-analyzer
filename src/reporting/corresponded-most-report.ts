import type {
  CorrespondenceRankingName,
  CorrespondenceRankingResults,
  CorrespondenceRankingRow,
  CorrespondenceViewName,
  RankingSelection,
} from '../analysis/correspondence-rankings.js';
import type {
  AppliedCorrespondenceOverlay,
  RankingChange,
} from '../analysis/correspondence-overlay.js';
import type {
  ClassificationReview,
  CorrespondenceHumanCorrections,
  MergeGroupReview,
  ReviewMailboxContext,
} from '../analysis/correspondence-review.js';
import {
  CORRESPONDENCE_RANKING_NAMES,
} from '../analysis/correspondence-rankings.js';
import {
  escapeHtml,
  htmlShell,
  privateRevealScript,
} from './person-resolution-shared.js';

const RANKING_LABELS: Record<CorrespondenceRankingName, string> = {
  highestTotalDirected: 'Highest total directed correspondence',
  mostSent: 'Most messages sent by you',
  mostReceived: 'Most messages received by you',
  mostActiveMonths: 'Most active calendar months',
  longestObservedSpan: 'Longest observed correspondence span',
  mostSustainedTwoWay: 'Most sustained two-way correspondence',
};

const VIEW_LABELS: Record<CorrespondenceViewName, string> = {
  integrated: 'Integrated exact-mailbox view',
  outlook: 'Outlook-only view',
  gmail: 'Gmail-only view',
};

export type ReviewedExcludedContext = {
  mailboxId: string;
  privateLabel: string;
  sourcePresence: string;
  outlook: { sent: number; received: number };
  gmail: { sent: number; received: number };
  exclusion: 'service-or-organization' | 'shared-or-role';
};
export type FinalSupplementalAnswerDelta = {
  targetMailboxId: string;
  targetLabel: string;
  beforeRow: CorrespondenceRankingRow;
  afterRow: CorrespondenceRankingRow;
  beforeRanks: Record<CorrespondenceRankingName, number | null>;
  afterRanks: Record<CorrespondenceRankingName, number | null>;
  supplementalExclusions: ReviewedExcludedContext[];
  eligibleBefore: number;
  eligibleAfter: number;
};

function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

function formatDecimal(value: number): string {
  return value.toFixed(3);
}

function privateMailbox(row: CorrespondenceRankingRow): string {
  return `<span data-mailbox-id="${escapeHtml(row.mailboxId)}">${escapeHtml(row.mailboxId)}</span>`;
}

function metricSummary(
  ranking: CorrespondenceRankingName,
  row: CorrespondenceRankingRow,
): string {
  switch (ranking) {
    case 'highestTotalDirected':
      return `${formatNumber(row.metrics.directed)} sent + received`;
    case 'mostSent':
      return `${formatNumber(row.metrics.sent)} sent`;
    case 'mostReceived':
      return `${formatNumber(row.metrics.received)} received`;
    case 'mostActiveMonths':
      return `${formatNumber(row.metrics.activeMonthCount)} active months`;
    case 'longestObservedSpan':
      return `${formatNumber(row.metrics.observedSpanMonths)} observed span months`;
    case 'mostSustainedTwoWay':
      return `${formatNumber(row.metrics.activeMonthCount)} active months, ${formatNumber(row.metrics.directed)} directed messages, ${formatDecimal(row.metrics.reciprocity)} reciprocity`;
  }
}

function cautionText(row: CorrespondenceRankingRow): string {
  const cautions: string[] = [];
  if (row.possibleFragmentation) cautions.push('possible-fragmentation');
  if (row.metrics.mixed > 0) cautions.push(`mixed ${formatNumber(row.metrics.mixed)}`);
  if (row.metrics.unknown > 0) cautions.push(`unknown ${formatNumber(row.metrics.unknown)}`);
  if (row.riskSignals.serviceOrOrganization) cautions.push('service/organization risk');
  if (row.riskSignals.sharedOrRoleMailbox) cautions.push('shared/role risk');
  return cautions.length === 0
    ? '—'
    : cautions.map((value) => `<span class="flag">${escapeHtml(value)}</span>`).join(' ');
}

function rankingTable(selection: RankingSelection): string {
  if (selection.rows.length === 0) {
    return '<p>No qualifying exact-mailbox rows.</p>';
  }
  return `<table>
<thead><tr>
<th>Rank</th><th>Mailbox</th><th>Sent</th><th>Received</th><th>Directed</th>
<th>Active months</th><th>Observed dates / span</th><th>Reciprocity</th>
<th>Outlook sent / received</th><th>Gmail sent / received</th><th>Cautions</th>
</tr></thead>
<tbody>
${selection.rows.map((row) => `<tr>
<td>${formatNumber(row.rank)}</td>
<td>${privateMailbox(row)}</td>
<td>${formatNumber(row.metrics.sent)}</td>
<td>${formatNumber(row.metrics.received)}</td>
<td>${formatNumber(row.metrics.directed)}</td>
<td>${formatNumber(row.metrics.activeMonthCount)}</td>
<td>${escapeHtml(row.metrics.firstObservedDate ?? 'unknown')} – ${escapeHtml(row.metrics.lastObservedDate ?? 'unknown')}<br>${formatNumber(row.metrics.observedSpanMonths)} months</td>
<td>${formatDecimal(row.metrics.reciprocity)}</td>
<td>${formatNumber(row.sourceBreakdown.outlook.sent)} / ${formatNumber(row.sourceBreakdown.outlook.received)}</td>
<td>${formatNumber(row.sourceBreakdown.gmail.sent)} / ${formatNumber(row.sourceBreakdown.gmail.received)}</td>
<td>${cautionText(row)}</td>
</tr>`).join('\n')}
</tbody></table>
<p class="method-note">${escapeHtml(selection.tieHandling)}
Available rows: ${formatNumber(selection.availableRowCount)}.
Boundary primary-metric tie size: ${formatNumber(selection.boundaryPrimaryMetricTieCount)};
omitted at that primary-metric tie: ${formatNumber(selection.rowsOmittedWithBoundaryPrimaryTie)}.</p>`;
}

function answerSummary(results: CorrespondenceRankingResults): string {
  const view = results.views.integrated;
  return `<section>
<h2>Plain-English answer</h2>
<p>“Most” has six defensible answers. In the integrated view, Outlook and Gmail are combined only when the normalized mailbox address is exactly equal. Different addresses remain different rows, so one natural person may still occupy multiple rows.</p>
<ul>
${CORRESPONDENCE_RANKING_NAMES.map((ranking) => {
    const first = view.rankings[ranking].rows[0];
    return first === undefined
      ? `<li><strong>${escapeHtml(RANKING_LABELS[ranking])}:</strong> no qualifying row.</li>`
      : `<li><strong>${escapeHtml(RANKING_LABELS[ranking])}:</strong> ${privateMailbox(first)} — ${escapeHtml(metricSummary(ranking, first))}${first.possibleFragmentation ? ' <span class="flag">possible-fragmentation</span>' : ''}.</li>`;
  }).join('\n')}
</ul>
<p>These rankings describe volume, duration, calendar-month activity, and reciprocity. They do not prove closeness, importance, relationship quality, or person identity.</p>
</section>`;
}

function renderView(
  results: CorrespondenceRankingResults,
  viewName: CorrespondenceViewName,
): string {
  const view = results.views[viewName];
  return `<section>
<h2>${escapeHtml(VIEW_LABELS[viewName])}</h2>
<p>${formatNumber(view.mailboxCountBeforeRiskExclusion)} non-self source-present mailboxes before risk exclusion;
${formatNumber(view.riskExcludedMailboxCount)} excluded for service/organization or shared/role risk;
${formatNumber(view.eligibleMailboxCount)} eligible rows.</p>
${CORRESPONDENCE_RANKING_NAMES.map((ranking) => `<h3>${escapeHtml(RANKING_LABELS[ranking])}</h3>
${ranking === 'mostSustainedTwoWay'
    ? '<p>Requires at least 10 directed messages, 4 active months, 2 sent, and 2 received. Ordered by active months, directed messages, reciprocity, then stable mailbox ID.</p>'
    : ''}
${rankingTable(view.rankings[ranking])}`).join('\n')}
</section>`;
}

function renderRiskAppendix(results: CorrespondenceRankingResults): string {
  const selection = results.excludedHighRiskAppendix.views.integrated;
  return `<section>
<h2>Bounded high-risk appendix</h2>
<p>The primary human-correspondent rankings exclude ${formatNumber(results.counts.anyExcludedRiskCount)} exact mailboxes with current service/organization or shared/role risk. The bounded integrated appendix below keeps the highest-volume excluded rows visible; it does not reclassify them.</p>
${rankingTable(selection)}
</section>`;
}

function renderObservations(results: CorrespondenceRankingResults): string {
  return `<section>
<h2>Useful secondary observations</h2>
<ol>${results.observations.map((observation) =>
    `<li>${escapeHtml(observation.statement)} <code>${escapeHtml(JSON.stringify(observation.metrics))}</code></li>`)
    .join('')}</ol>
</section>`;
}

export function generateCorrespondedMostReport(
  results: CorrespondenceRankingResults,
): string {
  const revealById = new Map<string, string>();
  const collect = (selection: RankingSelection): void => {
    for (const row of selection.rows) {
      revealById.set(row.mailboxId, row.privateLabel);
    }
  };
  for (const view of Object.values(results.views)) {
    for (const selection of Object.values(view.rankings)) collect(selection);
  }
  for (const selection of Object.values(results.excludedHighRiskAppendix.views)) {
    collect(selection);
  }
  const body = `${answerSummary(results)}
<section>
<h2>Why the answers differ</h2>
<p>Total, sent, and received rank message direction. Active months rank recurrence across the calendar. Observed span measures the inclusive month distance between first and last observations, even when activity is sparse. Sustained two-way correspondence first applies minimum volume, duration, and both-direction requirements, then follows the completed metric specification without a composite score.</p>
<p>Mixed and unknown directions are shown as limitations and are never added to directed totals. Outlook and Gmail source counts remain visible inside every integrated row.</p>
</section>
${renderView(results, 'integrated')}
${renderView(results, 'outlook')}
${renderView(results, 'gmail')}
${renderRiskAppendix(results)}
${renderObservations(results)}
<section>
<h2>Fragmentation and interpretation cautions</h2>
<p>${formatNumber(results.fragmentation.aliasSignalGroupCount)} unresolved alias-signal groups involve ${formatNumber(results.fragmentation.participatingMailboxCount)} mailbox rows. Ranked participants are marked <span class="flag">possible-fragmentation</span>; the signals do not merge any addresses. Volume, duration, and reciprocity are mailbox observations, not claims about a natural person or relationship.</p>
</section>`;
  const reveal = [...revealById.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'en-US'))
    .map(([id, value]) => ({ id, value }));
  return htmlShell(
    'Who did I correspond with most?',
    body,
    privateRevealScript(reveal),
  ).replace(
    '</style>',
    '.method-note{color:#52606d;font-size:.9rem}ul{padding-left:1.3rem}section{margin-bottom:2.5rem}h3{margin-top:2rem}</style>',
  );
}

function affectedRankings(context: ReviewMailboxContext): string {
  return context.rankingsAffected.length === 0
    ? 'Connected alias context; not itself in an integrated top 20.'
    : context.rankingsAffected.map((impact) =>
      `${RANKING_LABELS[impact.ranking]} #${String(impact.rank)}`).join('; ');
}

function reviewMailbox(
  context: ReviewMailboxContext,
): string {
  const outlook = context.sourceTotals.outlook;
  const gmail = context.sourceTotals.gmail;
  return `<div class="review-mailbox">
<div data-mailbox-id="${escapeHtml(context.mailboxId)}">${escapeHtml(context.mailboxId)}</div>
<small>Outlook S/R/M/U: ${formatNumber(outlook.sent)}/${formatNumber(outlook.received)}/${formatNumber(outlook.mixed)}/${formatNumber(outlook.unknown)};
Gmail S/R/M/U: ${formatNumber(gmail.sent)}/${formatNumber(gmail.received)}/${formatNumber(gmail.mixed)}/${formatNumber(gmail.unknown)}</small>
<br><small>${escapeHtml(affectedRankings(context))}</small>
</div>`;
}

function mergeReviewRow(
  item: MergeGroupReview,
  itemType: string,
): string {
  return `<tr>
<td>${escapeHtml(item.reviewItemId)}</td>
<td>${escapeHtml(itemType)}<br><code>${escapeHtml(item.signalGroupId)}</code></td>
<td>${item.members.map(reviewMailbox).join('')}</td>
<td>${escapeHtml(item.aliasSignalStatus)}</td>
<td><strong>${escapeHtml(item.suggestedDecision)}</strong><br>${escapeHtml(item.reason)}</td>
<td><code>null</code> — required</td>
</tr>`;
}

function classificationReviewRow(item: ClassificationReview): string {
  return `<tr>
<td>${escapeHtml(item.reviewItemId)}</td>
<td>Mailbox classification${item.aliasSignalGroupIds.length === 0
    ? ''
    : `<br>Alias context: ${item.aliasSignalGroupIds.map((id) => `<code>${escapeHtml(id)}</code>`).join(', ')}`}</td>
<td>${reviewMailbox(item.mailbox)}</td>
<td>${item.selectionReasons.map((reason) =>
    `<span class="flag">${escapeHtml(reason)}</span>`).join(' ')}</td>
<td><strong>${escapeHtml(item.suggestedDecision)}</strong><br>${escapeHtml(item.reason)}</td>
<td><code>null</code> — required</td>
</tr>`;
}

export function generateCorrespondenceCorrectionsReview(options: {
  corrections: CorrespondenceHumanCorrections;
  privateLabels: ReadonlyMap<string, string>;
}): string {
  const { corrections, privateLabels } = options;
  const rows = [
    ...corrections.mergeGroups.map((item) =>
      mergeReviewRow(item, 'Possible merge group')),
    ...corrections.leaveSeparate.map((item) =>
      mergeReviewRow(item, 'Alias group likely left separate')),
    ...corrections.classifications.map(classificationReviewRow),
  ];
  const selectedIds = new Set<string>();
  for (const item of [
    ...corrections.mergeGroups,
    ...corrections.leaveSeparate,
  ]) {
    for (const id of item.mailboxIds) selectedIds.add(id);
  }
  for (const item of corrections.classifications) selectedIds.add(item.mailboxId);
  const reveal = [...selectedIds].sort((left, right) =>
    left.localeCompare(right, 'en-US')).map((id) => {
    const value = privateLabels.get(id);
    if (value === undefined) throw new Error('review-reveal-label-missing');
    return { id, value };
  });
  const body = `<section>
<h2>Bounded Question 1 correction review</h2>
<p>Review only these ${formatNumber(corrections.selection.reviewItemCount)} material items. Suggestions are not decisions and have not changed any ranking. Group totals are context only; no mailbox addresses have been merged.</p>
<p>This review contains ${formatNumber(corrections.mergeGroups.length)} suggested merge groups, ${formatNumber(corrections.leaveSeparate.length)} alias groups suggested to remain separate or uncertain, and ${formatNumber(corrections.classifications.length)} mailbox classifications.</p>
</section>
<table>
<thead><tr><th>Review item</th><th>Type / alias context</th><th>Mailbox and source totals</th><th>Rankings or signal</th><th>Suggestion and reason</th><th>Current decision</th></tr></thead>
<tbody>${rows.join('\n')}</tbody>
</table>
<section>
<h2>Decision boundary</h2>
<p>Edit <code>human-corrections.json</code> locally. Every <code>decision: null</code> must be replaced with one allowed value before reviewed rankings can run. There is no authorization toggle. The overlay applies only to Question 1 and does not modify the global identity model.</p>
</section>`;
  return htmlShell(
    'Question 1 — bounded human corrections',
    body,
    privateRevealScript(reveal),
  ).replace(
    '</style>',
    '.review-mailbox{margin-bottom:.65rem}.review-mailbox small{color:#52606d}</style>',
  );
}

export function correspondenceCorrectionsInstructions(
  correctionsPath = 'working/questions/corresponded-most/human-corrections.json',
): string {
  return `# Question 1 human-correction instructions

Edit \`${correctionsPath}\` locally.

1. Do not change \`version\`, \`question\`, \`scope\`, \`selection\`, \`sourceBinding\`, review-item IDs, mailbox IDs, signal-group IDs, suggestions, reasons, or source/ranking context.
2. In every object under \`mergeGroups\`, replace \`"decision": null\` with exactly one of:
   - \`"merge"\` — every listed mailbox belongs to the same natural person for this Question 1 overlay;
   - \`"leave-separate"\` — keep every listed mailbox as a separate row;
   - \`"uncertain"\` — do not merge the group.
3. In every object under \`leaveSeparate\`, replace \`"decision": null\` with \`"leave-separate"\`, \`"merge"\`, or \`"uncertain"\` after review.
4. In every object under \`classifications\`, replace \`"decision": null\` with exactly one of:
   - \`"exclude-service-or-organization"\`;
   - \`"exclude-shared-or-role"\`;
   - \`"leave-separate"\`;
   - \`"uncertain"\`.
5. Keep valid JSON. Do not add an authorization toggle. Suggestions are advisory and are never treated as approval.
6. Save the file, then rerun the same Codex cleanup prompt. Reviewed rankings must not run while any decision remains \`null\`.

\`uncertain\` is a completed human decision for workflow purposes, but it creates no merge or exclusion.
`;
}

function displayName(row: CorrespondenceRankingRow): string {
  return row.privateLabel.split(' | ')[0] ?? row.privateLabel;
}

function sourceParticipation(row: CorrespondenceRankingRow): string {
  return row.sourcePresence === 'shared'
    ? 'Outlook + Gmail'
    : row.sourcePresence === 'outlook-only'
      ? 'Outlook'
      : 'Gmail';
}

function markdownMetricLeaders(results: CorrespondenceRankingResults): string {
  return CORRESPONDENCE_RANKING_NAMES.map((ranking) => {
    const row = results.views.integrated.rankings[ranking].rows[0];
    return row === undefined
      ? `- **${RANKING_LABELS[ranking]}:** no qualifying row.`
      : `- **${RANKING_LABELS[ranking]}:** ${displayName(row)} — ${metricSummary(ranking, row)}${row.possibleFragmentation ? ' (possible fragmentation)' : ''}.`;
  }).join('\n');
}

function reviewedObservationLines(options: {
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  changes: RankingChange[];
  applied: AppliedCorrespondenceOverlay['applied'];
}): string[] {
  const { before, after, changes, applied } = options;
  const beforeTop20 = new Set(
    Object.values(before.views.integrated.rankings)
      .flatMap((selection) => selection.rows)
      .map((row) => row.mailboxId),
  );
  const reviewedExcludedOriginals = new Set([
    ...applied.explicitlyExcludedServiceMailboxIds,
    ...applied.explicitlyExcludedSharedOrRoleMailboxIds,
    ...applied.merges.filter((merge) =>
      merge.excludedAsServiceOrOrganization)
      .flatMap((merge) => merge.memberMailboxIds),
    ...applied.serviceExcludedSeparateGroups.flatMap((group) =>
      group.memberMailboxIds),
  ]);
  const priorRankedExclusions = [...reviewedExcludedOriginals]
    .filter((id) => beforeTop20.has(id)).length;
  const integratedLeaderChanges = changes.filter((change) =>
    change.view === 'integrated' && change.topEntityChanged).length;
  const integratedTop10Changes = changes.filter((change) =>
    change.view === 'integrated').reduce(
    (sum, change) =>
      sum + change.top10AddedEntityIds.length + change.top10RemovedEntityIds.length,
    0,
  );
  const totalTop10 = after.views.integrated.rankings.highestTotalDirected.rows
    .slice(0, 10);
  const sharedTop10 = totalTop10.filter((row) =>
    row.sourcePresence === 'shared').length;
  const volumeLeader =
    after.views.integrated.rankings.highestTotalDirected.rows[0];
  const spanLeader =
    after.views.integrated.rankings.longestObservedSpan.rows[0];
  const lines = [
    `${String(priorRankedExclusions)} reviewed service/organization or shared/role mailbox rows had appeared somewhere in the prior integrated top-20 tables and are now excluded from human rankings.`,
    `Human cleanup changed the leading entity in ${String(integratedLeaderChanges)} of the six integrated rankings and produced ${String(integratedTop10Changes)} total top-10 additions/removals across those rankings.`,
    `${String(sharedTop10)} of the combined-volume top ten have observations in both Outlook and Gmail; their integrated placement could not be seen from either source alone.`,
  ];
  if (
    volumeLeader !== undefined
    && spanLeader !== undefined
    && volumeLeader.mailboxId !== spanLeader.mailboxId
  ) {
    lines.push(
      `The longest-span leader is not the combined-volume leader: observed duration and correspondence volume identify different patterns.`,
    );
  }
  const fragmentedTop10 = totalTop10.filter((row) =>
    row.possibleFragmentation).length;
  if (fragmentedTop10 > 0) {
    lines.push(
      `${String(fragmentedTop10)} combined-volume top-ten row(s) still carry a possible-fragmentation caution after the reviewed merges.`,
    );
  }
  return lines.slice(0, 5);
}

export function generateReviewedExecutiveSummaryMarkdown(options: {
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  changes: RankingChange[];
  applied: AppliedCorrespondenceOverlay['applied'];
}): string {
  const { after, changes, applied } = options;
  const leader =
    after.views.integrated.rankings.highestTotalDirected.rows[0];
  if (leader === undefined) throw new Error('reviewed-executive-leader-missing');
  const topRows = after.views.integrated.rankings.highestTotalDirected.rows
    .slice(0, 10);
  const integratedChanges = changes.filter((change) =>
    change.view === 'integrated');
  const changedLeaders = integratedChanges.filter((change) =>
    change.topEntityChanged).length;
  const observations = reviewedObservationLines(options);
  return `# Who did I correspond with most?

## Direct answer

By combined sent and received volume, **${displayName(leader)}** ranks first with ${formatNumber(leader.metrics.sent)} sent, ${formatNumber(leader.metrics.received)} received, and ${formatNumber(leader.metrics.directed)} directed messages across ${formatNumber(leader.metrics.activeMonthCount)} active months. This is an integrated Outlook-and-Gmail mailbox observation, not a claim about closeness or relationship importance.

## Top personal correspondents

| Rank | Person or mailbox entity | Sent | Received | Total | Active months | Observed span | Sources | Caution |
| ---: | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
${topRows.map((row) => `| ${String(row.rank)} | ${displayName(row)} | ${formatNumber(row.metrics.sent)} | ${formatNumber(row.metrics.received)} | ${formatNumber(row.metrics.directed)} | ${formatNumber(row.metrics.activeMonthCount)} | ${row.metrics.firstObservedDate ?? 'unknown'} to ${row.metrics.lastObservedDate ?? 'unknown'} | ${sourceParticipation(row)} | ${row.possibleFragmentation ? 'possible fragmentation' : '—'} |`).join('\n')}

## How the answer changes by metric

${markdownMetricLeaders(after)}

Observed span is mathematically valid but can rank sparse correspondence highly; it is not independently evidence of a stronger or more important relationship. Outlook-only and Gmail-only rankings remain in the appendices because the two sources sometimes describe materially different portions of the same reviewed entity’s history.

## What the human corrections changed

The overlay applied ${String(applied.merges.length)} reviewed merges and ${String(applied.reviewedServiceOrOrganizationEntityIds.length)} reviewed service/organization entity exclusions. It left ${String(applied.leaveSeparateReviewItemIds.length)} items separate and preserved ${String(applied.uncertainReviewItemIds.length)} uncertain item without merging. The leading entity changed in ${String(changedLeaders)} of six integrated rankings. These decisions apply only to this answer; no global identity map changed.

## Important cautions

- One natural person may still occupy multiple rows.
- Remaining alias signals are cautions, not accepted identity links.
- Mixed and unknown directions remain excluded from directed totals.
- Volume, duration, source continuity, and reciprocity do not prove caring, motive, closeness, or relationship quality.

## Genuinely useful observations

${observations.map((line) => `- ${line}`).join('\n')}
`;
}

function executiveTopTable(
  results: CorrespondenceRankingResults,
): string {
  const rows = results.views.integrated.rankings.highestTotalDirected.rows
    .slice(0, 10);
  return `<table><thead><tr><th>Rank</th><th>Person or mailbox</th><th>Sent</th><th>Received</th><th>Total</th><th>Active months</th><th>Observed span</th><th>Sources</th><th>Caution</th></tr></thead>
<tbody>${rows.map((row) => `<tr>
<td>${String(row.rank)}</td><td>${privateMailbox(row)}</td>
<td>${formatNumber(row.metrics.sent)}</td><td>${formatNumber(row.metrics.received)}</td><td>${formatNumber(row.metrics.directed)}</td>
<td>${formatNumber(row.metrics.activeMonthCount)}</td>
<td>${escapeHtml(row.metrics.firstObservedDate ?? 'unknown')} – ${escapeHtml(row.metrics.lastObservedDate ?? 'unknown')}</td>
<td>${escapeHtml(sourceParticipation(row))}</td><td>${row.possibleFragmentation ? '<span class="flag">possible fragmentation</span>' : '—'}</td>
</tr>`).join('')}</tbody></table>`;
}

function reviewedRevealRows(
  results: CorrespondenceRankingResults,
): Array<{ id: string; value: string }> {
  const labels = new Map<string, string>();
  for (const view of Object.values(results.views)) {
    for (const selection of Object.values(view.rankings)) {
      for (const row of selection.rows) labels.set(row.mailboxId, displayName(row));
    }
  }
  for (const selection of Object.values(results.excludedHighRiskAppendix.views)) {
    for (const row of selection.rows) labels.set(row.mailboxId, displayName(row));
  }
  return [...labels].sort(([left], [right]) =>
    left.localeCompare(right, 'en-US')).map(([id, value]) => ({ id, value }));
}

function reviewedPrivateShell(
  title: string,
  body: string,
  reveal: Array<{ id: string; value: string }>,
): string {
  return htmlShell(title, body, privateRevealScript(reveal))
    .replace(
      '<p class="warning"><strong>Private local report.</strong> Mailbox labels are masked on every initial load. This report cannot write decisions and no candidate is accepted.</p>',
      '<p class="warning"><strong>Private reviewed Question 1 output.</strong> Labels are masked on every initial load. Human corrections apply only to this answer; no global identity map was changed.</p>',
    );
}

export function generateReviewedExecutiveSummaryHtml(options: {
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  changes: RankingChange[];
  applied: AppliedCorrespondenceOverlay['applied'];
}): string {
  const { after, changes, applied } = options;
  const leader =
    after.views.integrated.rankings.highestTotalDirected.rows[0];
  if (leader === undefined) throw new Error('reviewed-executive-leader-missing');
  const observations = reviewedObservationLines(options);
  const leaders = CORRESPONDENCE_RANKING_NAMES.map((ranking) => {
    const row = after.views.integrated.rankings[ranking].rows[0];
    return row === undefined
      ? `<li><strong>${escapeHtml(RANKING_LABELS[ranking])}:</strong> no qualifying row.</li>`
      : `<li><strong>${escapeHtml(RANKING_LABELS[ranking])}:</strong> ${privateMailbox(row)} — ${escapeHtml(metricSummary(ranking, row))}${row.possibleFragmentation ? ' <span class="flag">possible fragmentation</span>' : ''}.</li>`;
  }).join('');
  const changedLeaders = changes.filter((change) =>
    change.view === 'integrated' && change.topEntityChanged).length;
  const body = `<section><h2>Direct answer</h2>
<p>By combined sent and received volume, ${privateMailbox(leader)} ranks first with ${formatNumber(leader.metrics.sent)} sent, ${formatNumber(leader.metrics.received)} received, and ${formatNumber(leader.metrics.directed)} directed messages across ${formatNumber(leader.metrics.activeMonthCount)} active months. This is an integrated mailbox observation, not a claim about closeness or importance.</p></section>
<section><h2>Top personal correspondents</h2>${executiveTopTable(after)}</section>
<section><h2>How the answer changes by metric</h2><ul>${leaders}</ul>
<p>Observed span can rank sparse correspondence highly and is not independently meaningful. Source-only detail remains in the appendices.</p></section>
<section><h2>What the human corrections changed</h2>
<p>${String(applied.merges.length)} merges and ${String(applied.reviewedServiceOrOrganizationEntityIds.length)} reviewed service/organization entity exclusions were applied. ${String(applied.leaveSeparateReviewItemIds.length)} items remained separate and ${String(applied.uncertainReviewItemIds.length)} uncertain item remained unmerged. ${String(changedLeaders)} of six integrated leaders changed. No global identity map changed.</p></section>
<section><h2>Important cautions</h2><ul>
<li>One natural person may still occupy multiple rows.</li><li>Remaining alias signals are cautions, not identity links.</li>
<li>Mixed and unknown directions are excluded from directed totals.</li><li>Volume, duration, continuity, and reciprocity do not prove relationship meaning.</li>
</ul></section>
<section><h2>Genuinely useful observations</h2><ul>${observations.map((line) =>
    `<li>${escapeHtml(line)}</li>`).join('')}</ul></section>`;
  return reviewedPrivateShell(
    'Who did I correspond with most? — reviewed answer',
    body,
    reviewedRevealRows(after),
  ).replace(
    '</style>',
    '@media print{.controls{display:none}body{font-size:10pt;padding:.4in}section{break-inside:avoid}table{font-size:8pt;margin:.4rem 0}th,td{padding:.25rem}}</style>',
  );
}

function rankText(rank: number | null): string {
  return rank === null ? 'outside the bounded table' : `#${String(rank)}`;
}

function supplementalRankChanges(
  delta: FinalSupplementalAnswerDelta,
): string {
  return CORRESPONDENCE_RANKING_NAMES.map((ranking) =>
    `${RANKING_LABELS[ranking]} ${rankText(delta.beforeRanks[ranking])} → ${rankText(delta.afterRanks[ranking])}`)
    .join('; ');
}

function supplementalMarkdownExclusionLabels(
  delta: FinalSupplementalAnswerDelta,
): string {
  return delta.supplementalExclusions.map((row) =>
    row.privateLabel.split(' | ')[0] ?? row.privateLabel).join(' and ');
}

export function generateFinalSupplementalAnswerMarkdown(options: {
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  changes: RankingChange[];
  applied: AppliedCorrespondenceOverlay['applied'];
  delta: FinalSupplementalAnswerDelta;
}): string {
  const { after, delta } = options;
  const leader =
    after.views.integrated.rankings.highestTotalDirected.rows[0];
  if (leader === undefined) throw new Error('final-answer-leader-missing');
  const topRows = after.views.integrated.rankings.highestTotalDirected.rows
    .slice(0, 10);
  const observations = reviewedObservationLines(options).slice(0, 4);
  return `# Who did I correspond with most?

## Direct answer

By combined sent-and-received volume, **${displayName(leader)}** ranks first with ${formatNumber(leader.metrics.directed)} directed messages: ${formatNumber(leader.metrics.sent)} sent and ${formatNumber(leader.metrics.received)} received. This is a reviewed Outlook-and-Gmail mailbox result, not a claim about closeness or relationship importance.

## Top personal correspondents

| Rank | Person or mailbox entity | Sent | Received | Total | Active months | Sources |
| ---: | --- | ---: | ---: | ---: | ---: | --- |
${topRows.map((row) => `| ${String(row.rank)} | ${displayName(row)} | ${formatNumber(row.metrics.sent)} | ${formatNumber(row.metrics.received)} | ${formatNumber(row.metrics.directed)} | ${formatNumber(row.metrics.activeMonthCount)} | ${sourceParticipation(row)} |`).join('\n')}

## What the six measures show

${markdownMetricLeaders(after)}

The measures answer different questions: volume and sent count emphasize scale, received count emphasizes inbound traffic, active months emphasizes repeated activity, observed span can reward sparse long-running contact, and sustained two-way requires qualifying activity in both directions.

## Final corrections

Merging the final address into **${delta.targetLabel}** increased the reviewed total from ${formatNumber(delta.beforeRow.metrics.directed)} to ${formatNumber(delta.afterRow.metrics.directed)} directed messages (${formatNumber(delta.beforeRow.metrics.sent)} → ${formatNumber(delta.afterRow.metrics.sent)} sent; ${formatNumber(delta.beforeRow.metrics.received)} → ${formatNumber(delta.afterRow.metrics.received)} received). Its metric ranks changed as follows: ${supplementalRankChanges(delta)}.

${supplementalMarkdownExclusionLabels(delta)} were removed from personal rankings as service/organization rows. The eligible integrated population changed from ${formatNumber(delta.eligibleBefore)} to ${formatNumber(delta.eligibleAfter)} rows.

## Useful observations

${observations.map((line) => `- ${line}`).join('\n')}

## Remaining cautions

- One natural person may still occupy multiple rows; unresolved alias signals remain cautions only.
- Observed span can be long despite sparse activity.
- Mixed and unknown directions are excluded from directed totals.
- Counts and ranks do not establish relationship meaning, quality, motive, or current contactability.
`;
}

export function generateFinalSupplementalAnswerHtml(options: {
  before: CorrespondenceRankingResults;
  after: CorrespondenceRankingResults;
  changes: RankingChange[];
  applied: AppliedCorrespondenceOverlay['applied'];
  delta: FinalSupplementalAnswerDelta;
}): string {
  const { after, delta } = options;
  const leader =
    after.views.integrated.rankings.highestTotalDirected.rows[0];
  if (leader === undefined) throw new Error('final-answer-leader-missing');
  const observations = reviewedObservationLines(options).slice(0, 4);
  const leaders = CORRESPONDENCE_RANKING_NAMES.map((ranking) => {
    const row = after.views.integrated.rankings[ranking].rows[0];
    return row === undefined
      ? `<li><strong>${escapeHtml(RANKING_LABELS[ranking])}:</strong> no qualifying row.</li>`
      : `<li><strong>${escapeHtml(RANKING_LABELS[ranking])}:</strong> ${privateMailbox(row)} — ${escapeHtml(metricSummary(ranking, row))}.</li>`;
  }).join('');
  const supplementalLabels = delta.supplementalExclusions.map((row) =>
    `<span data-mailbox-id="${escapeHtml(row.mailboxId)}">${escapeHtml(row.mailboxId)}</span>`)
    .join(' and ');
  const body = `<section><h2>Direct answer</h2>
<p>By combined sent-and-received volume, ${privateMailbox(leader)} ranks first with ${formatNumber(leader.metrics.directed)} directed messages: ${formatNumber(leader.metrics.sent)} sent and ${formatNumber(leader.metrics.received)} received. This is a reviewed Outlook-and-Gmail mailbox result, not a claim about closeness or relationship importance.</p></section>
<section><h2>Top personal correspondents</h2>${executiveTopTable(after)}</section>
<section><h2>What the six measures show</h2><ul>${leaders}</ul>
<p>Volume, inbound traffic, repeated monthly activity, observed duration, and sustained two-way activity describe different patterns. Observed span can reward sparse correspondence.</p></section>
<section><h2>Final corrections</h2>
<p>Merging the final address into <span data-mailbox-id="${escapeHtml(delta.targetMailboxId)}">${escapeHtml(delta.targetMailboxId)}</span> increased the reviewed total from ${formatNumber(delta.beforeRow.metrics.directed)} to ${formatNumber(delta.afterRow.metrics.directed)} directed messages (${formatNumber(delta.beforeRow.metrics.sent)} → ${formatNumber(delta.afterRow.metrics.sent)} sent; ${formatNumber(delta.beforeRow.metrics.received)} → ${formatNumber(delta.afterRow.metrics.received)} received). Metric ranks: ${escapeHtml(supplementalRankChanges(delta))}.</p>
<p>${supplementalLabels} were removed from personal rankings as service/organization rows. Eligible rows changed from ${formatNumber(delta.eligibleBefore)} to ${formatNumber(delta.eligibleAfter)}.</p></section>
<section><h2>Useful observations</h2><ul>${observations.map((line) =>
    `<li>${escapeHtml(line)}</li>`).join('')}</ul></section>
<section><h2>Remaining cautions</h2><ul>
<li>One natural person may still occupy multiple rows; unresolved alias signals remain cautions only.</li>
<li>Mixed and unknown directions are excluded from directed totals.</li>
<li>Counts and ranks do not establish relationship meaning, quality, motive, or current contactability.</li>
</ul></section>`;
  const labels = new Map(
    reviewedRevealRows(after).map((row) => [row.id, row.value]),
  );
  labels.set(delta.targetMailboxId, delta.targetLabel);
  for (const row of delta.supplementalExclusions) {
    labels.set(
      row.mailboxId,
      row.privateLabel.split(' | ')[0] ?? row.privateLabel,
    );
  }
  return reviewedPrivateShell(
    'Who did I correspond with most? — final answer',
    body,
    [...labels].sort(([left], [right]) =>
      left.localeCompare(right, 'en-US')).map(([id, value]) => ({ id, value })),
  ).replace(
    '</style>',
    '@media print{.controls{display:none}body{font-size:9pt;padding:.25in}section{break-inside:avoid}table{font-size:7.5pt;margin:.25rem 0}th,td{padding:.18rem}}</style>',
  );
}

export function generateReviewedAppendicesHtml(options: {
  results: CorrespondenceRankingResults;
  changes: RankingChange[];
  reviewedExclusions: ReviewedExcludedContext[];
}): string {
  const { results, changes, reviewedExclusions } = options;
  const rankings = (view: CorrespondenceViewName): string =>
    `<section><h2>${escapeHtml(VIEW_LABELS[view])}</h2>
${CORRESPONDENCE_RANKING_NAMES.map((ranking) =>
      `<h3>${escapeHtml(RANKING_LABELS[ranking])}</h3>${rankingTable(results.views[view].rankings[ranking])}`).join('')}</section>`;
  const labels = new Map(
    reviewedRevealRows(results).map((row) => [row.id, row.value]),
  );
  for (const exclusion of reviewedExclusions) {
    labels.set(
      exclusion.mailboxId,
      exclusion.privateLabel.split(' | ')[0] ?? exclusion.privateLabel,
    );
  }
  const exclusionRows = reviewedExclusions.map((row) => `<tr>
<td><span data-mailbox-id="${escapeHtml(row.mailboxId)}">${escapeHtml(row.mailboxId)}</span></td>
<td>${escapeHtml(row.exclusion)}</td><td>${escapeHtml(row.sourcePresence)}</td>
<td>${formatNumber(row.outlook.sent)} / ${formatNumber(row.outlook.received)}</td>
<td>${formatNumber(row.gmail.sent)} / ${formatNumber(row.gmail.received)}</td></tr>`).join('');
  const changeRows = changes.map((change) => `<tr>
<td>${escapeHtml(VIEW_LABELS[change.view])}</td><td>${escapeHtml(RANKING_LABELS[change.ranking])}</td>
<td>${String(change.topEntityChanged)}</td><td>${String(change.top10AddedEntityIds.length)}</td>
<td>${String(change.top10RemovedEntityIds.length)}</td><td>${String(change.materialRankChanges.length)}</td></tr>`).join('');
  const fragmentation = new Map<string, {
    row: CorrespondenceRankingRow;
    rankings: string[];
  }>();
  for (const [ranking, selection] of Object.entries(
    results.views.integrated.rankings,
  ) as Array<[CorrespondenceRankingName, RankingSelection]>) {
    for (const row of selection.rows.filter((candidate) =>
      candidate.possibleFragmentation)) {
      const current = fragmentation.get(row.mailboxId)
        ?? { row, rankings: [] };
      current.rankings.push(`${RANKING_LABELS[ranking]} #${String(row.rank)}`);
      fragmentation.set(row.mailboxId, current);
    }
  }
  const fragmentationRows = [...fragmentation.values()].map(({ row, rankings: affected }) =>
    `<tr><td>${privateMailbox(row)}</td><td>${escapeHtml(affected.join('; '))}</td><td>${escapeHtml(row.aliasSignalGroupIds.join(', '))}</td></tr>`).join('');
  const body = `${rankings('integrated')}${rankings('outlook')}${rankings('gmail')}
<section><h2>Reviewed exclusions</h2>
<table><thead><tr><th>Mailbox/entity</th><th>Exclusion</th><th>Sources</th><th>Outlook S/R</th><th>Gmail S/R</th></tr></thead><tbody>${exclusionRows}</tbody></table></section>
<section><h2>Unresolved fragmentation cautions in integrated rankings</h2>
<table><thead><tr><th>Mailbox/entity</th><th>Rankings affected</th><th>Alias groups</th></tr></thead><tbody>${fragmentationRows}</tbody></table></section>
<section><h2>Before/after ranking changes</h2>
<table><thead><tr><th>View</th><th>Ranking</th><th>Leader changed</th><th>Top-10 added</th><th>Top-10 removed</th><th>Material rank changes</th></tr></thead><tbody>${changeRows}</tbody></table>
<p>Detailed row IDs and ranks are recorded in <code>results.json</code>. A material rank change is at least three positions, an entry, or an exit within the bounded top 20.</p></section>`;
  const reveal = [...labels].sort(([left], [right]) =>
    left.localeCompare(right, 'en-US')).map(([id, value]) => ({ id, value }));
  return reviewedPrivateShell(
    'Who did I correspond with most? — reviewed appendices',
    body,
    reveal,
  );
}
