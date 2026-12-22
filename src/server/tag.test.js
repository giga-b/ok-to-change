import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG, ready, text } from './testkit.js';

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
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_2', from: 'Garden Room', to: 'Terrace' }] });
  assert.deepEqual((await tag()).value, { label: text('server.tag.outside'), type: 'removed' });
});

test('an outside change to a detail no longer watched does not show on the tag', async () => {
  const w = ready();
  const tag = async (extension) => (await w.server().statusTag({ extension })).status.value.label;
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_2', from: 'Garden Room', to: 'Terrace' }] });
  w.kvs.data.set('config:100', { ...CONFIG, fields: CONFIG.fields.filter((f) => f.id !== 'customfield_2'), rules: [] });
  w.calls = [];
  assert.equal(await tag({ issue: { id: '1' }, project: { id: '100' } }), text('server.tag.idle'));
  assert.deepEqual(w.calls, [], 'the project comes with the tag, so Jira is not asked');
  assert.equal(await tag({ issue: { id: '1' } }), text('server.tag.idle'), 'without it, the ticket says which project');
});

test('the tag reads the ticket fresh: right after the last confirm it is idle, not "1 to go"', async () => {
  const w = ready();
  const tag = async () => (await w.server().statusTag({ extension: { issue: { id: '1' } } })).status.value.label;
  await w.ask();
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  assert.equal(await tag(), text('server.tag.waiting', { count: 1 }));
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  assert.equal(await tag(), text('server.tag.idle'));
});
