import assert from 'node:assert/strict';
import test from 'node:test';
import { CALLS, answerCall, defineCalls } from './resolver.js';
import { ready } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

test('every call in the server is offered to the screens, and nothing else', () => {
  assert.deepEqual(Object.keys(ready().server('ann').calls).sort(), [...CALLS].sort());
  const names = [];
  defineCalls({ define: (name) => names.push(name) });
  assert.deepEqual(names, CALLS);
});

test('an unknown error hides its text, and the allow-access prompt passes through', async () => {
  const calls = { a: () => { throw new Error('secret'); }, b: () => { throw Object.assign(new Error(), { name: 'NEEDS_AUTHENTICATION_ERR' }); } };
  assert.deepEqual(await answerCall(calls, 'a', {}), { ok: false, error: { code: 'jira-failed' } });
  await assert.rejects(answerCall(calls, 'b', {}));
});

test('tips are kept per person and cleaned', async () => {
  const w = ready();
  assert.deepEqual(await w.ok('ann', 'setTips', { hidden: ['ask', 'ask', '<b>', 4, 'rules'] }), { hidden: ['ask', 'rules'] });
  assert.deepEqual(await w.ok('ann', 'getTips'), { hidden: ['ask', 'rules'] });
  assert.deepEqual(await w.ok('cat', 'getTips'), { hidden: [] });
});

test('getLinks asks only for watched fields, with values read from Jira', async () => {
  const w = ready();
  await w.ok('ann', 'getLinks', { fields: ['customfield_1', 'description'], values: { customfield_1: '99' } });
  assert.deepEqual([w.asked.issueId, w.asked.fields.map((f) => f.id), w.asked.values.customfield_1], ['1', ['customfield_1'], '25']);
});

test('Rovo reads as the person asking', async () => {
  const w = ready();
  await w.ask();
  w.hidden['1'] = ['eve'];
  const { getTicketView, getOverview } = w.server('ann');
  assert.deepEqual((await getTicketView({ accountId: 'ann', issueKey: 'EVT-1' })).waiting.left, ['catering', 'rooms']);
  assert.equal((await getOverview({ accountId: 'ann', projectKey: 'EVT' })).rows.length, 1);
  const eve = w.server('eve');
  await assert.rejects(eve.getTicketView({ accountId: 'eve', issueKey: 'EVT-1' }), { code: 'not-found' });
  await assert.rejects(eve.getTicketView({ accountId: 'eve', issueKey: '../myself' }), { code: 'not-found' });
  assert.equal((await eve.getOverview({ accountId: 'eve', projectKey: 'EVT' })).rows.length, 0);
});
