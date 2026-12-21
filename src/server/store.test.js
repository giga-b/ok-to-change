import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from './store.js';
import { fakeKvs } from './testkit.js';

const make = (kvs = fakeKvs()) => { let n = 0; return { kvs, store: createStore({ kvs, beginsWith: (s) => s, newId: () => `c${++n}` }) }; };

test('one key per answer: of many writers, one wins', async () => {
  const { store } = make();
  const won = await Promise.all(Array.from({ length: 10 }, (_, i) => store.addAnswer('ch', 'team', { yes: true, i })));
  assert.equal(won.filter(Boolean).length, 1);
  assert.equal((await store.getAnswers('ch', ['team', 'other'])).team.i, won.indexOf(true));
});

test('a write that worked but reported an error still counts, a write that failed does not pass quietly', async () => {
  const { kvs, store } = make();
  const { set } = kvs;
  kvs.set = async (...args) => { await set(...args); throw new Error('timeout'); };
  assert.equal(await store.addAnswer('ch', 'team', { yes: true }), true);
  kvs.set = async () => { throw new Error('down'); };
  await assert.rejects(store.addAnswer('ch', 'team-2', { yes: true }), /down/);
});

test('history is newest first and longer than one page', async () => {
  const { store } = make();
  for (let i = 1; i <= 120; i += 1) await store.putHistory('1', { id: `h${i}`, started: i * 1000 });
  await store.putHistory('10', { id: 'other', started: 1 });
  const items = await store.listHistory('1');
  assert.deepEqual([items.length, items[0].id, items.at(-1).id], [120, 'h120', 'h1']);
});
