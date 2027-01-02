import test from 'node:test';
import assert from 'node:assert/strict';
import { LOADING, colName, evaluate, format, formatNumber, parseNumber, shiftRefs, spliceRefs, tableName } from './formula.js';

// The value of `formula`, placed below the given rows.
const calc = (formula, rows = [['']]) => {
  const width = rows[0].length;
  const v = evaluate([...rows, [formula, ...Array(width - 1).fill('')]]).at(-1)[0];
  return v?.code ?? v;
};

test('column names', () => {
  assert.deepEqual([0, 25, 26, 49].map(colName), ['A', 'Z', 'AA', 'AX']);
});

test('numbers as people type them', () => {
  const ok = { '3,5': 3.5, '3.5': 3.5, '-2': -2, '1 234,50': 1234.5, '25%': 0.25, '12 €': 12, '€5': 5, '00100': 100, ',5': 0.5 };
  for (const [text, n] of Object.entries(ok)) assert.equal(parseNumber(text), n, text);
  for (const text of ['', '-', '€', '%', '1-2', '12 34', '1.2.3', '2026-12-30', '5 kg']) {
    assert.equal(parseNumber(text), null, text);
  }
});

test('Finnish minus sign U+2212', () => {
  assert.equal(parseNumber('−1,5'), -1.5);
  assert.equal(parseNumber('−1\u00a0234,50\u00a0€'), -1234.5); // fi-FI groups with U+00a0
  assert.equal(parseNumber('−12,5 %'), -0.125);
  const fi = (o) => new Intl.NumberFormat('fi-FI', { useGrouping: true, ...o });
  assert.equal(parseNumber(fi({ style: 'currency', currency: 'EUR' }).format(-1234.5)), -1234.5);
  assert.equal(parseNumber(fi({ style: 'percent', minimumFractionDigits: 1 }).format(-0.125)), -0.125);
  assert.equal(parseNumber('−'), null);
  assert.equal(parseNumber('−1 234,50 €'), -1234.5); // ASCII space, not U+00a0
});

test('number formats', () => {
  const plain = (v, f) => formatNumber(v, f).replace(/[^\d.,%€-]/g, '').replace(',', '.');
  assert.equal(formatNumber(2.5), format(2.5));
  assert.equal(plain(0.256, { num: 'percent' }), '25.6%');
  assert.equal(plain(0.256, { num: 'percent', decimals: 0 }), '26%');
  assert.equal(plain(2, { decimals: 1 }), '2.0');
  assert.match(plain(12.5, { num: 'euro' }), /^€?12\.50€?$/);
  assert.equal(plain(12.345, { num: 'number' }), '12.35');
});

test('arithmetic follows Excel precedence', () => {
  assert.equal(calc('=1+2*3'), 7);
  assert.equal(calc('=(1+2)*3'), 9);
  assert.equal(calc('=-2^2'), 4);
  assert.equal(calc('=10-4-3'), 3);
  assert.equal(calc('=50%*8'), 4);
  assert.equal(calc('="a"&1&"b"'), 'a1b');
  assert.equal(format(calc('=0.1+0.2')), format(0.3));
});

test('decimal comma and semicolon separators', () => {
  assert.equal(calc('=A1*1,5', [['2']]), 3);
  assert.equal(calc('=SUM(1,2)'), 3);
  assert.equal(calc('=SUM(1,5;2)'), 3.5);
  assert.equal(calc('=ROUND(1,005;2)'), 1.01);
});

test('ranges skip text and blanks', () => {
  const rows = [['1', 'x'], ['', '3,5'], ['2', '']];
  assert.equal(calc('=SUM(A1:B3)', rows), 6.5);
  assert.equal(calc('=SUM(B3:A1)', rows), 6.5);
  assert.equal(calc('=COUNT(A1:B3)', rows), 3);
  assert.equal(calc('=COUNTA(A1:B3)', rows), 4);
  assert.equal(calc('=AVERAGE(A1:A3)', rows), 1.5);
  assert.equal(calc('=MIN(A1:B3)', rows), 1);
  assert.equal(calc('=SUM(A1:A500)', [['1'], ['']]), '#CYCLE!');
  assert.equal(calc('=A2+1', rows), 1);
});

test('conditions', () => {
  const rows = [['Food', '10'], ['Rent', '500'], ['food', '20']];
  assert.equal(calc('=SUMIF(A1:A3,"food",B1:B3)', rows), 30);
  assert.equal(calc('=COUNTIF(B1:B3,">=20")', rows), 2);
  assert.equal(calc('=COUNTIF(A1:A3,"<>food")', rows), 1);
  assert.equal(calc('=IF(B1>5,"big","small")', rows), 'big');
  assert.equal(calc('=IF(FALSE,1/0,7)'), 7);
  assert.equal(calc('=IFERROR(1/0,"-")'), '-');
  assert.equal(calc('=AND(B1=10,NOT(B2=1))', rows), true);
});

test('errors are shown, not swallowed', () => {
  assert.equal(calc('=1/0'), '#DIV/0!');
  assert.equal(calc('=NOPE(1)'), '#NAME?');
  assert.equal(calc('=constructor(1)'), '#NAME?');
  assert.equal(calc('=A1+1', [['text']]), '#VALUE!');
  assert.equal(calc('=1+'), '#ERROR!');
  assert.equal(calc('=1 2'), '#ERROR!');
  assert.equal(calc('=A1:A2', [['1'], ['2']]), '#VALUE!');
  assert.deepEqual(evaluate([['=B1', '=A1', '=A1+1']])[0].map((v) => v.code), Array(3).fill('#CYCLE!'));
});

