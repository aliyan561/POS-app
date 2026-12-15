import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyticsDate, matchesAnalyticsDate, fetchAnalyticsOrders } from './analytics.js';

const now = '2026-12-15T06:30:00Z';
test('Today uses Karachi midnight, independent of the browser timezone', () => {
  assert.equal(matchesAnalyticsDate('2026-12-14T19:00:00Z', 'daily', '', now), true);
  assert.equal(matchesAnalyticsDate('2026-12-14T18:59:59Z', 'daily', '', now), false);
  assert.equal(matchesAnalyticsDate('2026-12-15T18:59:59Z', 'daily', '', now), true);
  assert.equal(matchesAnalyticsDate('2026-12-15T19:00:00Z', 'daily', '', now), false);
  assert.equal(analyticsDate('2026-12-14T19:00:00Z').getHours(), 0);
});
test('This Week spans Monday through Sunday in Karachi, including across years', () => {
  assert.equal(matchesAnalyticsDate('2026-12-13T19:00:00Z', 'weekly', '', now), true);
  assert.equal(matchesAnalyticsDate('2026-12-13T18:59:59Z', 'weekly', '', now), false);
  assert.equal(matchesAnalyticsDate('2026-12-20T18:59:59Z', 'weekly', '', now), true);
  assert.equal(matchesAnalyticsDate('2026-12-20T19:00:00Z', 'weekly', '', now), false);
  assert.equal(matchesAnalyticsDate('2025-12-29T00:00:00Z', 'weekly', '', '2026-01-01T00:00:00Z'), true);
});
test('month and All Time filters preserve their intended ranges', () => {
  assert.equal(matchesAnalyticsDate('2026-11-30T19:00:00Z', 'month', '2026-12', now), true);
  assert.equal(matchesAnalyticsDate('2026-11-30T18:59:59Z', 'weekly-all', '2026-12', now), false);
  assert.equal(matchesAnalyticsDate('2020-01-01T00:00:00Z', 'all', '', now), true);
});
function clientFor(rows, calls, failAt = -1) {
  return { from(table) {
    assert.equal(table, 'orders');
    return { select() { return this; }, order() { return this; }, async range(start, end) {
      calls.push([start, end]);
      if (start === failAt) return { error: new Error('Network failure') };
      return { data: rows.slice(start, end + 1), error: null };
    } };
  } };
}
test('loads recent orders beyond the first 1,000 rows', async () => {
  const rows = Array.from({ length: 1201 }, (_, id) => ({ id }));
  const calls = [];
  assert.deepEqual(await fetchAnalyticsOrders(clientFor(rows, calls)), rows);
  assert.deepEqual(calls, [[0, 499], [500, 999], [1000, 1499]]);
});
test('handles empty data and a full final page', async () => {
  assert.deepEqual(await fetchAnalyticsOrders(clientFor([], [])), []);
  const rows = Array.from({ length: 500 }, (_, id) => ({ id }));
  const calls = [];
  assert.deepEqual(await fetchAnalyticsOrders(clientFor(rows, calls)), rows);
  assert.equal(calls.length, 2);
});
test('rejects failed pages rather than displaying incomplete totals', async () => {
  const rows = Array.from({ length: 700 }, (_, id) => ({ id }));
  await assert.rejects(fetchAnalyticsOrders(clientFor(rows, [], 500)), /Network failure/);
});
