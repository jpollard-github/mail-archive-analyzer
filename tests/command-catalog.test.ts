import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  LEGACY_SCRIPT_MIGRATIONS,
  MAIL_ARCHIVE_COMMANDS,
  renderCommandDetail,
  renderCommandReference,
  renderMailArchiveHelp,
} from '../src/cli/command-catalog.js';

const EXPECTED_PACKAGE_SCRIPTS = [
  'lint',
  'mail',
  'test',
  'test:commands',
  'test:docs',
  'test:identity',
  'test:mailbox-analysis-contract',
  'test:python',
  'typecheck',
  'verify',
  'verify:fast',
  'zip:repo-review',
];
const LEGACY_SCRIPT_KEY_SHA256 =
  '288244ba2d51fb22eae949804101a6bcaaf890bd1ac49377a4bcd56136be7e48';

void test('package exposes the small canonical command surface', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };
  assert.deepEqual(Object.keys(packageJson.scripts).sort(), EXPECTED_PACKAGE_SCRIPTS);
  assert.equal(Object.keys(packageJson.scripts).length, 12);
  assert.equal(packageJson.scripts.mail, 'node --import tsx src/cli/mail-archive.ts');
  assert.equal(
    Object.keys(packageJson.scripts).some((name) => /^phase5[bc]:/u.test(name)),
    false,
  );
});

void test('catalog is unique, complete, and points to existing entry points', async () => {
  assert.equal(MAIL_ARCHIVE_COMMANDS.length, 81);
  assert.equal(
    new Set(MAIL_ARCHIVE_COMMANDS.map((entry) => entry.command)).size,
    MAIL_ARCHIVE_COMMANDS.length,
  );
  const legacyNames = MAIL_ARCHIVE_COMMANDS.flatMap((entry) => entry.legacyScripts);
  assert.equal(new Set(legacyNames).size, legacyNames.length);
  for (const entry of MAIL_ARCHIVE_COMMANDS) {
    assert.match(
      entry.command,
      /^[a-z][a-z0-9-]+ [a-z][a-z0-9-]+(?: [a-z][a-z0-9-]+)?$/u,
    );
    assert.ok(entry.purpose.length > 10);
    assert.ok(entry.requiredInputs.length > 0);
    assert.ok(entry.principalOutputs.length > 0);
    assert.ok(entry.steps.length > 0);
    for (const step of entry.steps) await access(step.target);
  }
});

void test('human context interview is private, rerunnable, and archive-free', () => {
  const command = MAIL_ARCHIVE_COMMANDS.find((entry) =>
    entry.command === 'context interview');
  assert.ok(command);
  assert.equal(command.readsSourceArchives, false);
  assert.equal(command.writesPrivateOutputs, true);
  assert.equal(command.rerunnable, 'yes');
  assert.deepEqual(command.steps, [{
    runtime: 'python3',
    target: 'scripts/human_context_interview.py',
    fixedArguments: [],
    acceptsUserArguments: true,
  }]);
  assert.deepEqual(command.principalOutputs, [
    'working/context/human-context.json',
    'working/context/human-context-summary.md',
  ]);
});

void test('iMessage inventory is private, rerunnable, and read-only source access', () => {
  const command = MAIL_ARCHIVE_COMMANDS.find((entry) =>
    entry.command === 'imessage inventory');
  assert.ok(command);
  assert.equal(command.readsSourceArchives, true);
  assert.equal(command.writesPrivateOutputs, true);
  assert.equal(command.rerunnable, 'yes');
  assert.deepEqual(command.steps, [{
    runtime: 'python3',
    target: 'scripts/imessage_inventory.py',
    fixedArguments: [],
    acceptsUserArguments: true,
  }]);
  assert.deepEqual(command.principalOutputs, [
    'working/context/imessage-inventory.json',
    'working/context/imessage-inventory-summary.md',
  ]);
});

