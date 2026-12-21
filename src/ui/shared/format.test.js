import test from 'node:test';
import assert from 'node:assert/strict';
import { fill, joinNames, lookup } from './format.js';

test('lookup walks nested keys', () => {
  assert.equal(lookup({ a: { b: 'x' } }, 'a.b'), 'x');
  assert.equal(lookup({ a: { b: 'x' } }, 'a.c'), undefined);
  assert.equal(lookup({ a: 'x' }, 'a.b.c'), undefined);
});

test('fill replaces known placeholders and keeps unknown ones', () => {
  assert.equal(fill('Hi {name}, {n} left', { name: 'Ana', n: 0 }), 'Hi Ana, 0 left');
  assert.equal(fill('Hi {name}', {}), 'Hi {name}');
});

test('joinNames', () => {
  assert.equal(joinNames([], 'and'), '');
  assert.equal(joinNames(['A'], 'and'), 'A');
  assert.equal(joinNames(['A', 'B'], 'and'), 'A and B');
  assert.equal(joinNames(['A', 'B', 'C'], 'and'), 'A, B and C');
});
