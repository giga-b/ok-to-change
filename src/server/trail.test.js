import assert from 'node:assert/strict';
import test from 'node:test';
import { answerCall } from './resolver.js';
import { createStore } from './store.js';
import { fakeKvs, ready } from './testkit.js';
import { GENESIS, canonical, linkHashOf, verify } from './trail.js';

const P = '100';
const make = () => {
  const kvs = fakeKvs();
  let n = 0;
  let clock = 1_000_000;
  return { kvs, store: createStore({ kvs, beginsWith: (s) => s, newId: () => `c${++n}`, now: () => (clock += 1000) }) };
};
const item = (id, started, extra = {}) => ({ id, started, at: new Date(started).toISOString(), issueId: '1', status: 'changed', note: '', ...extra });
const keys = (kvs, prefix) => [...kvs.data.keys()].filter((k) => k.startsWith(prefix)).sort();
const check = async (store) => verify(await store.readTrail(P));
test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

test('canonical JSON sorts keys at every level', () => {
  assert.equal(canonical({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}');
});

test('the chain is built across several writes, and a check of it passes', async () => {
  const { kvs, store } = make();
  for (let i = 1; i <= 4; i += 1) await store.putHistory(P, item(`h${i}`, 2_000_000 + i));
  const links = keys(kvs, 'chain:').map((k) => kvs.data.get(k));
  assert.deepEqual(links.map((l) => l.seq), [1, 2, 3, 4]);
  assert.equal(links[0].prev, GENESIS);
  for (let i = 1; i < 4; i += 1) assert.equal(links[i].prev, links[i - 1].hash);
  links.forEach((l) => assert.equal(l.hash, linkHashOf(l)));
  assert.deepEqual(kvs.data.get(`chain-head:${P}`), { seq: 4, hash: links[3].hash });
  const entry = kvs.data.get(keys(kvs, 'history:').find((k) => k.endsWith(':h2')));
  assert.deepEqual([entry.seq, entry.hash], [2, links[1].hash]);
  assert.deepEqual(await check(store), { ok: true, checked: 4, unchained: 0, capped: false, brokenAt: null });
  // The same entry written again (a put back) adds a link and still checks out.
  await store.putHistory(P, item('h2', 2_000_002, { status: 'putback' }));
  assert.deepEqual([(await check(store)).ok, (await check(store)).checked], [true, 5]);
});

test('an edited, a deleted and a slipped-in entry are each caught, at the right place', async () => {
  const fresh = async () => {
    const made = make();
    for (let i = 1; i <= 3; i += 1) await made.store.putHistory(P, item(`h${i}`, 2_000_000 + i));
    return made;
  };
  const historyKey = (kvs, id) => keys(kvs, 'history:').find((k) => k.endsWith(`:${id}`));

  const edited = await fresh();
  edited.kvs.data.get(historyKey(edited.kvs, 'h2')).note = 'Nobody said no';
  assert.deepEqual((await check(edited.store)).brokenAt, { seq: 2, id: 'h2', at: item('h2', 2_000_002).at });

  const linkEdited = await fresh();
  linkEdited.kvs.data.get(`chain:${P}:0000000002`).itemHash = 'f'.repeat(64);
  assert.equal((await check(linkEdited.store)).brokenAt.seq, 2);

  const deleted = await fresh();
  deleted.kvs.data.delete(historyKey(deleted.kvs, 'h2'));
  assert.deepEqual([(await check(deleted.store)).ok, (await check(deleted.store)).brokenAt.seq], [false, 2]);

  const linkDeleted = await fresh();
  linkDeleted.kvs.data.delete(`chain:${P}:0000000002`);
  assert.equal((await check(linkDeleted.store)).brokenAt.seq, 2);

  const lastDeleted = await fresh();
  lastDeleted.kvs.data.delete(`chain:${P}:0000000003`);
  assert.equal((await check(lastDeleted.store)).brokenAt.seq, 3, 'the head knows there was a third');

  const slipped = await fresh();
  slipped.kvs.data.set(`history:${P}:0000000000000:fake`, item('fake', 2_000_010));
  assert.deepEqual((await check(slipped.store)).brokenAt, { seq: null, id: 'fake', at: item('fake', 2_000_010).at });

  const forged = await fresh();
  const copy = forged.kvs.data.get(historyKey(forged.kvs, 'h3'));
  forged.kvs.data.set(`history:${P}:0000000000001:forged`, { ...copy, id: 'forged', note: 'made up' });
  assert.equal((await check(forged.store)).ok, false, 'copying chain fields onto a new entry does not pass');
});

test('entries written before the chain started are counted, not failed', async () => {
  const { kvs, store } = make();
  kvs.data.set(`history:${P}:9999999999999:old1`, item('old1', 10));
  kvs.data.set(`history:${P}:9999999999998:old2`, item('old2', 11));
  assert.deepEqual(await check(store), { ok: true, checked: 0, unchained: 2, capped: false, brokenAt: null });
  await store.putHistory(P, item('new', 2_000_000));
  assert.deepEqual(await check(store), { ok: true, checked: 1, unchained: 2, capped: false, brokenAt: null });
});

test('many writes at once never fork the chain', async () => {
  const { kvs, store } = make();
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.putHistory(P, item(`h${i}`, 2_000_000 + i))));
  assert.deepEqual(keys(kvs, 'chain:').map((k) => kvs.data.get(k).seq), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.deepEqual(await check(store), { ok: true, checked: 12, unchained: 0, capped: false, brokenAt: null });
  // A fork made by hand (two links with one number) is reported.
  kvs.data.set(`chain:${P}:0000000005x`, { ...kvs.data.get(`chain:${P}:0000000005`), id: 'other' });
  assert.equal((await check(store)).brokenAt.seq, 5);
});

test('a large record is checked up to the cap, and says so', async () => {
  const { store } = make();
  for (let i = 1; i <= 5; i += 1) await store.putHistory(P, item(`h${i}`, 2_000_000 + i));
  assert.equal(verify(await store.readTrail(P, 3)).capped, true);
});

test('verifyHistory: from the History page, with the same right as reading it', async () => {
  const w = ready();
  await w.ask('29'); // saves at once and writes one history entry
  await w.ask('36');
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: false, reason: 'Full' });
  const ok = await w.ok('ann', 'verifyHistory', {}, null);
  assert.deepEqual([ok.ok, ok.checked, ok.brokenAt], [true, 2, null]);
  const rows = (await w.ok('ann', 'getHistory', {}, null)).rows;
  assert.ok(rows.every((r) => r.seq && /^[0-9a-f]{64}$/.test(r.hash)), 'rows carry their place in the chain');
  const anon = await w.call(undefined, 'verifyHistory', {}, null);
  assert.equal(anon.error.code, 'no-permission');
  // From a page with no project on screen, the project comes by key and is read as the person.
  const byKey = (user, projectKey) => answerCall(w.server(user).calls, 'verifyHistory', { payload: { projectKey }, context: { accountId: user } });
  assert.equal((await byKey('ann', 'EVT')).data.ok, true);
  assert.equal((await byKey('ann', 'NOPE')).error.code, 'not-found');
  assert.equal((await byKey(undefined, 'EVT')).error.code, 'no-permission');
  // Someone edits a stored entry by hand: the page call reports it.
  const key = w.keys('history:100:')[0];
  w.kvs.data.get(key).note = 'changed later';
  const bad = await w.ok('ann', 'verifyHistory', {}, null);
  assert.equal(bad.ok, false);
  assert.match(bad.brokenAt.at, /^\d{4}-\d{2}-\d{2}T/);
});
