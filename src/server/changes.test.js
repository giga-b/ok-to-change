import assert from 'node:assert/strict';
import test from 'node:test';
import { ready, text } from './testkit.js';

const G = 'customfield_1';
const yes = (teamId) => ({ teamId, yes: true });
test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

test('inside the rules it saves at once and leaves nothing behind', async () => {
  const w = ready();
  const view = await w.ask('29');
  assert.deepEqual(view.saved, { kind: 'now', changes: [{ field: G, from: '25', to: '29' }] });
  assert.equal(view.values[G], '29');
  assert.equal(view.waiting, null);
  assert.equal(w.writes.length, 1);
  assert.equal(w.mails.length, 0);
  for (const start of ['waiting:', 'open:', 'outcome:', 'answer:', 'mail:']) assert.deepEqual(w.keys(start), []);
  const { rows } = await w.ok('ann', 'getHistory', {}, null);
  assert.deepEqual([rows[0].status, rows[0].change, rows[0].by.name, rows[0].steps.length], ['saved', { field: 'Guests', from: '25', to: '29' }, 'Ann Asker', 1]);
});

test('outside the rules it waits, emails each team, and saves when all confirm', async () => {
  const w = ready();
  const view = await w.ask();
  assert.equal(w.guests(), '25');
  assert.deepEqual(view.waiting.left, ['catering', 'rooms']);
  assert.equal(view.me.isAsker, true);
  assert.deepEqual(view.me.canAnswer, []);
  assert.deepEqual(w.mails.map((m) => m.to.groupIds), [['food'], ['rooms']]);
  assert.equal(w.mails[0].subject, 'EVT-1: please check a change to Guests');
  assert.match(w.mails[0].textBody, /Ann Asker wants to change Guests from 25 to 36 on EVT-1 Ticket 1\.\nReason: Two more tables/);

  const cat = await w.ok('cat', 'getTicket');
  assert.deepEqual(cat.me, { teams: ['catering'], canAnswer: ['catering'], isAsker: false });
  const half = await w.ok('cat', 'answer', yes('catering'));
  assert.deepEqual([half.waiting.left, half.waiting.answers.catering.name, w.guests()], [['rooms'], 'Cat Cook', '25']);
  const done = await w.ok('rob', 'answer', yes('rooms'));
  assert.equal(done.saved.kind, 'confirmed');
  assert.equal(w.guests(), '36');
  assert.equal(done.waiting, null);
  assert.deepEqual(w.keys('answer:'), []);
  const [row] = (await w.ok('ann', 'getHistory', {}, null)).rows;
  assert.deepEqual([row.status, row.answered.map((p) => p.name), row.steps.map((s) => s.code)], ['changed', ['Cat Cook', 'Rob Rooms'], ['asked', 'confirmed', 'confirmed', 'changed']]);
});

test('two people answering at once both count, and Jira is written once', async () => {
  for (let i = 0; i < 20; i += 1) {
    const w = ready();
    await w.ask();
    const both = await Promise.all([w.call('cat', 'answer', yes('catering')), w.call('rob', 'answer', yes('rooms'))]);
    assert.ok(both.every((r) => r.ok), JSON.stringify(both.map((r) => r.error)));
    assert.equal(w.writes.length, 1);
    assert.equal(w.guests(), '36');
    const { rows } = await w.ok('ann', 'getHistory', {}, null);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].status, rows[0].answered.length], ['changed', 2]);
    assert.deepEqual(w.keys('waiting:'), []);
  }
});

test('many looks at once still save only once', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  await w.ok('rob', 'answer', yes('rooms'));
  w.issues.get('2').status = 'done';
  await Promise.all(Array.from({ length: 6 }, () => w.ok('eve', 'getTicket')));
  assert.equal(w.writes.length, 1);
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows.length, 1);
});

test('the same team answering twice at once counts once', async () => {
  const w = ready();
  w.groups.food.push('eve');
  await w.ask();
  const codes = (await Promise.all([w.call('cat', 'answer', yes('catering')), w.call('eve', 'answer', { teamId: 'catering', yes: false, reason: 'No' })])).map((r) => r.error?.code);
  assert.equal(codes.filter((c) => c === 'already').length, 1);
});

