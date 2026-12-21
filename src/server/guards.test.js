// Ways around the teams that a review found. Each one must stay closed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG, ready } from './testkit.js';

const G = 'customfield_1';
const ROOM = 'customfield_2';
const step = (id, from, to, field = ROOM) => ({ issue: { id: '1', fields: { project: { id: '100' } } }, changelog: { ...(id ? { id: String(id) } : {}), items: [{ fieldId: field, from: null, fromString: from, to: null, toString: to }] }, atlassianId: 'eve' });
const edit = (w, value, field = ROOM) => { w.issues.get('1').fields[field] = value; };
const send = async (w, ...events) => { for (const e of events) await w.server().ticketChanged(e); };
const outside = async (w) => (await w.ok('ann', 'getTicket')).outside?.changes ?? null;
test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

test('an answer counts only for the change the person saw', async () => {
  const w = ready();
  await w.ask('31');
  const [seen] = (await w.ok('cat', 'getOverview', {}, null)).rows;
  assert.equal(seen.changeId, (await w.ok('cat', 'getTicket')).waiting.id);
  await w.ok('ann', 'cancel');
  await w.ask('500');
  assert.equal(await w.code('cat', 'answer', { changeId: seen.changeId, teamId: 'catering', yes: true }), 'stale');
  assert.equal(await w.code('cat', 'answer', { changeId: seen.changeId, teamId: 'catering', yes: false, reason: 'no' }), 'stale');
  assert.equal(await w.code('cat', 'answer', { changeId: undefined, teamId: 'catering', yes: true }), 'stale');
  assert.deepEqual((await w.ok('ann', 'getTicket')).waiting.left, ['catering', 'rooms']);
});

for (const [order, turn] of [['in order', (l) => l], ['in the wrong order', (l) => l.toReversed()]]) {
  for (const ids of [[7, 8], [0, 0]]) {
    test(`changed and changed back, events ${order}, ${ids[0] ? 'with' : 'without'} numbers: nothing is flagged`, async () => {
      const w = ready();
      await send(w, ...turn([step(ids[0], 'Garden Room', 'Terrace'), step(ids[1], 'Terrace', 'Garden Room')]));
      assert.equal(await outside(w), null);
      assert.equal(await w.code('ann', 'putBack'), 'not-needed');
      assert.equal(w.kvs.data.has('outside:1'), false);
    });
    test(`two changes in a row, events ${order}, ${ids[0] ? 'with' : 'without'} numbers: put back returns the first value`, async () => {
      const w = ready();
      edit(w, 'Cafe');
      await send(w, ...turn([step(ids[0], 'Garden Room', 'Terrace'), step(ids[1], 'Terrace', 'Cafe')]));
      assert.deepEqual((await outside(w)).map((c) => [c.from, c.to]), [['Garden Room', 'Cafe']]);
      await w.ok('ann', 'putBack');
      assert.equal(w.issues.get('1').fields[ROOM], 'Garden Room');
    });
  }
}

test('a late event does not leave the ticket stuck after the team confirmed', async () => {
  for (const value of ['Garden Room', 'Cafe']) {
    const w = ready();
    edit(w, 'Terrace');
    await w.ok('ann', 'propose', { next: { [ROOM]: value } });
    await send(w, step(7, 'Garden Room', 'Terrace'));
    assert.equal((await w.ok('rob', 'answer', { teamId: 'rooms', yes: true })).values[ROOM], value);
    assert.equal(await outside(w), null);
    assert.deepEqual(await w.server().checkDone({ issue: { id: 1 } }), { result: true });
    await w.ask('29');
  }
});

test('a put back that stopped half way is cleared by the next look', async () => {
  const w = ready();
  edit(w, 'Terrace');
  await send(w, step(7, 'Garden Room', 'Terrace'));
  edit(w, 'Garden Room');
  assert.equal(await outside(w), null);
  assert.deepEqual(await w.server().checkDone({ issue: { id: 1 } }), { result: true });
});

test('a value confirmed once is not free for ever', async () => {
  const w = ready();
  await w.ask('36');
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  edit(w, '20', G);
  await send(w, step(7, '36', '20', G));
  assert.equal(await outside(w), null);
  edit(w, '36', G);
  await send(w, step(8, '20', '36', G));
  assert.deepEqual((await outside(w)).map((c) => [c.from, c.to]), [['20', '36']]);
});

test('a ticket that moved to another project: its change stops, and the teams there cannot answer', async () => {
  const w = ready();
  w.kvs.data.set('config:200', { ...CONFIG, teams: CONFIG.teams.map((t) => ({ ...t, groupId: 'evil' })) });
  w.groups.evil = ['eve'];
  await w.ask('500');
  const { id } = w.kvs.data.get('waiting:1');
  w.issues.get('1').project = '200';
  assert.equal(await w.code('eve', 'answer', { changeId: id, teamId: 'catering', yes: true }), 'stale');
  await send(w, { issue: { id: '1', fields: { project: { id: '200' } } }, changelog: { items: [{ fieldId: 'project', from: '100', to: '200' }] } });
  assert.equal(w.kvs.data.has('waiting:1'), false);
  assert.equal(w.guests(), '25');
  assert.match(w.mails.at(-1).textBody, /moved to another space/);
});

test('an old form does not overwrite a newer value', async () => {
  const w = ready();
  await w.ok('rob', 'propose', { next: { [G]: '28' } });
  const old = { next: { [G]: '26' }, seen: { [G]: '25', [ROOM]: 'Garden Room' } };
  assert.equal(await w.code('ann', 'preview', old), 'stale');
  assert.equal(await w.code('ann', 'propose', old), 'stale');
  assert.equal(w.guests(), '28');
  await w.ok('ann', 'propose', { ...old, seen: { [G]: '28', [ROOM]: 'old, but not part of this change' } });
  assert.equal(w.guests(), '26');
});

test('only a Jira admin makes the app change screens, because other projects can share them', async () => {
  const w = ready();
  const { notes } = await w.ok('adam', 'addField', { name: 'Budget' }, null);
  assert.deepEqual([notes, w.screenFields.length], [['screens-failed'], 1]);
});

test('an outside change is flagged when the name of the person cannot be read', async () => {
  const w = ready();
  edit(w, 'Terrace');
  w.intercept = (who, method, path) => (path.startsWith('/rest/api/3/user?') ? { ok: false, status: 500, text: async () => '' } : undefined);
  await send(w, step(7, 'Garden Room', 'Terrace'));
  w.intercept = null;
  assert.equal((await w.ok('ann', 'getTicket')).outside.person.name, 'Someone');
});

test('Rovo knows that a hidden ticket blocks, and does not name it', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  w.hidden['2'] = ['ann'];
  const view = await w.server('ann').getTicketView({ accountId: 'ann', issueKey: 'EVT-1' });
  assert.deepEqual([view.isBlocked, view.blockers], [true, []]);
});
