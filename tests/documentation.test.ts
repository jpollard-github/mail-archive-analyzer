import assert from 'node:assert/strict';
import { access, lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import test from 'node:test';

async function filesBelow(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  }));
  return nested.flat();
}

function headingSlugs(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const slugs = new Set<string>();
  for (const match of markdown.matchAll(/^#{1,6}\s+(.+)$/gmu)) {
    const text = match[1] ?? '';
    const base = text
      .toLocaleLowerCase('en-US')
      .replace(/[`*_~]/gu, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/gu, '-');
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    slugs.add(occurrence === 0 ? base : `${base}-${String(occurrence)}`);
  }
  return slugs;
}

void test('all tracked-style Markdown links resolve, including heading anchors', async () => {
  const markdownPaths = [
    'README.md',
    'AGENTS.md',
    ...(await filesBelow('docs')).filter((path) => extname(path) === '.md'),
  ];
  const failures: string[] = [];
  for (const sourcePath of markdownPaths) {
    const markdown = await readFile(sourcePath, 'utf8');
    for (const match of markdown.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/gu)) {
      const raw = (match[1] ?? '').trim().replace(/^<|>$/gu, '');
      if (!raw || /^(?:https?:|mailto:)/iu.test(raw)) continue;
      const [pathPart = '', fragment] = raw.split('#', 2);
      const targetPath = pathPart
        ? resolve(dirname(sourcePath), decodeURIComponent(pathPart))
        : resolve(sourcePath);
      try {
        const metadata = await lstat(targetPath);
        if (!metadata.isFile() || metadata.isSymbolicLink()) {
          failures.push(`${sourcePath} -> ${raw}`);
          continue;
        }
        if (fragment) {
          const target = await readFile(targetPath, 'utf8');
          if (!headingSlugs(target).has(decodeURIComponent(fragment))) {
            failures.push(`${sourcePath} -> ${raw}`);
          }
        }
      } catch {
        failures.push(`${sourcePath} -> ${raw}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

void test('documentation root is a small current navigation surface', async () => {
  const rootMarkdown = (await readdir('docs'))
    .filter((name) => extname(name) === '.md')
    .sort();
  assert.deepEqual(rootMarkdown, ['current-state.md', 'index.md']);
  for (const directory of ['concepts', 'history', 'reference', 'workflows']) {
    const metadata = await lstat(join('docs', directory));
    assert.equal(metadata.isDirectory(), true);
  }
});

void test('paused project has no tracked work list', async () => {
  const retiredPath = ['TO', 'DO.md'].join('');
  await assert.rejects(access(retiredPath));
  const documentation = await Promise.all(
    (await filesBelow('docs'))
      .filter((path) => extname(path) === '.md')
      .map((path) => readFile(path, 'utf8')),
  );
  const trackedText = [
    await readFile('AGENTS.md', 'utf8'),
    await readFile('README.md', 'utf8'),
    ...documentation,
  ].join('\n');
  assert.equal(trackedText.includes(retiredPath), false);
});

void test('README is a concise landing page with current navigation', async () => {
  const readme = await readFile('README.md', 'utf8');
  assert.ok(readme.split('\n').length < 90);
  for (const heading of [
    'Current state',
    'Privacy boundary',
    'Setup',
    'Primary workflows',
    'Repository map',
  ]) assert.match(readme, new RegExp(`^## ${heading}$`, 'mu'));
  assert.match(readme, /Project status: paused\/closed/u);
  assert.match(readme, /No active roadmap is maintained/u);
  assert.match(readme, /\]\(docs\/index\.md\)/u);
  assert.match(readme, /\]\(docs\/reference\/commands\.md\)/u);
  assert.match(readme, /\]\(docs\/history\/index\.md\)/u);
});

void test('current macOS Contacts guidance is VCF-first and framework-optional', async () => {
  const workflow = await readFile(
    'docs/workflows/macos-contacts-extraction.md',
    'utf8',
  );
  const state = await readFile('docs/current-state.md', 'utf8');
  assert.match(workflow, /staged all-contacts VCF is the canonical semantic source/u);
  assert.match(workflow, /Contacts\.framework is optional enrichment/u);
  assert.match(workflow, /needs no live Contacts permission/u);
  assert.match(state, /Contacts\.framework is optional enrichment/u);
  assert.doesNotMatch(workflow, /Contacts\.framework is the canonical semantic source/u);
});

void test('current Contact guidance remains generic and exact-match-only', async () => {
  const contacts = await readFile('docs/reference/contacts-calendar.md', 'utf8');
  const state = await readFile('docs/current-state.md', 'utf8');
  assert.match(contacts, /Exact unique equality/u);
  assert.match(state, /Exact normalized phone or email equality/u);
  for (const value of [contacts, state]) assert.match(value, /relationship meaning/iu);
  assert.match(state, /paused\/closed/u);
});