test('only one change can wait on a ticket', async () => {
  const w = ready();
  const both = await Promise.all([w.call('ann', 'propose', { next: { [G]: '36' } }), w.call('rob', 'propose', { next: { [G]: '40' } })]);
  assert.deepEqual(both.map((r) => r.error?.code ?? 'ok').sort(), ['busy', 'ok']);
  assert.equal(await w.code('ann', 'propose', { next: { [G]: '29' } }), 'busy');
});

test('a value changed meanwhile stops the change and tells the asker', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  w.issues.get('1').fields[G] = '27';
  assert.equal(await w.code('rob', 'answer', yes('rooms')), 'stale');
  assert.equal(w.guests(), '27');
  assert.equal(w.writes.length, 0);
  assert.deepEqual(w.mails.at(-1).to, { users: [{ accountId: 'ann' }] });
  assert.equal((await w.ok('ann', 'getTicket')).waiting, null);
  const [row] = (await w.ok('ann', 'getHistory', {}, null)).rows;
  assert.deepEqual([row.status, row.note], ['cancelled', 'Someone changed the value while this was waiting.']);
});

test('a value changed between the last look and the save is caught', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  w.intercept = () => { if (w.keys('outcome:').length) w.issues.get('1').fields[G] = '27'; };
  assert.equal(await w.code('rob', 'answer', yes('rooms')), 'stale');
  assert.equal(w.writes.length, 0);
});

test('a rule added meanwhile adds a team, emails it, and is never dropped again', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  w.config().teams.push({ id: 'safety', name: 'Safety', groupId: 'safe', icon: 'shield', color: 'red' });
  w.groups.safe = ['eve'];
  w.config().rules.push({ id: 'r3', field: G, op: 'above', value: '35', needs: ['safety'] });
  const view = await w.ok('rob', 'answer', yes('rooms'));
  assert.deepEqual(view.waiting.left, ['safety']);
  assert.equal(w.guests(), '25');
  assert.deepEqual(w.mails.at(-2).to.groupIds, ['safe']);
  // Then the person asking hears that Rooms said yes, and that Safety is new on the list.
  assert.deepEqual([w.mails.at(-1).to, w.mails.at(-1).textBody], [{ users: [{ accountId: 'ann' }] }, 'Rob Rooms confirmed for Rooms. Still waiting for: Safety.']);
  w.config().rules.pop();
  assert.deepEqual((await w.ok('ann', 'getTicket')).waiting.left, ['safety']);
  assert.equal((await w.ok('eve', 'answer', yes('safety'))).saved.kind, 'confirmed');
});

test('who may answer: not the asker, not an outsider, not on a screen\'s word', async () => {
  const w = ready();
  w.groups.food.push('ann');
  await w.ask();
  assert.equal(await w.code('ann', 'answer', yes('catering')), 'own-change');
  assert.equal(await w.code('eve', 'answer', yes('catering')), 'not-member');
  assert.equal(await w.code('eve', 'answer', { ...yes('catering'), as: 'catering' }), 'not-member');
  assert.equal(await w.code('rob', 'answer', { ...yes('catering'), accountId: 'cat', person: { accountId: 'cat' } }), 'not-member');
  for (const teamId of ['blockers', 'constructor', '__proto__', 'nobody', undefined]) assert.equal(await w.code('cat', 'answer', yes(teamId)), 'not-needed');
  assert.equal(await w.code('cat', 'answer', { teamId: 'catering', yes: 'yes' }), 'not-needed');
  assert.equal(w.writes.length, 0);
  // "as" shows nothing on a real ticket either.
  const view = await w.ok('eve', 'getTicket', { as: 'catering' });
  assert.deepEqual([view.sample, view.people, view.me.teams], [false, [], []]);
});

test('leaving the group takes the right to answer away', async () => {
  const w = ready();
  await w.ask();
  w.groups.food = [];
  assert.equal(await w.code('cat', 'answer', yes('catering')), 'not-member');
});

