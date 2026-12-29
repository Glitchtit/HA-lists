// Run: node --test src/components/notes/frontmatter.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { frontmatterIsEditable, parseFrontmatter, setFrontmatter } from './frontmatter.js';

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
