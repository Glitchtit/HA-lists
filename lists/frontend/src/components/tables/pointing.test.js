import test from 'node:test';
import assert from 'node:assert/strict';
import { canPoint, closeBrackets, cycleAbsolute, point, rangeName, separator } from './pointing.js';

test('a reference fits after an operator, not in text or next to another one', () => {
  for (const v of ['=', '=SUM(', '=A1+', '=SUM(A1; ', '=A1:', "='Guest List'!A1*"]) assert.equal(canPoint(v, v.length), true, v);
  for (const v of ['', 'x(', '=A1', '=SUM(A1)', '="a+', "='Guest-"]) assert.equal(canPoint(v, v.length), false, v);
  assert.equal(canPoint('=SUM()', 5), true);
  assert.equal(canPoint('=A1', 1), false);
  assert.equal(canPoint('=A1', 1, 3), true);
  assert.equal(canPoint('=SUM(A1, A2)', 8), false);
  assert.equal(canPoint('=IF(A1>=5;1;0)', 7), false);
});

test('pointing adds a range and can replace it', () => {
  assert.equal(rangeName({ r: 37, c: 9 }, { r: 1, c: 9 }), 'J2:J38');
  const one = point('=SUM()', 5, 5, { r: 1, c: 9 }, { r: 1, c: 9 });
  assert.deepEqual([one.value, one.caret], ['=SUM(J2)', 7]);
  const more = point(one.value, one.pick.start, one.pick.end, one.pick.a, { r: 37, c: 9 });
  assert.deepEqual([more.value, more.caret], ['=SUM(J2:J38)', 11]);
  assert.equal(point('=SUM(A1:', 8, 8, { r: 0, c: 1 }, { r: 4, c: 1 }).value, '=SUM(A1:B5');
});

test('one more range is separated the way the formula does it', () => {
  assert.equal(separator('=SUM(J2', 7), ',');
  assert.equal(separator('=SUM(J2;J3', 10), ';');
  assert.equal(separator('=J2', 3), '');
});

test('F4 goes through the four ways to fix a reference', () => {
  const seen = [];
  let f = { value: '=SUM(J2:K9)+1', caret: 7 };
  for (let i = 0; i < 4; i += 1) { f = cycleAbsolute(f.value, f.caret); seen.push(f.value); }
  assert.deepEqual(seen, ['=SUM($J$2:$K$9)+1', '=SUM(J$2:K$9)+1', '=SUM($J2:$K9)+1', '=SUM(J2:K9)+1']);
  assert.equal(cycleAbsolute("='Guest A1'!b2", 13).value, "='Guest A1'!$b$2");
  assert.equal(cycleAbsolute('=1+2', 4), null);
});

test('missing brackets are added, unfinished formulas are left alone', () => {
  assert.equal(closeBrackets('=SUM(J2:J38'), '=SUM(J2:J38)');
  assert.equal(closeBrackets('=IF(A1>1;SUM(B1:B2'), '=IF(A1>1;SUM(B1:B2))');
  assert.equal(closeBrackets('=CONCAT("a(";B1'), '=CONCAT("a(";B1)');
  for (const v of ['=SUM(', '=SUM(A1,', '="a(', '=SUM(A1)', 'note (x']) assert.equal(closeBrackets(v), v);
});
