import assert from 'node:assert/strict';
import test from 'node:test';
import { ready, text } from './testkit.js';

test('the tag follows the ticket: idle, waiting, declined, outside', async () => {
  const w = ready();
  const tag = async () => (await w.server().statusTag({ extension: { issue: { id: '1' } } })).status;
  assert.deepEqual(await tag(), { type: 'lozenge', value: { label: text('server.tag.idle'), type: 'default' } });
  await w.ask();
  assert.deepEqual((await tag()).value, { label: text('server.tag.waiting', { count: 2 }), type: 'moved' });
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  assert.equal((await tag()).value.label, text('server.tag.waiting', { count: 1 }));
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: false, reason: 'Full' });
  assert.deepEqual((await tag()).value, { label: text('server.tag.declined'), type: 'removed' });
  w.kvs.data.set('outside:1', { change: {} });
  assert.deepEqual((await tag()).value, { label: text('server.tag.outside'), type: 'removed' });
});