void test('macOS Contacts extraction is VCF-first with optional framework enrichment', () => {
  const command = MAIL_ARCHIVE_COMMANDS.find((entry) =>
    entry.command === 'contacts macos extract');
  assert.ok(command);
  assert.equal(command.readsSourceArchives, true);
  assert.equal(command.writesPrivateOutputs, true);
  assert.equal(command.rerunnable, 'yes');
  assert.deepEqual(command.steps, [{
    runtime: 'python3',
    target: 'scripts/macos_contacts_extract.py',
    fixedArguments: ['extract'],
    acceptsUserArguments: true,
  }]);
  assert.match(command.purpose, /staged all-contacts VCF/u);
  assert.equal(
    command.requiredInputs.some((value) =>
      /Authorized local macOS Contacts store/u.test(value)),
    false,
  );
  assert.equal(
    command.requiredInputs.some((value) =>
      /--framework-enrichment/u.test(value)),
    true,
  );
});

void test('closed personal-analysis commands are absent while generic commands remain', () => {
  assert.deepEqual(
    MAIL_ARCHIVE_COMMANDS
      .filter((entry) => entry.command.startsWith('questions '))
      .map((entry) => entry.command),
    ['questions corresponded-most'],
  );
  assert.deepEqual(
    MAIL_ARCHIVE_COMMANDS
      .filter((entry) => entry.command.startsWith('contacts '))
      .map((entry) => entry.command),
    ['contacts macos extract', 'contacts macos status'],
  );
  for (const command of [
    'archive inventory',
    'gmail takeout-inventory',
    'imessage inventory',
    'imessage match-contacts',
  ]) assert.ok(MAIL_ARCHIVE_COMMANDS.some((entry) => entry.command === command));
});

void test('iMessage handle review is private, rerunnable, and human-confirmed', () => {
  const command = MAIL_ARCHIVE_COMMANDS.find((entry) =>
    entry.command === 'imessage review-handles');
  assert.ok(command);
  assert.equal(command.readsSourceArchives, true);
  assert.equal(command.writesPrivateOutputs, true);
  assert.equal(command.rerunnable, 'yes');
  assert.deepEqual(command.steps, [{
    runtime: 'python3',
    target: 'scripts/imessage_handle_review.py',
    fixedArguments: [],
    acceptsUserArguments: true,
  }]);
  assert.deepEqual(command.principalOutputs, [
    'private-data/imessage/handle-person-map.json',
    'working/context/imessage-handle-review-summary.md',
  ]);
});

void test('all 99 former npm scripts have an exact migration', () => {
  const names = Object.keys(LEGACY_SCRIPT_MIGRATIONS).sort();
  assert.equal(names.length, 99);
  assert.equal(
    createHash('sha256').update(names.join('\n')).digest('hex'),
    LEGACY_SCRIPT_KEY_SHA256,
  );
  for (const migration of Object.values(LEGACY_SCRIPT_MIGRATIONS)) {
    assert.match(migration, /^npm (?:run |test)/u);
  }
});

void test('help and detail expose the required operational metadata', () => {
  const help = renderMailArchiveHelp();
  assert.match(help, /Usage: npm run mail -- <group> <command> \[arguments\]/u);
  assert.match(help, /inputs:/u);
  assert.match(help, /outputs:/u);
  assert.match(help, /source:/u);
  assert.match(help, /private:/u);
  assert.match(help, /rerun:/u);
  assert.match(help, /internal/u);
  assert.match(help, /historical/u);
  const first = MAIL_ARCHIVE_COMMANDS[0];
  assert.ok(first);
  const detail = renderCommandDetail(first);
  for (const label of [
    'Command:',
    'Purpose:',
    'Required inputs:',
    'Principal outputs:',
    'Reads source archives:',
    'Writes private outputs:',
    'Normally rerunnable:',
    'Classification:',
  ]) assert.match(detail, new RegExp(label, 'u'));
});

void test('tracked command reference is generated exactly from the catalog', async () => {
  assert.equal(
    await readFile('docs/reference/commands.md', 'utf8'),
    renderCommandReference(),
  );
});
