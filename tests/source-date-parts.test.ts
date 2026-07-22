import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseSourceDateParts } from '../src/lib/source-date-parts.js';

void test('parses recorded calendar parts without timezone conversion', () => {
  assert.deepEqual(parseSourceDateParts({ value: '2024-02-29T23:58:57', year: 2024, timezone: 'unknown' }), {
    year: 2024, month: 2, day: 29, hour: 23, minute: 58, second: 57, timezone: 'unknown',
  });
  assert.deepEqual(parseSourceDateParts({ value: '2020-01-02T03:04:05-05:00', year: 2020, timezone: 'explicit-offset' }), {
    year: 2020, month: 1, day: 2, hour: 3, minute: 4, second: 5, timezone: 'explicit-offset',
  });
  assert.deepEqual(parseSourceDateParts({ value: '2019-07-08', year: 2019, timezone: 'unknown' }), {
    year: 2019, month: 7, day: 8, timezone: 'unknown',
  });
});

void test('rejects invalid calendar and clock values', () => {
  const invalid = ['2020-13-01', '2020-04-31', '2021-02-29', '2020-01-01T24:00:00', '2020-01-01T23:60:00', '2020-01-01T23:59:60'];
  for (const value of invalid) {
    assert.equal(parseSourceDateParts({ value, timezone: 'unknown' }), undefined, value);
  }
});

void test('requires the preserved timezone marker to match the source suffix', () => {
  assert.equal(parseSourceDateParts({ value: '2020-01-01T01:02:03Z', timezone: 'unknown' }), undefined);
  assert.equal(parseSourceDateParts({ value: '2020-01-01T01:02:03', timezone: 'explicit-offset' }), undefined);
});

void test('date parser contains no JavaScript Date conversion', async () => {
  const source = await readFile(new URL('../src/lib/source-date-parts.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /new\s+Date|Date\.parse/);
});

