import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG, ready, text } from './testkit.js';

test('a ticket cannot be finished while a change waits or was made without asking', async () => {
  const w = ready();
  const done = (issue = { id: 1 }) => w.server().checkDone({ issue });
  assert.deepEqual(await done(), { result: true });
  assert.deepEqual(await done({}), { result: true });
  await w.ask();
  assert.deepEqual(await done(), { result: false, errorMessage: text('server.done.waiting') });
  await w.ok('ann', 'cancel');
  assert.deepEqual(await done(), { result: true });
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_2', from: 'Garden Room', to: 'Terrace' }] });
  assert.deepEqual(await done(), { result: false, errorMessage: text('server.done.outside') });
});

test('an outside change to a detail no longer watched does not stop Done', async () => {
  const w = ready();
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_2', from: 'Garden Room', to: 'Terrace' }] });
  w.kvs.data.set('config:100', { ...CONFIG, fields: CONFIG.fields.filter((f) => f.id !== 'customfield_2'), rules: [] });
  assert.deepEqual(await w.server().checkDone({ issue: { id: 1 } }), { result: true });
  // Another watched detail still counts.
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_1', from: '25', to: '40' }] });
  assert.equal((await w.server().checkDone({ issue: { id: 1 } })).result, false);
});
