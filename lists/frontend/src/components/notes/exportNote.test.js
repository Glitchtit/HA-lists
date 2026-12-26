// Run: node --test src/components/notes/exportNote.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { noteMarkdown } from './exportNote.js';

test('keeps frontmatter first and puts the H1 right after it', () => {
  assert.equal(
    noteMarkdown({
      title: 'Project — Garage',
      body: '---\nstatus: planning\ntags: [project]\n---\n\n## Goal\n',
    }),
    '---\nstatus: planning\ntags: [project]\n---\n# Project — Garage\n\n## Goal\n',
  );
});

test('leaves a frontmatter body that already has the title alone', () => {
  assert.equal(
    noteMarkdown({ title: 'T', body: '---\na: 1\n---\n# T\n\ntext' }),
    '---\na: 1\n---\n# T\n\ntext',
  );
});

test('separates frontmatter from the H1 when the closing --- has no newline', () => {
  assert.equal(
    noteMarkdown({ title: 'T', body: '---\na: 1\n---' }),
    '---\na: 1\n---\n# T\n\n',
  );
});

test('prepends the H1 to a plain body', () => {
  assert.equal(noteMarkdown({ title: 'T', body: 'hello' }), '# T\n\nhello');
});

test('leaves a body that already starts with the H1 alone', () => {
  assert.equal(noteMarkdown({ title: 'T', body: '# T\n\ntext' }), '# T\n\ntext');
});

test('falls back to "Untitled note"', () => {
  assert.equal(noteMarkdown({}), '# Untitled note\n\n');
});