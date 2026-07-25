import { createHash } from 'node:crypto';
import type { DisplayNameAliasSignalGroup, MailboxEntity, MailboxSourcePresence } from './model.js';
import {
  atomicPrivateJson,
  compareText,
  defaultPersonResolutionPaths,
  normalizeAddress,
  pathExists,
  readJson,
  readNdjson,
  sortedUnique,
  type PersonResolutionPaths,
} from './paths.js';

const ALIAS_SIGNAL_GROUP_CAP = 200;
const SYSTEM_LABELS = new Set([
  'all mail', 'archive', 'category forums', 'category promotions', 'category social',
  'category updates', 'draft', 'drafts', 'important', 'inbox', 'junk', 'sent',
  'sent items', 'spam', 'starred', 'trash',
]);
type AliasReview = {
  version: number;
  automaticMergesApplied: boolean;
  candidates: Array<{ reason: string; keys: string[] }>;
};
const normalizedName = (value: string): string =>
  value.normalize('NFC').trim().toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function entityNames(entity: MailboxEntity): Set<string> {
  return new Set([
    ...entity.sources.gmail.displayNameVariants.map((row) => normalizedName(row.value)),
    ...entity.sources.outlook.displayNameVariants.map((row) => normalizedName(row.value)),
    ...entity.contactEvidence.displayNameContexts.map(normalizedName),
  ].filter(Boolean));
}
export function entityContexts(entity: MailboxEntity): Set<string> {
  return new Set([
    ...entity.sources.gmail.folderOrLabelEvidence.map((row) => row.value),
    ...entity.sources.outlook.folderOrLabelEvidence.map((row) => row.value),
  ].filter((value) => !SYSTEM_LABELS.has(value.trim().toLocaleLowerCase('en-US'))));
}
export const pairKey = (left: string, right: string): string =>
  [left, right].sort(compareText).join(':');
export function monthsOverlap(left: MailboxEntity, right: MailboxEntity): boolean {
  const leftMonths = new Set([
    ...left.sources.gmail.activeMonths,
    ...left.sources.outlook.activeMonths,
  ]);
  return [...right.sources.gmail.activeMonths, ...right.sources.outlook.activeMonths]
    .some((month) => leftMonths.has(month));
}
export function historicallyPlausible(left: MailboxEntity, right: MailboxEntity): boolean {
  if (!left.firstObservedDate || !left.lastObservedDate || !right.firstObservedDate || !right.lastObservedDate) {
    return true;
  }
  const gapYears = left.lastObservedDate < right.firstObservedDate
    ? Number(right.firstObservedDate.slice(0, 4)) - Number(left.lastObservedDate.slice(0, 4))
    : right.lastObservedDate < left.firstObservedDate
      ? Number(left.firstObservedDate.slice(0, 4)) - Number(right.lastObservedDate.slice(0, 4))
      : 0;
  return gapYears <= 10;
}
function signalGroupId(members: string[]): string {
  return `AliasSignal-${createHash('sha256')
    .update(`alias-signal:${members.join(':')}`)
    .digest('hex').slice(0, 16)}`;
}

