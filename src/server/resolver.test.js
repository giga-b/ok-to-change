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

// ---- the panel's first look: reads side by side, each once ------------------------------------------------------------

/** The panel's view, and the same ticket read fresh with nothing passed along (what Rovo reads). */
async function both(w, user) {
  const panel = await w.ok(user, 'getTicket', { quick: true });
  const { isBlocked, ...fresh } = await w.server(user).getTicketView({ accountId: user, issueKey: 'EVT-1' });
  return [panel, fresh];
}

test('the panel shows the same as a fresh read: plain, waiting, answered, outside and declined', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  const same = async (label) => {
    for (const user of ['ann', 'cat', 'eve']) {
      const [panel, fresh] = await both(w, user);
      assert.deepEqual(panel, fresh, `${label} as ${user}`);
    }
  };
  await same('plain');
  await w.ask();
  await same('waiting');
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await same('one answer');
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: false, reason: 'Too small' });
  await same('declined');
  await w.ok('ann', 'dismiss');
  w.issues.get('1').fields.customfield_2 = 'Terrace';
  await w.server().ticketChanged({ issue: { id: '1', fields: { project: { id: '100' } } }, changelog: { items: [{ fieldId: 'customfield_2', fromString: 'Garden Room', toString: 'Terrace' }] }, atlassianId: 'eve' });
  await same('outside');
});

test('opening the ticket reads the rules once, and who is asking alongside the ticket', async () => {
  const w = ready();
  await w.ask();
  let rules = 0;
  const get = w.kvs.get.bind(w.kvs);
  w.kvs.get = (key) => { if (key === 'config:100') rules += 1; return get(key); };
  w.calls = [];
  await w.ok('ann', 'getTicket', { quick: true });
  // One read on open, one by advance, which reads the change and its rules for itself.
  assert.equal(rules, 2);
  const serverInfo = w.calls.filter((c) => c.path === '/rest/api/3/serverInfo').length;
  assert.equal(serverInfo, 1, 'the site address is asked once per request');
});

test('each panel load logs one line with its time and Jira call count', async () => {
  const w = ready();
  w.calls = [];
  await w.ok('ann', 'getTicket', { quick: true });
  assert.equal(w.logs.length, 1);
  assert.match(w.logs[0], new RegExp(`^getTicket 1 \\(quick\\) took \\d+ ms with ${w.calls.length} Jira calls$`));
  w.calls = [];
  await w.ok('ann', 'catchUp');
  assert.match(w.logs[1], new RegExp(`^catchUp 1 \\(nothing new\\) took \\d+ ms with ${w.calls.length} Jira calls$`));
  await w.ok('ann', 'getTicket');
  assert.match(w.logs[2], /^getTicket 1 took \d+ ms with \d+ Jira calls$/);
});
