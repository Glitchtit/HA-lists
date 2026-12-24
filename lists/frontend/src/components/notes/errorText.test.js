// Run: node --test src/components/notes/errorText.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { errorText } from './errorText.js';

test('passes a string detail through', () => {
  assert.equal(errorText({ response: { data: { detail: 'Note not found' } }, message: 'Request failed with status code 404' }), 'Note not found');
});

test('reads the message of a FastAPI 422 detail list', () => {
  const detail = [{ loc: ['body', 'prompt'], msg: 'String should have at most 100000 characters', type: 'string_too_long' }];
  assert.equal(errorText({ response: { data: { detail } }, message: 'Request failed with status code 422' }), 'String should have at most 100000 characters');
});

test('joins several problems', () => {
  const detail = [{ msg: 'String should have at most 100000 characters' }, { msg: 'Value required' }];
  assert.equal(errorText({ response: { data: { detail } }, message: 'Request failed with status code 422' }), 'String should have at most 100000 characters; Value required');
});

test('falls back to the axios message when the list has nothing to say', () => {
  const e = { response: { data: { detail: [{ loc: ['body'], type: 'missing' }] } }, message: 'Request failed with status code 422' };
  assert.equal(errorText(e), 'Request failed with status code 422');
  assert.equal(errorText({ response: { data: { detail: [] } }, message: 'Request failed with status code 422' }), 'Request failed with status code 422');
});

test('uses the axios message when there is no response body', () => {
  assert.equal(errorText({ response: { data: {} }, message: 'Network Error' }), 'Network Error');
  assert.equal(errorText({ message: 'Network Error' }), 'Network Error');
});

test('says something went wrong when there is nothing at all', () => {
  assert.equal(errorText(undefined), 'Something went wrong');
});