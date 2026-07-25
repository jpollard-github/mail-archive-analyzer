import assert from 'node:assert/strict';
import { lstat, readFile, readdir } from 'node:fs/promises';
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
    'TODO.md',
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
  assert.deepEqual(rootMarkdown, ['current-state.md', 'index.md', 'questions.md']);
  for (const directory of ['concepts', 'history', 'reference', 'workflows']) {
    const metadata = await lstat(join('docs', directory));
    assert.equal(metadata.isDirectory(), true);
  }
});

void test('questions charter preserves every original human question verbatim', async () => {
  const questions = await readFile('docs/questions.md', 'utf8');
  for (const question of [
    'Who did I correspond with most?',
    'Why did I stop corresponding with friends around 2016?',
    'What changed in my Gmail correspondence from 2016 through 2019?',
    'Which friends or correspondents faded, disappeared, or returned?',
    'What trends are visible across mood, finances, relationships, work, moves, health or treatment, pets, and creative projects?',
    'What is surprising or distinctive inside this archive?',
    'What archive findings may later be useful to GhostLynks?',
  ]) assert.match(questions, new RegExp(question.replace(/[?]/gu, '\\?'), 'u'));
  for (const field of [
    'Original question',
    'Scope and time window',
    'Identity unit',
    'Evidence to use',
    'Metrics or comparisons',
    'Interpretations to evaluate',
    'Limitations to preserve',
    'Requested output',
  ]) assert.match(questions, new RegExp(`^${field}$`, 'mu'));
});

void test('current work list has no stale candidate-review instruction', async () => {
  const todo = await readFile('TODO.md', 'utf8');
  assert.match(todo, /candidate queue contains zero rows/u);
  assert.doesNotMatch(todo, /review every .*candidate/iu);
  assert.ok(todo.split('\n').length < 30);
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
  assert.match(readme, /\]\(docs\/index\.md\)/u);
  assert.match(readme, /\]\(docs\/questions\.md\)/u);
  assert.match(readme, /\]\(docs\/reference\/commands\.md\)/u);
  assert.match(readme, /\]\(docs\/history\/index\.md\)/u);
});
