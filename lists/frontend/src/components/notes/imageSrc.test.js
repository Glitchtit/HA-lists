// Run: node --test src/components/notes/imageSrc.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadsLocally } from './imageSrc.js';

const BASE = 'http://ha.local:8123/api/hassio_ingress/abc/';

test('remote images do not load', () => {
  for (const src of [
    'https://evil.example/?d=secret',
    'http://evil.example/x.png',
    '//evil.example/x.png',
    '/\\evil.example/x.png',
    '\\\\evil.example/x.png',
    ' https://evil.example/x.png',
    'HTTPS://evil.example/x.png',
    'ftp://evil.example/x.png',
    'https://ha.local:8124/x.png',
  ]) {
    assert.equal(loadsLocally(src, BASE), false, src);
  }
});

test("the app's own images load", () => {
  for (const src of [
    '/api/hassio_ingress/abc/api/boards/1/attachments/photo.png',
    'api/boards/1/attachments/photo.png',
    'http://ha.local:8123/api/hassio_ingress/abc/api/boards/1/attachments/a.png',
    'data:image/png;base64,iVBORw0KGgo=',
  ]) {
    assert.equal(loadsLocally(src, BASE), true, src);
  }
});

test('nothing to load is not local', () => {
  assert.equal(loadsLocally('', BASE), false);
  assert.equal(loadsLocally(undefined, BASE), false);
});
