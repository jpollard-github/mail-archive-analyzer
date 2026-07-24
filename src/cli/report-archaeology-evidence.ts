import { defaultArchaeologyEvidencePaths, generateSupplementReport } from '../lib/archaeology-evidence.js';
import { createCorrespondenceArchaeologyReport } from '../lib/correspondence-archaeology-report.js';
import { readFile } from 'node:fs/promises';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const paths = defaultArchaeologyEvidencePaths(); await createCorrespondenceArchaeologyReport(paths.enrichedSummary, paths.mainReport); const supplement = JSON.parse(await readFile(paths.supplement, 'utf8')) as Record<string, unknown>; const html = generateSupplementReport(supplement); await mkdir(resolve(paths.supplementReport, '..'), { recursive: true, mode: 0o700 }); const temporary = `${paths.supplementReport}.${String(process.pid)}.tmp`; await writeFile(temporary, html, { mode: 0o600 }); await rename(temporary, paths.supplementReport); await chmod(paths.supplementReport, 0o600); console.log(JSON.stringify({ outputPaths: [paths.mainReport, paths.supplementReport] }));
