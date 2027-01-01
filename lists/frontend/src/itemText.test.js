import test from 'node:test';
import assert from 'node:assert/strict';
import { dueInfo, estimateText } from './itemText.js';

test('estimates read as minutes, and as hours from an hour up', () => {
  const text = (estimate_min, estimate_max) => estimateText({ estimate_min, estimate_max });
  assert.equal(text(60, 90), '60–90 min');
  assert.equal(text(90, 150), '1.5–2.5 h');
  assert.equal(text(20, 120), '20–120 min');
  assert.equal(text(15, 15), '15 min');
  assert.equal(text(0, null), '0 min');
  assert.equal(text(null, null), '');
});

test('due dates are named by day, not by hours left', () => {
  const now = new Date(2027, 0, 1, 23, 30);
  const due = (s) => dueInfo(s, now);
  assert.equal(due(null), null);
  assert.deepEqual(due('2027-01-01T08:00'), { label: 'Today', days: 0 });
  assert.deepEqual(due('2027-01-02'), { label: 'Tomorrow', days: 1 });
  assert.deepEqual(due('2026-12-31T10:00'), { label: 'Yesterday', days: -1 });
  assert.equal(due('2027-01-07T10:00').label, 'Thursday');
  assert.equal(due('2027-01-08T10:00').label, '8 Jan');
  assert.equal(due('2026-12-20T10:00').label, '20 Dec 2026');
});
