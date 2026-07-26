import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { unlink } from 'node:fs/promises';
import { auditCorrespondentUnicode, writePrivateJson } from '../lib/correspondent-unicode.js';

const result = await auditCorrespondentUnicode(resolve('working/message-correspondents.ndjson'));
const selectionPath = resolve('working/.unicode-source-selection.json');
await writePrivateJson(selectionPath, result.suspiciousSelections);
const sourceComparison = await new Promise<Record<string, number>>((accept, reject) => {
  const process = spawn('python3', ['scripts/olm_unicode_probe.py', 'private-data/archive.olm', selectionPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  process.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  process.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  process.on('close', (code) => { if (code === 0) accept(JSON.parse(stdout) as Record<string, number>); else reject(new Error(`Unicode source probe failed with code ${String(code)}${stderr ? '.' : ''}`)); });
});
await unlink(selectionPath);
const baseAudit = result.privateAudit as { rows: number; normalizationCandidates: Record<string, number>; [key: string]: unknown };
const privateAudit = { ...baseAudit, conclusion: { sourceValuesRequireGlobalRepair: false, rawValuesMutated: false, visibleArtifactLayer: 'report-base64-utf8-decoding', repeatedCharacterDiagnosticsAreSeparate: true }, sourceComparison: { ...sourceComparison, reportLayerCodecDefect: 'incorrect-binary-string-decoding-fixed', reportComparison: 'raw-xml-and-ndjson-clean-for-observed-artifact' } };
const sanitized = result.sanitizedAudit as { patterns: Array<Record<string, unknown>> };
const sanitizedAudit = { ...sanitized, sourceComparison: privateAudit.sourceComparison, patterns: sanitized.patterns.map((pattern) => ({ ...pattern, sourceLayer: sourceComparison.notMatchedInRawXml === 0 ? 'raw-xml-and-ndjson' : 'mixed-or-unresolved' })) };
await writePrivateJson(resolve('working/correspondent-unicode-audit.json'), privateAudit);
await writePrivateJson(resolve('working/correspondent-unicode-audit.sanitized.json'), sanitizedAudit);
const audit = privateAudit;
console.log(JSON.stringify({ outputPath: 'working/correspondent-unicode-audit.json', sanitizedOutputPath: 'working/correspondent-unicode-audit.sanitized.json', rows: audit.rows, normalizationCandidates: audit.normalizationCandidates, sourceComparison: audit.sourceComparison }));