test('an empty group, a missing group and no group never let a change through', async () => {
  for (const groupId of ['empty', 'deleted', null]) {
    const w = ready();
    w.config().teams[2].groupId = groupId;
    w.config().rules[1].needs = ['nobody'];
    const view = await w.ok('ann', 'propose', { next: { customfield_2: 'Terrace' } });
    assert.deepEqual(view.waiting.left, ['nobody']);
    for (const user of Object.keys(w.people)) assert.ok(['not-member', 'own-change'].includes(await w.code(user, 'answer', yes('nobody'))));
    assert.equal(w.writes.length, 0);
    if (!groupId) assert.deepEqual(view.waiting.mailFailed, [{ reason: 'no-group', teams: ['nobody'] }]);
  }
});

test('one decline, with a reason, stops it', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  assert.equal(await w.code('rob', 'answer', { teamId: 'rooms', yes: false, reason: '  ' }), 'reason');
  const view = await w.ok('rob', 'answer', { teamId: 'rooms', yes: false, reason: 'Room is full' });
  assert.deepEqual([view.waiting, view.declined.team, view.declined.reason, view.declined.person.name], [null, 'rooms', 'Room is full', 'Rob Rooms']);
  assert.equal(w.writes.length, 0);
  const [row] = (await w.ok('ann', 'getOverview', {}, null)).rows;
  assert.deepEqual([row.state, row.left], ['declined', [{ id: 'rooms', label: 'Rooms' }]]);
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows[0].status, 'declined');
  assert.equal(await w.code('eve', 'dismiss'), 'no-permission');
  assert.equal((await w.ok('ann', 'dismiss')).declined, null);
  assert.equal((await w.ok('ann', 'getOverview', {}, null)).rows.length, 0);
});

test('blockers: must be done, count again when reopened, and count when the user cannot see them', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  w.hidden['2'] = ['rob'];
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  w.issues.get('2').status = 'done';
  assert.deepEqual((await w.ok('ann', 'getTicket')).waiting.left, ['rooms']);
  w.issues.get('2').status = 'new'; // reopened
  const view = await w.ok('rob', 'answer', yes('rooms'));
  assert.deepEqual([view.waiting.left, view.blockers], [['blockers'], []]);
  assert.equal(w.writes.length, 0);
  w.issues.get('2').status = 'done';
  // Opening the ticket finishes it, even before Jira's late event arrives.
  assert.equal((await w.ok('eve', 'getTicket')).saved.kind, 'confirmed');
  assert.equal(w.guests(), '36');
});

test('the overview finishes a change whose blocker is done', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  await w.ok('rob', 'answer', yes('rooms'));
  const [row] = (await w.ok('ann', 'getOverview', {}, null)).rows;
  assert.deepEqual(row.left, [{ id: 'blockers', label: 'EVT-2' }]);
  w.issues.get('2').status = 'done';
  await w.server('ann').getOverview({ accountId: 'ann', projectKey: 'EVT' });
  assert.equal(w.writes.length, 0, 'Rovo only reads');
  assert.deepEqual((await w.ok('ann', 'getOverview', {}, null)).rows, []);
  assert.equal(w.guests(), '36');
  assert.equal(w.writes.length, 1);
});

test('crash after Jira was written: the next look finishes the bookkeeping without a second write', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  const { set } = w.kvs;
  w.kvs.set = async (key, ...rest) => { if (key.startsWith('history:')) throw new Error('crash'); return set(key, ...rest); };
  assert.equal(await w.code('rob', 'answer', yes('rooms')), 'jira-failed');
  w.kvs.set = set;
  assert.equal(w.guests(), '36');
  assert.equal(w.keys('waiting:').length, 1);
  assert.ok((await w.ok('ann', 'getTicket')).waiting, 'too early: the first run could still be working');
  w.time += 11_000;
  const view = await w.ok('ann', 'getTicket');
  assert.deepEqual([view.waiting, view.saved.kind, w.writes.length], [null, 'confirmed', 1]);
  assert.deepEqual([w.keys('outcome:'), w.keys('answer:')], [[], []]);
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows[0].status, 'changed');
});

