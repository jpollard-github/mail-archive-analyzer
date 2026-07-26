import { lstat, readFile } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

const forbiddenDirectoryNames = new Set([
  '__pycache__', 'coverage', 'dist', 'extracted-data', 'node_modules', 'normalized-data',
  'private-data', 'repo-reviews', 'reports', 'working',
]);
const forbiddenExtensions = new Set(['.ics', '.jsonl', '.mbox', '.ndjson', '.olm', '.ost', '.pst', '.pyc', '.tmp', '.vcard', '.vcf', '.zip']);
const messageXmlPattern = /^message_\d{5}\.xml$/i;
const safePrivateExamples = new Set([
  'private-data/correspondent-aliases.example.json',
  'private-data/mail-identities.example.json',
  'private-data/person-email-map.example.json',
]);
const localUntrackedReviewNotePattern = /^docs\/mail-archive-phase-[a-z0-9-]+\.md$/u;
const ordinaryEmailPattern = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,63}(?![\p{L}\p{N}.-])/giu;
const reservedEmailDomains = new Set([
  'example.com',
  'example.net',
  'example.org',
  'localhost',
]);
const reservedEmailSuffixes = ['.invalid', '.test', '.example', '.localhost'];

export function isLocalUntrackedReviewNote(path: string): boolean {
  return localUntrackedReviewNotePattern.test(path);
}

export function assertSafeReviewPath(path: string): void {
  if (path.length === 0 || isAbsolute(path) || path.includes('\\')) throw new Error(`Unsafe repository-review path: ${path}`);
  const components = path.split('/');
  if (components.some((component) => component === '' || component === '..')) throw new Error(`Unsafe repository-review path: ${path}`);
  if (safePrivateExamples.has(path)) return;
  const forbiddenDirectory = components.find((component) => forbiddenDirectoryNames.has(component.toLowerCase()));
  if (forbiddenDirectory !== undefined) throw new Error(`Forbidden repository-review directory: ${path}`);
  if (forbiddenExtensions.has(extname(path).toLowerCase())) throw new Error(`Forbidden repository-review file extension: ${path}`);
  if (components.includes('com.microsoft.__Messages') || messageXmlPattern.test(components.at(-1) ?? '')) {
    throw new Error(`Forbidden message XML path: ${path}`);
  }
}

function isReservedEmailDomain(domain: string): boolean {
  const normalized = domain.toLowerCase();
  return reservedEmailDomains.has(normalized)
    || reservedEmailSuffixes.some((suffix) => normalized.endsWith(suffix));
}

export function countRealisticEmailTokens(content: string): number {
  let count = 0;
  for (const match of content.matchAll(ordinaryEmailPattern)) {
    const token = match[0];
    const separator = token.lastIndexOf('@');
    if (!isReservedEmailDomain(token.slice(separator + 1))) count += 1;
  }
  return count;
}

export function assertSafeReviewText(path: string, content: string): void {
  const count = countRealisticEmailTokens(content);
  if (count > 0) {
    throw new Error(
      `Repository-review text contains ${String(count)} realistic email token(s): ${path}`,
    );
  }
}

async function validateReviewFileContent(
  absolutePath: string,
  path: string,
): Promise<void> {
  const content = await readFile(absolutePath);
  if (content.includes(0)) return;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return;
  }
  assertSafeReviewText(path, text);
}

export async function validateReviewFiles(repositoryRoot: string, paths: readonly string[]): Promise<string[]> {
  const root = resolve(repositoryRoot);
  const uniquePaths = [...new Set(paths)].sort((left, right) => left.localeCompare(right));
  for (const path of uniquePaths) {
    assertSafeReviewPath(path);
    const absolutePath = resolve(root, path);
    const relativePath = relative(root, absolutePath);
    if (relativePath.startsWith(`..${sep}`) || relativePath === '..' || isAbsolute(relativePath)) throw new Error(`Path escapes repository root: ${path}`);
    const metadata = await lstat(absolutePath);
    if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error(`Repository-review input must be a regular file: ${path}`);
    await validateReviewFileContent(absolutePath, path);
  }
  return uniquePaths;
}
