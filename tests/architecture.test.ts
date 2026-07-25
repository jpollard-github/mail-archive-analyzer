import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

async function filesBelow(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  }));
  return nested.flat();
}

void test('enduring production and primary test filenames use semantic language', async () => {
  const paths = [
    ...(await filesBelow('src')),
    ...(await filesBelow('tests')),
  ].filter((path) => /\.(?:ts|tsx)$/u.test(path));
  const historicalFilename = /(?:phase5b|phase5c|mailbox-first)/iu;
  assert.deepEqual(paths.filter((path) => historicalFilename.test(path)), []);
});

void test('production imports do not depend on phase-named source modules', async () => {
  const paths = (await filesBelow('src')).filter((path) => /\.ts$/u.test(path));
  const offenders: string[] = [];
  for (const path of paths) {
    const source = await readFile(path, 'utf8');
    if (/from\s+['"][^'"]*(?:phase5b|phase5c|mailbox-first)[^'"]*['"]/iu.test(source)) {
      offenders.push(path);
    }
  }
  assert.deepEqual(offenders, []);
});

void test('historical compound alignment field is isolated to compatibility boundaries', async () => {
  const paths = (await filesBelow('src')).filter((path) => /\.ts$/u.test(path));
  const occurrences: string[] = [];
  for (const path of paths) {
    if ((await readFile(path, 'utf8')).includes(
      'exactMailboxEqualityOnlyDefaultCrossSourceAlignment',
    )) occurrences.push(path);
  }
  assert.deepEqual(occurrences, [
    'src/analysis/contract/baseline.ts',
    'src/analysis/mailbox-readiness.ts',
  ]);
});

void test('compatibility npm aliases delegate to semantic commands', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };
  const compatibility = Object.entries(packageJson.scripts)
    .filter(([name]) => /^phase5[bc]:/u.test(name) || /^test:phase5[bc]$/u.test(name));
  assert.ok(compatibility.length > 0);
  for (const [, command] of compatibility) {
    assert.match(command, /^npm run (?:identity:|mailbox-analysis:|test:identity|test:mailbox-analysis-contract)/u);
    assert.doesNotMatch(command, /src\/.*(?:phase5b|phase5c|mailbox-first)/iu);
  }
});