test('crash before Jira was written: a later look saves it, once', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  w.intercept = (who, method, path) => { if (path.includes('/app/field/')) throw new Error('network down'); };
  const view = await w.ok('rob', 'answer', yes('rooms'));
  assert.equal(view.waiting.problem, 'jira-failed');
  w.intercept = null;
  w.time += 20_000;
  assert.ok((await w.ok('ann', 'getTicket')).waiting);
  assert.equal(w.writes.length, 0);
  w.time += 60_000;
  await Promise.all([1, 2, 3].map(() => w.ok('ann', 'getTicket')));
  assert.equal(w.guests(), '36');
  assert.equal(w.writes.length, 1);
});

test('crash between two fields: the rest is saved later', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { [G]: '36', customfield_2: 'Terrace' } });
  await w.ok('cat', 'answer', yes('catering'));
  w.intercept = (who, method, path) => (path.includes('/app/field/') ? { ok: false, status: 400, text: async () => '{}' } : undefined);
  assert.equal((await w.ok('rob', 'answer', yes('rooms'))).waiting.problem, 'jira-failed');
  assert.deepEqual([w.guests(), w.issues.get('1').fields.customfield_2], ['25', 'Terrace']);
  w.intercept = null;
  w.time += 61_000;
  assert.equal((await w.ok('ann', 'getTicket')).saved.kind, 'confirmed');
  assert.equal(w.guests(), '36');
});

test('when Jira refuses: an immediate save reports it, a confirmed one keeps waiting and tries again', async () => {
  const w = ready();
  const refuse = (who, method, path) => (path.includes('/app/field/') ? { ok: false, status: 400, text: async () => 'secret detail' } : undefined);
  w.intercept = refuse;
  const failed = await w.call('ann', 'propose', { next: { [G]: '29' } });
  assert.equal(failed.error.code, 'jira-failed');
  assert.ok(!JSON.stringify(failed).includes('secret'));
  assert.deepEqual(w.keys('waiting:'), []);
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  assert.equal((await w.ok('rob', 'answer', yes('rooms'))).waiting.problem, 'jira-failed');
  w.intercept = null;
  assert.equal((await w.ok('ann', 'getTicket')).saved.kind, 'confirmed');
});

const mailSteps = async (w) => (await w.ok('ann', 'getHistory', {}, null)).rows[0].steps.filter((s) => s.code === 'mailFailed').map((s) => s.note);

test('a failed email keeps the change and says why, in the view and in history: no group, email off', async () => {
  const w = ready();
  w.config().teams[1].groupId = null; // Rooms has no Jira group
  // Jira answers 403 when outgoing email is off. Its own words never reach the screen.
  w.intercept = (who, method, path, body) => (path.includes('/notify') && body.to.groupIds?.[0] === 'food' ? { ok: false, status: 403, text: async () => 'secret' } : undefined);
  const view = await w.ask();
  assert.deepEqual(view.waiting.mailFailed, [{ reason: 'no-group', teams: ['rooms'] }, { reason: 'mail-off', teams: ['catering'] }]);
  assert.equal(w.mails.length, 0);
  assert.ok(!JSON.stringify(view).includes('secret'));
  assert.deepEqual(await mailSteps(w), [text('server.mail.noGroupOne', { teams: 'Rooms' }), text('server.mail.mailOff', { teams: 'Catering' })]);
  const two = ready();
  two.config().teams.forEach((t) => { t.groupId = null; });
  await two.ask();
  assert.deepEqual(await mailSteps(two), [text('server.mail.noGroupMany', { teams: 'Catering and Rooms' })]);
});

