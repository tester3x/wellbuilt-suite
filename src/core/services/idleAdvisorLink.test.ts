import assert from 'node:assert/strict';
import test from 'node:test';
import { parseIdleAdvisorReturn } from './idleAdvisorLink';

const now = Date.parse('2027-01-01T22:00:00Z');
test('accepts a fresh advisory result without private equipment data', () => {
  const q = new URLSearchParams({ rec: 'insufficient', reason: 'Verified guidance unavailable.', low: '10', hours: '5', next: '2027-01-02T03:00:00Z', at: '2027-01-01T22:00:00Z' });
  const parsed = parseIdleAdvisorReturn(`wellbuilt-suite://idle-advice?${q}`, now);
  assert.equal(parsed?.lowF, 10);
  assert.equal(parsed?.recommendation, 'insufficient');
});
test('stale, malformed, and unrelated routes are ignored', () => {
  const q = new URLSearchParams({ rec: 'shutdown', reason: 'test', hours: '5', next: '2027-01-02T03:00:00Z', at: '2027-01-01T20:00:00Z' });
  assert.equal(parseIdleAdvisorReturn(`wellbuilt-suite://idle-advice?${q}`, now), null);
  assert.equal(parseIdleAdvisorReturn('wellbuilt-suite://login?token=secret', now), null);
});
