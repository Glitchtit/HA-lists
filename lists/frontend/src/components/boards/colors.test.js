import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_COLORS, GROUP_COLORS, cardFill, groupColor, mapFill, surfaceFill } from './colors.js';

test('every colour saved before the redesign has a fill', () => {
  for (const value of ['var(--bg-3)', 'var(--brand-cobalt)', 'var(--success)', 'var(--warning)', 'var(--danger)', '#7C3AED']) {
    assert.match(cardFill(value), /^#/);
  }
  assert.equal(cardFill(''), CARD_COLORS[0].fill);
  assert.equal(cardFill('#fbbf24'), CARD_COLORS[0].fill);
  assert.equal(cardFill('#123456'), 'oklch(from #123456 max(l, 0.8) c h)');
  assert.equal(surfaceFill(''), undefined);
});

test('groups: cobalt and unknown colours are the neutral one', () => {
  assert.equal(groupColor('var(--brand-cobalt)'), GROUP_COLORS[0]);
  assert.equal(groupColor('red'), GROUP_COLORS[0]);
  for (const value of ['var(--brand-orange)', 'var(--success)', 'var(--warning)', 'var(--danger)', 'var(--fg-4)']) {
    assert.equal(groupColor(value).value, value);
  }
});

test('the minimap shows cards in their fill and the rest by kind', () => {
  assert.equal(mapFill({ data: { kind: 'card', color: '' } }), CARD_COLORS[0].fill);
  assert.equal(mapFill({ data: { kind: 'table', color: 'red' } }), 'var(--kind-table)');
});