test('a chain through every row works in both directions', () => {
  const down = Array.from({ length: 1000 }, (_, r) => [r ? `=A${r}+1` : '1']);
  assert.equal(evaluate(down)[999][0], 1000);
  const up = Array.from({ length: 1000 }, (_, r) => [r < 999 ? `=A${r + 2}+1` : '1']);
  assert.equal(evaluate(up)[0][0], 1000);
});

test('copied formulas move relative references', () => {
  assert.equal(shiftRefs('=A1+$B$2+C$3', 1, 1), '=B2+$B$2+D$3');
  assert.equal(shiftRefs('=SUM(A1:A3)&"A1"', 0, 1), '=SUM(B1:B3)&"A1"');
  assert.equal(shiftRefs('=A1', -1, 0), '=#REF!');
  assert.equal(shiftRefs('A1', 1, 0), 'A1');
  assert.equal(calc('=#REF!+1'), '#REF!');
});

test('inserting and deleting rows and columns keeps references right', () => {
  assert.equal(spliceRefs('=A1+A3', 'r', 1, 2), '=A1+A5');
  assert.equal(spliceRefs('=SUM(A1:A5)', 'r', 2, 1), '=SUM(A1:A6)');
  assert.equal(spliceRefs('=SUM(A1:A5)', 'r', 1, -2), '=SUM(A1:A3)');
  assert.equal(spliceRefs('=SUM(A2:A5)', 'r', 0, -2), '=SUM(A1:A3)');
  assert.equal(spliceRefs('=SUM(A1:A5)', 'r', 3, -4), '=SUM(A1:A3)');
  assert.equal(spliceRefs('=SUM(A2:A3)+A4', 'r', 1, -2), '=SUM(#REF!)+A2');
  assert.equal(spliceRefs('=$C$1', 'c', 0, 1), '=$D$1');
  assert.equal(spliceRefs('=B1', 'c', 1, -1), '=#REF!');
});

test('formulas read cells of other tables', () => {
  const tables = {
    budget: [['=\'Guest List\'!A3*40+100', '=Häät!A1']],
    'guest list': [['2'], ['3'], ['=A1+A2'], ['=Budget!C1'], ['']],
    häät: [["='GUEST LIST'!A3"]],
    "o'neil; \"x\"": [['7']],
    slow: LOADING,
  };
  const find = (name) => tables[name.toLowerCase()] ?? null;
  const at = (...formulas) => evaluate([formulas], find)[0].map((v) => v?.code ?? v);
  assert.deepEqual(at("='Guest List'!A3*40+100", "=SUM('Guest List'!$A$1:A3)", '=Budget!A1', '=budget!b1'), [300, 10, 300, 5]);
  assert.deepEqual(at("=SUM('O''Neil; \"x\"'!A1,2)", '=Budget!Z99'), [9, 0]);
  assert.deepEqual(at('=Gone!A1', "='No such'!A1:B2", '=IFERROR(Gone!A1,1)', '=Budget!A0'), ['#REF!', '#REF!', 1, '#REF!']);
  assert.deepEqual(at('=Slow!A1+1', '=IFERROR(Slow!A1,1)', '=IF(TRUE,1,Slow!A1)'), ['…', '…', 1]);
  assert.deepEqual(at('=Budget', '=Budget!', '=Budget!x', "='Guest List"), ['#NAME?', '#NAME?', '#NAME?', '#ERROR!']);
});

test('loops through other tables end in an error', () => {
  const tables = { a: [['=B!A1', '=A!C1', '1']], b: [['=C!A1']], c: [['=A!A1']] };
  const find = (name) => tables[name.toLowerCase()];
  assert.deepEqual(evaluate(tables.a, find)[0].map((v) => v?.code ?? v), ['#CYCLE!', 1, 1]);
  assert.equal(evaluate(tables.b, find)[0][0].code, '#CYCLE!');
});

test('references to other tables move when copied, not when rows here are inserted or deleted', () => {
  assert.equal(shiftRefs("='Guest List'!E4+Budget!$C4:D$9+A1", 1, 1), "='Guest List'!F5+Budget!$C5:E$9+B2");
  assert.equal(shiftRefs('=Budget!A1+1', -1, 0), '=#REF!+1');
  assert.equal(shiftRefs("='Room A1'!B2+Häät!A1", 1, 0), "='Room A1'!B3+Häät!A2");
  const f = "='Guest List'!E4+SUM(Budget!C4:C27)+Häät!A9+";
  assert.equal(spliceRefs(`${f}E4`, 'r', 0, 2), `${f}E6`);
  assert.equal(spliceRefs(`${f}E4`, 'r', 3, -1), `${f}#REF!`);
  assert.equal(spliceRefs(`${f}E4`, 'c', 0, -1), `${f}D4`);
});

test('a reference to the table by its own name moves too, others only when told', () => {
  const self = (table) => !table || tableName(table).toLowerCase() === 'me';
  assert.deepEqual(['5', '=Me!A1', '=A1'].map((raw) => spliceRefs(raw, 'r', 0, 1, self)), ['5', '=Me!A2', '=A2']);
  assert.equal(spliceRefs("='me'!A1+Other!A1+A1", 'r', 0, 1, self), "='me'!A2+Other!A1+A2");
  const income = (table) => table === 'Income';
  assert.equal(spliceRefs('=Income!A4+Other!a4+a4', 'r', 0, -1, income), '=Income!A3+Other!a4+a4');
  assert.equal(spliceRefs('=SUM(Income!A1:A4)*Income!B1', 'r', 0, -1, income), '=SUM(Income!A1:A3)*#REF!');
  assert.equal(tableName("'O''Neil'"), "O'Neil");
});