test('any other email failure, an old "failed" record and a run that stopped all read as other', async () => {
  const w = ready();
  w.intercept = (who, method, path) => (path.includes('/notify') ? { ok: false, status: 400, text: async () => '' } : undefined);
  const view = await w.ask();
  assert.deepEqual(view.waiting.mailFailed, [{ reason: 'other', teams: ['catering', 'rooms'] }]);
  assert.deepEqual(await mailSteps(w), [text('server.mail.other', { teams: 'Catering and Rooms' })]);
  w.kvs.data.set(`mail:${view.waiting.id}`, { catering: 'failed' }); // written before reasons; Rooms never reached
  assert.deepEqual((await w.ok('ann', 'getTicket')).waiting.mailFailed, [{ reason: 'other', teams: ['catering'] }]);
  w.time += 61_000; // now the run that should have emailed Rooms has surely stopped
  assert.deepEqual((await w.ok('ann', 'getTicket')).waiting.mailFailed, [{ reason: 'other', teams: ['catering', 'rooms'] }]);
});

test('email text is safe: html is escaped and typed braces are not filled', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { customfield_2: '<b>{person}</b>' }, reason: '<script>' });
  assert.match(w.mails[0].htmlBody, /&lt;b&gt;\{person\}&lt;\/b&gt;/);
  assert.ok(!w.mails[0].htmlBody.includes('<script>'));
});

test('cancel: only the asker', async () => {
  const w = ready();
  await w.ask();
  assert.equal(await w.code('rob', 'cancel'), 'no-permission');
  assert.equal((await w.ok('ann', 'cancel')).waiting, null);
  assert.equal(w.writes.length, 0);
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows[0].status, 'cancelled');
  assert.equal(await w.code('cat', 'answer', yes('catering')), 'not-needed');
});

test('cancel and the last answer at once: exactly one of them wins', async () => {
  for (let i = 0; i < 20; i += 1) {
    const w = ready();
    await w.ask();
    await w.ok('cat', 'answer', yes('catering'));
    await Promise.all([w.call('rob', 'answer', yes('rooms')), w.call('ann', 'cancel')]);
    const { rows } = await w.ok('ann', 'getHistory', {}, null);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, w.writes.length ? 'changed' : 'cancelled');
    assert.equal(w.guests(), w.writes.length ? '36' : '25');
  }
});

test('a hidden ticket leaks nowhere', async () => {
  const w = ready();
  await w.ask();
  w.hidden['1'] = ['eve'];
  for (const call of ['getTicket', 'preview', 'propose', 'answer', 'cancel', 'putBack', 'dismiss', 'getLinks']) assert.equal(await w.code('eve', call, {}), 'not-found');
  assert.equal(await w.code('eve', 'getTicket', { issueId: '1' }, null), 'not-found');
  assert.deepEqual((await w.ok('eve', 'getOverview', {}, null)).rows, []);
  assert.deepEqual((await w.ok('eve', 'getHistory', {}, null)).rows, []);
  assert.ok(!JSON.stringify(await w.ok('eve', 'getRules', {}, null)).includes('EVT-1'));
});

test('the ticket comes from Jira, not from the payload, and no sign-in means no answer', async () => {
  const w = ready();
  w.addIssue('2', { [G]: '10' });
  assert.equal((await w.ok('ann', 'getTicket', { issueId: '2' }, '1')).issue.id, '1');
  assert.equal((await w.ok('ann', 'getTicket', { issueId: '2' }, null)).issue.id, '2');
  for (const issueId of ['../myself', '1?x=1', { id: 1 }, '']) assert.equal(await w.code('ann', 'getTicket', { issueId }, null), 'not-found');
  assert.equal(await w.code(undefined, 'getTicket'), 'no-permission');
});

test('someone who may not edit the ticket cannot change it through the app', async () => {
  const w = ready();
  assert.equal(await w.code('eve', 'propose', { next: { [G]: '26' } }), 'no-permission');
  assert.equal(w.writes.length, 0);
});

