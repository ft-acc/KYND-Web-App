// Run after `npm run build` with:
// node --test scripts/test-booking-helpers.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { sgtDateTime, parseSgt } = require('../dist/core/values');
const { normalizeRecurrence } = require('../dist/lib/recurrence');

test('sgtDateTime and parseSgt preserve Singapore wall-clock time across round-trips including midnight', () => {
  // 2026-06-01T16:00:00Z is exactly 2026-06-02 00:00:00 SGT (midnight).
  const midnightSgt = sgtDateTime('2026-06-01T16:00:00.000Z');
  assert.equal(midnightSgt, '2026-06-02 00:00:00');

  const middaySgt = sgtDateTime('2026-06-02T04:30:15.000Z');
  assert.equal(middaySgt, '2026-06-02 12:30:15');

  const parsed = parseSgt('2026-06-02 00:00:00');
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.toISOString(), '2026-06-01T16:00:00.000Z');
  assert.equal(sgtDateTime(parsed), '2026-06-02 00:00:00');

  assert.equal(sgtDateTime(null), null);
  assert.equal(sgtDateTime('not-a-date'), null);
  assert.equal(parseSgt(undefined), null);
  assert.equal(parseSgt('not-a-date'), null);
});

test('normalizeRecurrence generates correct schedules for weekly, biweekly, fourweekly, and custom plans', () => {
  // Start: Monday 2026-06-01 10:00 SGT
  const start = new Date('2026-06-01T02:00:00.000Z');

  const fourweekly = normalizeRecurrence({ type: 'preset', value: 'fourweekly' }, 'fourweekly', start);
  assert.equal(fourweekly.intervalDays, 28);
  assert.equal(fourweekly.occurrences.length, 4);
  // Every visit is 28 days apart, preserving Monday (day 1).
  assert.equal(sgtDateTime(fourweekly.occurrences[0]), '2026-06-01 10:00:00');
  assert.equal(sgtDateTime(fourweekly.occurrences[1]), '2026-06-29 10:00:00');
  assert.equal(sgtDateTime(fourweekly.occurrences[2]), '2026-07-27 10:00:00');
  assert.equal(sgtDateTime(fourweekly.occurrences[3]), '2026-08-24 10:00:00');

  // Biweekly on Mon (1) and Wed (3): week 0 has Mon Jun 1 & Wed Jun 3, skips week 1, week 2 has Mon Jun 15 & Wed Jun 17.
  const biweekly = normalizeRecurrence({ type: 'preset', value: 'biweekly', days: [1, 3] }, 'biweekly', start);
  assert.equal(biweekly.weekStride, 2);
  assert.equal(biweekly.anchor, '2026-06-01');
  assert.deepEqual(
    biweekly.occurrences.map((iso) => sgtDateTime(iso)),
    [
      '2026-06-01 10:00:00',
      '2026-06-03 10:00:00',
      '2026-06-15 10:00:00',
      '2026-06-17 10:00:00',
    ]
  );

  // Weekly on Mon (1) and Thu (4).
  const weekly = normalizeRecurrence({ type: 'preset', value: 'weekly', days: [1, 4] }, 'weekly', start);
  assert.deepEqual(
    weekly.occurrences.map((iso) => sgtDateTime(iso)),
    [
      '2026-06-01 10:00:00',
      '2026-06-04 10:00:00',
      '2026-06-08 10:00:00',
      '2026-06-11 10:00:00',
    ]
  );

  // Custom: 3 times/week
  const custom = normalizeRecurrence({ type: 'custom', times: 3, unit: 'week' }, null, start);
  assert.equal(custom.cadence, '3 times/week');
  assert.equal(custom.occurrences.length, 4);
});
