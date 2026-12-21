import assert from 'node:assert/strict';
import test from 'node:test';
import { ready, text } from './testkit.js';

test('a ticket cannot be finished while a change waits or was made without asking', async () => {
  const w = ready();
  const done = (issue = { id: 1 }) => w.server().checkDone({ issue });
  assert.deepEqual(await done(), { result: true });
  assert.deepEqual(await done({}), { result: true });
  await w.ask();
  assert.deepEqual(await done(), { result: false, errorMessage: text('server.done.waiting') });
  await w.ok('ann', 'cancel');
  assert.deepEqual(await done(), { result: true });
  w.kvs.data.set('outside:1', { change: {} });
  assert.deepEqual(await done(), { result: false, errorMessage: text('server.done.outside') });
});
