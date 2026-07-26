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

export type ReviewValidationOptions = {
  prohibitedIdentifiers?: readonly string[];
};

export function isLocalUntrackedReviewNote(path: string): boolean {
  return localUntrackedReviewNotePattern.test(path);
}

function identifierParts(value: string): string[] {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function prohibitedIdentifierClass(
  value: string,
  identifiers: readonly string[],
): number | undefined {
  const normalizedValue = value.normalize('NFKC');
  const lowerValue = normalizedValue.toLocaleLowerCase('en-US');
  const classes = identifiers
    .map((identifier, index) => ({
      index,
      parts: identifierParts(identifier),
    }))
    .filter((entry) => entry.parts.length > 0);

  for (const entry of classes) {
    const expression = entry.parts.map(escapeRegularExpression).join('[^\\p{L}\\p{N}]*');
    const bounded = new RegExp(
      `(?<![\\p{L}\\p{N}])${expression}(?![\\p{L}\\p{N}])`,
      'iu',
    );
    if (bounded.test(normalizedValue)) return entry.index;

    if (entry.parts.length === 1) {
      const token = entry.parts[0] as string;
      let offset = lowerValue.indexOf(token);
      while (offset >= 0) {
        const previous = normalizedValue.at(offset - 1);
        const next = normalizedValue.at(offset + token.length);
        const startsIdentifier = previous === undefined || !/[\p{L}\p{N}]/u.test(previous);
        const camelOrSeparatedSuffix = next !== undefined
          && (/[\p{Lu}\p{N}_-]/u.test(next));
        if (startsIdentifier && camelOrSeparatedSuffix) return entry.index;
        offset = lowerValue.indexOf(token, offset + 1);
      }
    }
  }

  for (const left of classes) {
    const leftCanonical = left.parts.join('');
    for (const right of classes) {
      if (left.index === right.index) continue;
      const expression = `${escapeRegularExpression(leftCanonical)}${escapeRegularExpression(right.parts.join(''))}`;
      if (new RegExp(
        `(?<![\\p{L}\\p{N}])${expression}(?![\\p{L}\\p{N}])`,
        'iu',
      ).test(normalizedValue)) return left.index;
    }
  }
  return undefined;
}

function assertNoProhibitedIdentifier(
  kind: 'path' | 'text',
  path: string,
  value: string,
  identifiers: readonly string[],
): void {
  const tokenClass = prohibitedIdentifierClass(value, identifiers);
  if (tokenClass === undefined) return;
  throw new Error(
    `Repository-review ${kind} contains prohibited identifier class ${String(tokenClass + 1)}: ${path}`,
  );
}

export function assertSafeReviewPath(
  path: string,
  options: ReviewValidationOptions = {},
): void {
  if (path.length === 0 || isAbsolute(path) || path.includes('\\')) throw new Error(`Unsafe repository-review path: ${path}`);
  const components = path.split('/');
  if (components.some((component) => component === '' || component === '..')) throw new Error(`Unsafe repository-review path: ${path}`);
  assertNoProhibitedIdentifier(
    'path',
    path,
    path,
    options.prohibitedIdentifiers ?? [],
  );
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

export function assertSafeReviewText(
  path: string,
  content: string,
  options: ReviewValidationOptions = {},
): void {
  assertNoProhibitedIdentifier(
    'text',
    path,
    content,
    options.prohibitedIdentifiers ?? [],
  );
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
  options: ReviewValidationOptions,
): Promise<void> {
  const content = await readFile(absolutePath);
  if (content.includes(0)) return;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    return;
  }
  assertSafeReviewText(path, text, options);
}

export async function validateReviewFiles(
  repositoryRoot: string,
  paths: readonly string[],
  options: ReviewValidationOptions = {},
): Promise<string[]> {
  const root = resolve(repositoryRoot);
  const uniquePaths = [...new Set(paths)].sort((left, right) => left.localeCompare(right));
  for (const path of uniquePaths) {
    assertSafeReviewPath(path, options);
    const absolutePath = resolve(root, path);
    const relativePath = relative(root, absolutePath);
    if (relativePath.startsWith(`..${sep}`) || relativePath === '..' || isAbsolute(relativePath)) throw new Error(`Path escapes repository root: ${path}`);
    const metadata = await lstat(absolutePath);
    if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error(`Repository-review input must be a regular file: ${path}`);
    await validateReviewFileContent(absolutePath, path, options);
  }
  return uniquePaths;
}
