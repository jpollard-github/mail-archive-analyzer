import { mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isLocalUntrackedReviewNote, validateReviewFiles } from './repo-review.js';

function run(command: string, arguments_: string[], cwd: string): string {
  const result = spawnSync(command, arguments_, { cwd, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr.trim() || result.stdout.trim() || 'unknown error'}`);
  return result.stdout;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.every((entry: unknown) => typeof entry === 'string');
}

const repositoryRoot = process.cwd();
const prohibitedIdentifierValue = process.env.REPOSITORY_REVIEW_PROHIBITED_IDENTIFIERS_JSON;
let prohibitedIdentifiers: string[] = [];
if (prohibitedIdentifierValue !== undefined) {
  const parsed: unknown = JSON.parse(prohibitedIdentifierValue);
  if (!isStringArray(parsed)) {
    throw new Error('Repository-review prohibited identifier configuration must be a JSON string array.');
  }
  prohibitedIdentifiers = [...parsed];
}
const trackedOutput = run('git', ['ls-files', '--cached', '-z'], repositoryRoot);
const deletedOutput = run('git', ['ls-files', '--deleted', '-z'], repositoryRoot);
const untrackedOutput = run('git', ['ls-files', '--others', '--exclude-standard', '-z'], repositoryRoot);
const deletedPaths = new Set(deletedOutput.split('\0').filter((path) => path.length > 0));
const trackedPaths = trackedOutput.split('\0')
  .filter((path) => path.length > 0 && !deletedPaths.has(path));
const untrackedPaths = untrackedOutput.split('\0')
  .filter((path) => path.length > 0 && !isLocalUntrackedReviewNote(path));
const selectedPaths = [...trackedPaths, ...untrackedPaths];
const validationOptions = { prohibitedIdentifiers };
const safePaths = await validateReviewFiles(repositoryRoot, selectedPaths, validationOptions);
if (safePaths.length === 0) throw new Error('No safe files were selected for repository review.');

const timestamp = new Date().toISOString().replaceAll(':', '').replaceAll('-', '').replace(/\.\d{3}Z$/, 'Z');
const outputDirectory = resolve(repositoryRoot, 'repo-reviews');
const archiveName = `mail-archive-analyzer-repo-review-${timestamp}.zip`;
const archivePath = resolve(outputDirectory, archiveName);
await mkdir(outputDirectory, { recursive: true });
run('zip', ['-q', archivePath, '--', ...safePaths], repositoryRoot);
const listing = run('unzip', ['-Z1', archivePath], repositoryRoot).split('\n').filter((path) => path.length > 0).sort((left, right) => left.localeCompare(right));
if (JSON.stringify(listing) !== JSON.stringify(safePaths)) throw new Error('ZIP listing differs from the validated repository-review selection.');
for (const path of listing) await validateReviewFiles(repositoryRoot, [path], validationOptions);

const archiveMetadata = await stat(archivePath);
console.log(JSON.stringify({ archivePath: `repo-reviews/${archiveName}`, fileCount: safePaths.length, sizeBytes: archiveMetadata.size, privacyCheck: 'passed' }));
