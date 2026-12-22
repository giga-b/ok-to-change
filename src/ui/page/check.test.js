import test from 'node:test';
import assert from 'node:assert/strict';
import { chainTag, checkLines } from './check.js';

const when = (at) => `on ${at}`;

test('check lines: intact, changed, slipped in, older entries and a capped check', () => {
  assert.deepEqual(checkLines({ ok: true, checked: 42, unchained: 0, capped: false, brokenAt: null }, when), [{ tone: 'good', key: 'page.history.check.ok', params: { count: 42 } }]);
  assert.equal(checkLines({ ok: true, checked: 1, unchained: 0 }, when)[0].key, 'page.history.check.okOne');
  assert.equal(checkLines({ ok: true, checked: 0, unchained: 0 }, when)[0].tone, 'info');
  assert.deepEqual(checkLines({ ok: false, checked: 20, unchained: 3, capped: true, brokenAt: { seq: 17, id: 'x', at: 'T' } }, when), [
    { tone: 'bad', key: 'page.history.check.broken', params: { seq: 17, when: 'on T' } },
    { tone: 'quiet', key: 'page.history.check.unchained', params: { count: 3 } },
    { tone: 'quiet', key: 'page.history.check.capped', params: { count: 20 } },
  ]);
  assert.equal(checkLines({ ok: false, checked: 2, unchained: 1, brokenAt: { seq: null, id: 'y', at: null } }, when)[0].key, 'page.history.check.slipped');
  assert.equal(checkLines({ ok: false, checked: 2, unchained: 1, brokenAt: { seq: null, id: 'y', at: null } }, when)[1].key, 'page.history.check.unchainedOne');
});

test('chain tag: number and the first 8 characters of the hash, or nothing', () => {
  assert.deepEqual(chainTag({ seq: 17, hash: 'a1b2c3d4e5f6' }), { seq: 17, hash: 'a1b2c3d4' });
  assert.equal(chainTag({ id: 'live' }), null);
});
