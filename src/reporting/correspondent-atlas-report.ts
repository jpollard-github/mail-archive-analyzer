import {
  atomicPrivateText,
  defaultPersonResolutionPaths,
  readJson,
  type PersonResolutionPaths,
} from '../identity/paths.js';
import { escapeHtml, htmlShell, privateRevealScript } from './person-resolution-shared.js';

export async function generateCorrespondentAtlasPreviewReport(
  options: { paths?: Partial<PersonResolutionPaths> } = {},
): Promise<{ sectionCount: number; outputPath: string }> {
  const paths = { ...defaultPersonResolutionPaths(), ...options.paths };
  const atlas = await readJson<{
    rowCountsBySection: Record<string, number>;
    sections: Record<string, unknown>;
    boundedPrivateLookup: Array<{ mailboxId: string; displayLabel: string }>;
  }>(paths.atlasPreview);
  const renderValue = (value: unknown): string => {
    if (Array.isArray(value)) {
      if (value.length === 0) return '<p>None in the bounded selection.</p>';
      return `<table><tbody>${value.map((row) => {
        const record = row as Record<string, unknown>;
        const ids = typeof record.mailboxId === 'string'
          ? [record.mailboxId]
          : Array.isArray(record.memberMailboxIds)
            ? record.memberMailboxIds.filter((id): id is string => typeof id === 'string')
            : [];
        return `<tr><td>${ids.map((id) => `<div data-mailbox-id="${escapeHtml(id)}">${escapeHtml(id)}</div>`).join('')}</td><td><code>${escapeHtml(JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'mailboxId' && key !== 'memberMailboxIds'))))}</code></td></tr>`;
      }).join('')}</tbody></table>`;
    }
    return `<p>${escapeHtml(JSON.stringify(value))}</p>`;
  };
  const body = Object.entries(atlas.sections).map(([name, value]) =>
    `<h2>${escapeHtml(name.replaceAll(/([A-Z])/gu, ' $1'))}</h2>${typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.entries(value as Record<string, unknown>).map(([sub, rows]) =>
        `<h3>${escapeHtml(sub)}</h3>${renderValue(rows)}`).join('')
      : renderValue(value)}`).join('');
  const reveal = atlas.boundedPrivateLookup.map((row) => ({ id: row.mailboxId, value: row.displayLabel }));
  await atomicPrivateText(
    paths.atlasReport,
    htmlShell('Phase 5B mailbox-level correspondent atlas preview', body, privateRevealScript(reveal)),
  );
  return { sectionCount: Object.keys(atlas.sections).length, outputPath: paths.atlasReport };
}