test('typed values are checked', async () => {
  const w = ready();
  const code = (next) => w.code('ann', 'propose', { next });
  assert.equal(await code({ [G]: '25' }), 'same');
  assert.equal(await code({}), 'same');
  assert.equal(await code(null), 'same');
  assert.equal(await code({ [G]: ' ' }), 'empty');
  assert.equal(await code({ [G]: 'many' }), 'number');
  assert.equal(await code({ summary: 'x' }), 'not-found');
  assert.equal(await code({ duedate: '2027-02-30' }), 'jira-failed');
  assert.equal(await code({ customfield_2: 'x'.repeat(256) }), 'jira-failed');
  // No rule covers the due date, so it waits until the person asking confirms it.
  const held = await w.ok('ann', 'propose', { next: { duedate: '2027-02-03' } });
  assert.deepEqual(held.waiting.left, ['asker']);
  assert.deepEqual(held.me.canAnswer, ['asker']);
  assert.equal(await w.code('bob', 'answer', { teamId: 'asker', yes: true }), 'not-asker');
  assert.equal((await w.ok('ann', 'answer', { teamId: 'asker', yes: true })).values.duedate, '2027-02-03');
});

test('preview changes nothing', async () => {
  const w = ready();
  const before = w.kvs.data.size;
  const p = await w.ok('ann', 'preview', { next: { [G]: '36' }, reason: 'More tables' });
  assert.deepEqual(p.needs, { catering: [{ field: G, op: 'above', value: '30' }], rooms: [{ field: G, op: 'above', value: '30' }] });
  assert.deepEqual([p.notNeeded, p.changes], [['nobody'], [{ field: G, from: '25', to: '36' }]]);
  assert.match(p.mail.body, /Reason: More tables$/);
  assert.deepEqual([w.kvs.data.size, w.writes.length, w.mails.length], [before, 0, 0]);
});

test('a detail the ticket leaves out (team-managed) is read from the change log, and a change still goes through', async () => {
  const w = ready();
  w.offLayout.push('customfield_1');
  w.log.push({ issue: '1', field: 'customfield_1', to: '20' }, { issue: '1', field: 'customfield_1', to: '25' });
  assert.equal((await w.ok('ann', 'getTicket')).values.customfield_1, '25');
  await w.ask('29');
  assert.equal(w.guests(), '29');
  assert.equal((await w.ok('ann', 'getTicket')).values.customfield_1, '29');
  w.log.push({ issue: '1', field: 'customfield_1', to: '' });
  assert.equal((await w.ok('ann', 'getTicket')).values.customfield_1, '');
});

test('the person asking cannot decline their own change, from the panel or the overview', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { duedate: '2027-02-03' } });
  assert.equal(await w.code('ann', 'answer', { teamId: 'asker', yes: false, reason: 'Changed my mind' }), 'not-needed');
  assert.equal(await w.code('ann', 'answer', { issueId: '1', teamId: 'asker', yes: false, reason: 'Changed my mind' }, null), 'not-needed');
  const { rows } = await w.ok('ann', 'getOverview', {}, null);
  assert.deepEqual(rows.map((r) => [r.state, r.canAnswer]), [['waiting', ['asker']]]);
  assert.deepEqual([w.keys('declined:'), w.keys('answer:')], [[], []]);
  assert.equal((await w.ok('ann', 'cancel')).waiting, null);
});

test('"Room is empty": clearing Room waits for Rooms, then Jira gets an empty value; without such a rule it is refused', async () => {
  const w = ready();
  // Without an "is empty" rule, clearing is refused as before.
  assert.equal((await w.call('ann', 'propose', { next: { customfield_2: '' } })).error.code, 'empty');
  const config = w.config();
  w.kvs.data.set('config:100', { ...config, rules: [...config.rules, { id: 'rule-9', field: 'customfield_2', op: 'empty', value: '', needs: ['rooms'] }] });
  const view = await w.ok('ann', 'propose', { next: { customfield_2: '  ' }, reason: 'No room yet' });
  assert.deepEqual(view.waiting.left, ['rooms'], 'the "Room changes" rule also asks Rooms, once');
  assert.deepEqual(view.waiting.needs.rooms.map((r) => r.op), ['changes', 'empty']);
  const done = await w.ok('rob', 'answer', yes('rooms'));
  assert.equal(done.saved.kind, 'confirmed');
  assert.equal(w.issues.get('1').fields.customfield_2 ?? null, null);
});
