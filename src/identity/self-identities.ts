import { readFile } from 'node:fs/promises';
import { classifyDirection, loadSelfAddresses } from '../lib/identity-workflow.js';
import {
  atomicPrivateJson,
  defaultPersonResolutionPaths,
  mailboxId,
  normalizeAddress,
  readJson,
  readNdjson,
  sha256Buffer,
  sha256File,
  sortedUnique,
  type PersonResolutionPaths,
} from './paths.js';
import { exactAddresses, type DirectedRecord } from './mailbox-records.js';

type SelfIdentityConfig = {
  version: number;
  identities: Array<{ label: string; addresses?: string[]; aliases?: string[] }>;
};
type IdentityEvidenceRow = {
  evidenceType: string;
  source: string;
  address?: string;
  addresses?: string[];
};
export async function validatePersonResolutionEntry(
  paths: Partial<PersonResolutionPaths> = {},
): Promise<{ passed: boolean; reasonCodes: string[] }> {
  const resolved = { ...defaultPersonResolutionPaths(), ...paths };
  const reasons: string[] = [];
  try {
    const [completed, report] = await Promise.all([
      readJson<Record<string, unknown>>(resolved.closeoutCompleted),
      readFile(resolved.closeoutCompletedReport, 'utf8'),
    ]);
    const decisionCounts = completed.decisionCounts as Record<string, unknown> | undefined;
    const expected: Record<string, unknown> = {
      decisionCount: 28,
      evidenceReviewedCount: 28,
      safetyAcknowledgedCount: 7,
      authorizePhase5B: true,
      validationPassed: true,
      evidenceCurrent: true,
      packetValidationPassed: true,
      integrityAuditsPassed: true,
      phase5BReady: true,
      phase5BAuthorizedByHuman: true,
      phase5BStartedAutomatically: false,
    };
    for (const [key, value] of Object.entries(expected)) {
      if (completed[key] !== value) reasons.push(`person-resolution-entry-${key}-mismatch`);
    }
    if (
      decisionCounts?.accepted !== 28
      || decisionCounts.pending !== 0
      || decisionCounts.rejected !== 0
      || decisionCounts.deferred !== 0
    ) reasons.push('person-resolution-entry-decision-counts-mismatch');
    if (!Array.isArray(completed.boundedReasonCodes) || completed.boundedReasonCodes.length !== 0) {
      reasons.push('person-resolution-entry-bounded-reasons-present');
    }
    if (!report.includes('data-private-revealed="false"')) {
      reasons.push('person-resolution-entry-completed-report-not-masked');
    }
  } catch {
    reasons.push('person-resolution-entry-artifact-read-failed');
  }
  return { passed: reasons.length === 0, reasonCodes: sortedUnique(reasons) };
}

function addressAppearsInEvidence(row: IdentityEvidenceRow, address: string): boolean {
  return normalizeAddress(row.address) === address
    || (row.addresses ?? []).some((value) => normalizeAddress(value) === address);
}

export async function applyConfirmedSelfIdentityDelta(options: {
  confirmedAddresses: string[];
  paths?: Partial<PersonResolutionPaths>;
}): Promise<Record<string, unknown>> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const gate = await validatePersonResolutionEntry(paths);
  if (!gate.passed) throw new Error(`person-resolution-entry-gate-failed:${gate.reasonCodes.join(',')}`);
  const confirmed = sortedUnique(options.confirmedAddresses.map((value) => {
    const address = normalizeAddress(value);
    if (!address) throw new Error('person-resolution-confirmed-self-address-invalid');
    return address;
  }));
  if (confirmed.length === 0) throw new Error('person-resolution-confirmed-self-addresses-empty');
  const beforeBytes = await readFile(paths.identities);
  const config = JSON.parse(beforeBytes.toString('utf8')) as SelfIdentityConfig;
  if (config.version !== 1 || !Array.isArray(config.identities)) {
    throw new Error('person-resolution-self-identity-config-invalid');
  }
  const oldSelf = await loadSelfAddresses(paths.identities);
  const added = confirmed.filter((address) => !oldSelf.has(address));
  const alreadyPresent = confirmed.filter((address) => oldSelf.has(address));
  const newSelf = new Set([...oldSelf, ...confirmed]);
  const perAddress = new Map(confirmed.map((address) => [address, {
    status: oldSelf.has(address) ? 'already-present' : 'added',
    existingDerivedMessageOccurrenceCount: 0,
    affectedDirectionRowCount: 0,
    affectedIdentityEvidenceRowCount: 0,
  }]));
  let affectedDirectionRows = 0;
  for (const path of [paths.outlookDirected, paths.gmailDirected]) {
    const records = await readNdjson<DirectedRecord>(path);
    for (const record of records) {
      const addresses = exactAddresses(record);
      for (const address of confirmed) {
        if (addresses.has(address)) {
          const item = perAddress.get(address);
          if (item) item.existingDerivedMessageOccurrenceCount += 1;
        }
        const individually = new Set([...oldSelf, address]);
        if (classifyDirection(record, oldSelf) !== classifyDirection(record, individually)) {
          const item = perAddress.get(address);
          if (item) item.affectedDirectionRowCount += 1;
        }
      }
      if (classifyDirection(record, oldSelf) !== classifyDirection(record, newSelf)) {
        affectedDirectionRows += 1;
      }
    }
  }
  const identityRows = await readNdjson<IdentityEvidenceRow>(paths.identityEvidence, true);
  for (const row of identityRows) {
    for (const address of confirmed) {
      if (addressAppearsInEvidence(row, address)) {
        const item = perAddress.get(address);
        if (item) item.affectedIdentityEvidenceRowCount += 1;
      }
    }
  }
  for (const address of added) {
    config.identities.push({
      label: 'Phase 5B explicit human-confirmed self identity',
      addresses: [address],
      aliases: [],
    });
  }
  if (added.length > 0) await atomicPrivateJson(paths.identities, config);
  const afterBytes = await readFile(paths.identities);
  const audit = {
    version: 1,
    phase: '5B',
    generatedAt: new Date().toISOString(),
    explicitHumanConfirmationRequired: true,
    priorConfiguredCount: oldSelf.size,
    addedCount: added.length,
    alreadyPresentCount: alreadyPresent.length,
    afterConfiguredCount: newSelf.size,
    affectedDirectionRowCount: affectedDirectionRows,
    confirmedAddresses: confirmed.map((address) => ({
      opaqueConfirmedIdentityId: mailboxId(address),
      normalizedAddress: address,
      ...perAddress.get(address),
    })),
    beforeConfigurationSha256: sha256Buffer(beforeBytes),
    afterConfigurationSha256: sha256Buffer(afterBytes),
    closeoutCompletionSha256: await sha256File(paths.closeoutCompleted),
    sourceArchivesReopened: false,
    attachmentBinaryAccessed: false,
    phase5ACloseoutRewritten: false,
  };
  await atomicPrivateJson(paths.selfIdentityDelta, audit);
  return audit;
}