export async function buildDisplayNameAliasSignals(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const entities = await readNdjson<MailboxEntity>(paths.mailboxEntities, true);
  const byId = new Map(entities.map((entity) => [entity.mailboxId, entity]));
  const byAddress = new Map(entities.map((entity) => [entity.normalizedAddress, entity.mailboxId]));
  const parent = new Map<string, string>();
  const find = (value: string): string => {
    const current = parent.get(value);
    if (current === undefined) {
      parent.set(value, value);
      return value;
    }
    if (current === value) return value;
    const root = find(current);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(rightRoot, leftRoot);
  };
  if (await pathExists(paths.aliasReview)) {
    const aliasReview = await readJson<AliasReview>(paths.aliasReview);
    if (aliasReview.automaticMergesApplied) {
      throw new Error('phase5b-alias-review-contains-automatic-merges');
    }
    for (const alias of aliasReview.candidates) {
      if (alias.reason !== 'same-normalized-display-name') continue;
      const members = sortedUnique(alias.keys
        .map((value) => normalizeAddress(value))
        .filter((value): value is string => value !== undefined)
        .map((address) => byAddress.get(address))
        .filter((value): value is string => value !== undefined)
        .filter((id) => byId.get(id)?.authoritativeSelf !== true));
      for (let index = 1; index < members.length; index += 1) {
        union(members[0] as string, members[index] as string);
      }
    }
  }
  const componentMembers = new Map<string, Set<string>>();
  for (const member of parent.keys()) {
    const root = find(member);
    const values = componentMembers.get(root) ?? new Set<string>();
    values.add(member);
    componentMembers.set(root, values);
  }
  const allGroups: DisplayNameAliasSignalGroup[] = [];
  for (const values of componentMembers.values()) {
    const members = [...values].sort(compareText);
    if (members.length < 2) continue;
    const memberEntities = members.map((id) => byId.get(id))
      .filter((entity): entity is MailboxEntity => entity !== undefined);
    if (memberEntities.length !== members.length) {
      throw new Error('phase5b-alias-signal-mailbox-reference-missing');
    }
    const presence: Record<MailboxSourcePresence, number> = {
      'gmail-only': 0,
      'outlook-only': 0,
      shared: 0,
    };
    for (const entity of memberEntities) presence[entity.sourcePresence] += 1;
    let overlappingPairs = 0;
    for (let left = 0; left < memberEntities.length; left += 1) {
      for (let right = left + 1; right < memberEntities.length; right += 1) {
        if (monthsOverlap(memberEntities[left] as MailboxEntity, memberEntities[right] as MailboxEntity)) {
          overlappingPairs += 1;
        }
      }
    }
    const contextMembership = new Map<string, number>();
    for (const entity of memberEntities) {
      for (const context of entityContexts(entity)) {
        contextMembership.set(context, (contextMembership.get(context) ?? 0) + 1);
      }
    }
    const risks: string[] = [];
    if (memberEntities.some((entity) => entity.riskSignals.serviceOrOrganization)) {
      risks.push('service-or-organization-risk');
    }
    if (memberEntities.some((entity) => entity.riskSignals.sharedOrRoleMailbox)) {
      risks.push('shared-or-role-mailbox-risk');
    }
    if (memberEntities.some((entity) => entity.signatureEvidence.boundedSampleRiskFlags.length > 0)) {
      risks.push('signature-risk-evidence');
    }
    const memberSet = new Set(members);
    const contact = memberEntities.some((entity) =>
      entity.contactEvidence.coMemberMailboxIds.some((id) => memberSet.has(id)));
    const totalAppearances = memberEntities.reduce((sum, entity) =>
      sum + entity.sources.gmail.messageAppearances + entity.sources.outlook.messageAppearances, 0);
    const status = risks.some((risk) =>
      risk === 'service-or-organization-risk' || risk === 'shared-or-role-mailbox-risk')
      ? 'likely-common-name-or-organization'
      : totalAppearances <= 5 && !contact
        ? 'too-little-evidence'
        : 'possible-fragmentation';
    allGroups.push({
      signalGroupId: signalGroupId(members),
      memberMailboxIds: members,
      mailboxCount: members.length,
      sourcePresenceDistribution: presence,
      totalMessageAppearances: totalAppearances,
      timelineOverlap: {
        anyOverlapObserved: overlappingPairs > 0,
        overlappingMailboxPairCount: overlappingPairs,
      },
      sharedUserCreatedContextCount: [...contextMembership.values()].filter((count) => count >= 2).length,
      riskFlags: sortedUnique(risks),
      independentContactCoMembershipExists: contact,
      suggestedSignalStatus: status,
      candidateDecisionRequired: false,
    });
  }
  allGroups.sort((left, right) =>
    right.mailboxCount - left.mailboxCount
    || right.totalMessageAppearances - left.totalMessageAppearances
    || compareText(left.signalGroupId, right.signalGroupId));
  const groups = allGroups.slice(0, ALIAS_SIGNAL_GROUP_CAP);
  const artifact = {
    version: 1,
    bounded: true,
    containsAllMailboxIdentities: false,
    containsFullPrivateLookup: false,
    containsAllMessages: false,
    containsFullBodies: false,
    containsAttachmentBytes: false,
    containsFullContacts: false,
    containsFullCalendar: false,
    selectionRules: [
      'Same normalized display-name signals are represented as connected components, not pairwise cliques.',
      `At most ${String(ALIAS_SIGNAL_GROUP_CAP)} signal groups are retained.`,
      'Signal groups never enter the person-resolution decision queue and never influence merged totals.',
    ],
    rowCountsBySection: { signalGroups: groups.length },
    truncatedSections: allGroups.length > groups.length ? ['signalGroups'] : [],
    signalGroupCount: groups.length,
    qualifyingSignalGroupCount: allGroups.length,
    signalGroupCap: ALIAS_SIGNAL_GROUP_CAP,
    candidateDecisionRequired: false,
    influencesMergedPersonTotals: false,
    groups,
  };
  await atomicPrivateJson(paths.displayNameAliasSignals, artifact);
  return artifact;
}
