// Run: node --test src/components/notes/frontmatter.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { frontmatterIsEditable, isValidKey, parseFrontmatter, setFrontmatter } from './frontmatter.js';

const note = (yaml) => `---\n${yaml}\n---\n\nBody\n`;

test('simple shapes are editable', () => {
  assert.equal(frontmatterIsEditable(note('status: draft\ncount: 3\ndone: false')), true);
  assert.equal(frontmatterIsEditable(note('title: "Hello: world"')), true);
  assert.equal(frontmatterIsEditable(note('tags: [a, b]\nempty: []')), true);
  assert.equal(frontmatterIsEditable(note('tags:\n  - a\n  - b\nstatus: x')), true);
  assert.equal(frontmatterIsEditable(note('aliases:\n\nstatus: x')), true);
});

test('a note without frontmatter is editable', () => {
  assert.equal(frontmatterIsEditable('Just text\n'), true);
  assert.equal(frontmatterIsEditable(''), true);
});

test('a nested map is not editable', () => {
  assert.equal(frontmatterIsEditable(note('author:\n  name: Thomas\n  mail: t@x')), false);
  assert.equal(frontmatterIsEditable(note('author: {name: Thomas}')), false);
  assert.equal(frontmatterIsEditable(note('people:\n  - name: Thomas')), false);
});

test('a comment is not editable', () => {
  assert.equal(frontmatterIsEditable(note('# keep me\nstatus: draft')), false);
  assert.equal(frontmatterIsEditable(note('status: draft # keep me')), false);
});

test('other shapes the parser would rewrite are not editable', () => {
  assert.equal(frontmatterIsEditable(note('summary: |\n  line one\n  line two')), false);
  assert.equal(frontmatterIsEditable(note('a: x\na: y')), false);
  assert.equal(frontmatterIsEditable(note('tags: [a, [b, c]]')), false);
  assert.equal(frontmatterIsEditable(note('status: x\n  - stray')), false);
  assert.equal(frontmatterIsEditable(note('base: &b x')), false);
});

test('quoted values round-trip without growing backslashes', () => {
  const p = { quote: 'He said "hi"', path: 'C:\\temp', zip: '00100', flag: 'true' };
  assert.deepEqual(parseFrontmatter(setFrontmatter('', p)).props, p);
  const once = parseFrontmatter(setFrontmatter('', p)).props;
  assert.deepEqual(parseFrontmatter(setFrontmatter('', once)).props, p);
});

test('a single-quoted value keeps its doubled quotes', () => {
  assert.deepEqual(parseFrontmatter("---\nq: 'it''s'\n---\n").props, { q: "it's" });
});

test('a value saved with quotes or backslashes stays editable', () => {
  const p = { quote: 'He said "hi"', path: 'C:\\temp' };
  assert.equal(frontmatterIsEditable(setFrontmatter('', p)), true);
  assert.equal(frontmatterIsEditable(note("q: 'it''s'")), true);
  assert.equal(frontmatterIsEditable(note('q: "a"b"')), false);
  assert.equal(frontmatterIsEditable(note('q: "line\\nbreak"')), false);
});

test('editable frontmatter keeps its values through one edit', () => {
  const body = note('status: draft\ntags:\n  - a\n  - b\ntitle: "x: y"');
  assert.equal(frontmatterIsEditable(body), true);
  const { props } = parseFrontmatter(body);
  const after = parseFrontmatter(setFrontmatter(body, { ...props, status: 'done' })).props;
  assert.deepEqual(after, { status: 'done', tags: ['a', 'b'], title: 'x: y' });
});

test('whatever the panel writes reads back the same and stays editable', () => {
  const strings = [
    'Call: mom', 'mom:', '@thomas', '- a', '-', '? a', '!x', '00100', '-007', '5', '1.50', '12345678901234567890',
    'true', '~', '', ' a ', '# a', 'a # b', "it's", '"', "'", 'C:\\temp\\', 'a, b', '[x]', 'a]', '{x', '*x', '&x', '|', '>',
    'määrä', 'https://x.fi/a?b=1#c', '2026-12-30', '👍',
  ];
  const props = { ...Object.fromEntries(strings.map((s, i) => [`k${i}`, s])), list: strings, n: 5, d: -1.5, yes: true, no: null, none: [] };
  const body = setFrontmatter('Body', props);
  assert.deepEqual(parseFrontmatter(body).props, props);
  assert.equal(frontmatterIsEditable(body), true);
  for (const s of strings) {
    const one = setFrontmatter('Body', { a: s, b: [s] });
    assert.deepEqual(parseFrontmatter(one).props, { a: s, b: [s] });
    assert.equal(frontmatterIsEditable(one), true, s);
  }
});

test('keys in any language and with spaces are fine', () => {
  const props = { määrä: 5, 'due date': 'x', 'a_b.c-d 2': 'y', 品名: 'z', हिन्दी: 'w' };
  const body = setFrontmatter('', props);
  assert.deepEqual(parseFrontmatter(body).props, props);
  assert.equal(frontmatterIsEditable(body), true);
  for (const k of Object.keys(props)) assert.equal(isValidKey(k), true, k);
  for (const k of ['a:b', '- a', '---', '#a', 'a,b', '"a"', ' a', 'a ', '']) assert.equal(isValidKey(k), false, k);
});

test('numbers that would change when written back stay text', () => {
  const { props } = parseFrontmatter(note('zip: 00100\nversion: 1.10\nid: 12345678901234567890\nn: 10\nd: 0.5'));
  assert.deepEqual(props, { zip: '00100', version: '1.10', id: '12345678901234567890', n: 10, d: 0.5 });
});

test('a list item in quotes may contain a comma', () => {
  assert.deepEqual(parseFrontmatter(note(`t: ["a, b", 'c, d', e]`)).props, { t: ['a, b', 'c, d', 'e'] });
  assert.equal(frontmatterIsEditable(note('t: [a, ]')), false);
  assert.equal(frontmatterIsEditable(note('t: [a, "b" c]')), false);
});

// setFrontmatter already drops the blank line after the block; not what these test.
const fm = (yaml) => `---\n${yaml}\n---\nBody\n`;

test('editing one property keeps the other lines exactly as written', () => {
  const kept = ['zip: 00100', 'version: 1.10', 'id: 12345678901234567890', 'status:', 'tags:\n  - a\n  - b', "q: 'it''s'"];
  const body = fm(`title: x\n${kept.join('\n')}`);
  assert.equal(frontmatterIsEditable(body), true);
  const { props } = parseFrontmatter(body);
  const after = setFrontmatter(body, { ...props, title: 'y', added: 'new' });
  assert.equal(after, fm(`title: y\n${kept.join('\n')}\nadded: new`));
});

test('a property whose value changes is written anew', () => {
  const body = fm('zip: 00100\ntags:\n  - a\nstatus:');
  const after = setFrontmatter(body, { zip: '00200', tags: ['a', 'b'] });
  assert.equal(after, fm('zip: "00200"\ntags: [a, b]'));
});
