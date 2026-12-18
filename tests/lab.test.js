import test from 'node:test';
import assert from 'node:assert/strict';
import { reportingDate } from '../src/utils/lab.js';

const timestamp = '2026-12-18T15:00:00Z';

test('normal services never show a reporting time or Pending', () => {
  for (const is_lab of [false, undefined]) {
    assert.equal(reportingDate({ is_lab, unit_discount_pkr: 0 }), '');
    assert.equal(reportingDate({ is_lab, unit_discount_pkr: 100, reporting_at: timestamp }), '');
  }
});

test('a mixed receipt only shows reporting for its lab rows', () => {
  const rows = [
    { is_lab: false, unit_discount_pkr: 0 },
    { is_lab: true, reporting_at: timestamp },
    { is_lab: true, reporting_at: null },
  ];
  assert.deepEqual(rows.map(reportingDate), ['', '18 Dec 2026, 8:00 pm', 'Pending']);
});
