import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG, ready } from './testkit.js';

const ROOM = 'customfield_2';
const event = (id, items, more = {}) => ({ issue: { id, fields: { project: { id: '100' } } }, changelog: { items }, atlassianId: 'eve', ...more });
const moved = (from, to) => ({ field: 'Room', fieldId: ROOM, from: null, fromString: from, to: null, toString: to });
test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

test('a watched detail changed in Jira is flagged, with who and what', async () => {
  const w = ready();
  w.issues.get('1').fields[ROOM] = 'Terrace';
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Terrace')]));
  const view = await w.ok('ann', 'getTicket');
  assert.deepEqual([view.outside.changes, view.outside.person.name], [[{ field: ROOM, from: 'Garden Room', to: 'Terrace' }], 'Eve Else']);
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows[0].status, 'outside');
  assert.equal(await w.code('eve', 'putBack'), 'no-permission');
  assert.equal((await w.ok('ann', 'putBack')).outside, null);
  assert.equal(w.issues.get('1').fields[ROOM], 'Garden Room');
});

test('our own saves, other fields and allowed changes are not flagged; a detail with no rule is', async () => {
  const w = ready();
  const { ticketChanged } = w.server();
  w.issues.get('1').fields[ROOM] = 'Terrace';
  await ticketChanged(event('1', [moved('Garden Room', 'Terrace')], { selfGenerated: true }));
  await ticketChanged(event('1', [{ field: 'summary', fieldId: 'summary', fromString: 'a' }]));
  w.issues.get('1').fields.duedate = '2027-01-01';
  await ticketChanged(event('1', [{ field: 'customfield_1', fieldId: 'customfield_1', from: '25' }])); // inside the rules
  assert.equal((await w.ok('ann', 'getTicket')).outside, null);
  await ticketChanged(event('1', [{ field: 'duedate', fieldId: 'duedate', from: null }])); // no rule: waits for the asker
  assert.deepEqual((await w.ok('ann', 'getTicket')).outside.changes.map((c) => c.field), ['duedate']);
});

test('a confirmed change is not flagged when its event comes late', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { [ROOM]: 'Terrace' } });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Terrace')]));
  assert.equal((await w.ok('ann', 'getTicket')).outside, null);
});

test('an outside change makes the waiting change out of date', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { [ROOM]: 'Terrace' } });
  w.issues.get('1').fields[ROOM] = 'Cafe';
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Cafe')]));
  const view = await w.ok('ann', 'getTicket');
  assert.deepEqual([view.waiting, view.outside.changes[0].to], [null, 'Cafe']);
  assert.equal(w.writes.length, 0);
});

test('a blocker that is done finishes the change, and the same event twice does no harm', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  await w.ask();
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  assert.equal(w.guests(), '25');
  const done = event('2', [{ field: 'status', fieldId: 'status', from: '1', to: '3' }]);
  await w.server().ticketChanged(done); // the event says so, but Jira does not
  assert.equal(w.guests(), '25');
  w.issues.get('2').status = 'done';
  await Promise.all([w.server().ticketChanged(done), w.server().ticketChanged(done)]);
  assert.equal(w.guests(), '36');
  assert.equal(w.writes.length, 1);
});

test('put back and ask: the old value returns and the new one waits for the team', async () => {
  const w = ready();
  w.issues.get('1').fields[ROOM] = 'Terrace';
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Terrace')]));
  assert.equal(await w.code('ann', 'propose', { next: { [ROOM]: 'Cafe' } }), 'busy');
  const view = await w.ok('ann', 'putBack', { ask: true });
  assert.deepEqual([view.outside, view.values[ROOM], view.waiting.changes, view.waiting.left], [null, 'Garden Room', [{ field: ROOM, from: 'Garden Room', to: 'Terrace' }], ['rooms']]);
  // Both late events, from the edit and from our own put back, change nothing.
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Terrace')]));
  assert.equal((await w.ok('rob', 'answer', { teamId: 'rooms', yes: true })).values[ROOM], 'Terrace');
});

test('opening the ticket flags an outside edit before the Jira event arrives', async () => {
  const w = ready();
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  const view = await w.ok('ann', 'getTicket');
  assert.deepEqual(view.outside.changes.map(({ field, from, to }) => ({ field, from, to })), [{ field: ROOM, from: 'Garden Room', to: 'Cafe' }]);
  assert.equal(view.outside.person.name, 'Eve Else');
  // The event that comes later changes nothing.
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Cafe')]));
  assert.equal((await w.ok('ann', 'getTicket')).outside.changes.length, 1);
});

test('old edits and saves by the app are not read again', async () => {
  const w = ready();
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  w.time += 31 * 60_000; // longer ago than the panel looks back
  assert.equal((await w.ok('ann', 'getTicket')).outside, null);
  const fresh = ready();
  fresh.log.push({ issue: '1', field: ROOM, from: 'Garden Room', to: 'Cafe', at: fresh.time });
  fresh.issues.get('1').fields[ROOM] = 'Cafe';
  assert.equal((await fresh.ok('ann', 'getTicket')).outside, null);
});

test('removing a watched detail drops its outside change, so the ticket is not stuck', async () => {
  const w = ready();
  w.issues.get('1').fields[ROOM] = 'Terrace';
  await w.server().ticketChanged(event('1', [moved('Garden Room', 'Terrace')]));
  assert.equal(await w.code('ann', 'propose', { next: { customfield_1: '26' } }), 'busy');
  const config = { ...CONFIG, fields: CONFIG.fields.filter((f) => f.id !== ROOM), rules: CONFIG.rules.filter((r) => r.field !== ROOM) };
  await w.ok('adam', 'saveRules', { config }, null);
  // Even a look that only reads does not show it.
  assert.equal((await w.server('ann').getTicketView({ accountId: 'ann', issueKey: 'EVT-1' })).outside, null);
  assert.equal((await w.ok('ann', 'getTicket')).outside, null);
  assert.deepEqual(w.keys('outside:'), []);
  assert.equal((await w.ok('ann', 'propose', { next: { customfield_1: '26' } })).saved.kind, 'now');
});

const lookups = (calls) => calls.filter((c) => c.path.startsWith('/rest/api/3/user?')).length;
const reads = (calls) => calls.filter((c) => c.who === 'app' && c.method === 'GET' && c.path.startsWith('/rest/api/3/issue/1?')).length;

test('opening the ticket again does not check the same edits again, and each person is looked up once', async () => {
  const w = ready();
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  w.editInJira('1', 'duedate', '2027-01-01', 'eve');
  w.calls = [];
  assert.equal((await w.ok('ann', 'getTicket')).outside.changes.length, 2);
  const first = w.calls;
  assert.equal(lookups(first), 1, 'two edits by the same person, one lookup');
  w.calls = [];
  assert.equal((await w.ok('ann', 'getTicket')).outside.changes.length, 2);
  const second = w.calls;
  w.calls = [];
  await w.ok('ann', 'getTicket');
  assert.equal(lookups(second), 0);
  assert.ok(reads(second) < reads(first));
  assert.deepEqual(second, w.calls, 'nothing more is replayed on later opens');
});

test('an edit handled by its Jira event is not checked again when the ticket is opened', async () => {
  const w = ready();
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  const e = event('1', [moved('Garden Room', 'Cafe')]);
  e.changelog.id = '1'; // the fake numbers its change log from 1
  await w.server().ticketChanged(e);
  w.calls = [];
  assert.equal((await w.ok('ann', 'getTicket')).outside.person.name, 'Eve Else');
  assert.equal(lookups(w.calls), 0);
});

test('an edit by another app, like Jira Automation, is flagged when the ticket is opened', async () => {
  const w = ready();
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'robot');
  const view = await w.ok('ann', 'getTicket');
  assert.deepEqual([view.outside.changes.map((c) => c.to), view.outside.person.name], [['Cafe'], 'Automation for Jira']);
  assert.equal(w.calls.filter((c) => c.who === 'app' && c.path === '/rest/api/3/myself').length, 1);
});

test('when catching up saves a waiting change, the panel shows the saved value', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  await w.ask();
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  w.issues.get('2').status = 'done'; // and no event comes
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  const view = await w.ok('ann', 'getTicket');
  assert.deepEqual([w.guests(), view.values.customfield_1, view.waiting], ['36', '36', null]);
});

// ---- the panel shows the ticket first, then catches up in a second call ----------------------------------------------

const changelogReads = (calls) => calls.filter((c) => c.path === '/rest/api/3/changelog/bulkfetch').length;

test('a quick look skips the change log; the catch-up call that follows flags the outside edit once', async () => {
  const w = ready();
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  w.calls = [];
  const first = await w.ok('ann', 'getTicket', { quick: true });
  assert.equal(first.outside, null, 'not caught yet');
  assert.equal(first.values[ROOM], 'Cafe', 'the value itself is read from Jira');
  assert.equal(changelogReads(w.calls), 0);
  const caught = await w.ok('ann', 'catchUp');
  assert.equal(caught.changed, true);
  assert.deepEqual(caught.view.outside.changes.map(({ field, from, to }) => ({ field, from, to })), [{ field: ROOM, from: 'Garden Room', to: 'Cafe' }]);
  assert.equal(caught.view.outside.person.name, 'Eve Else');
  // The handled list keeps it from firing twice: not on the next catch-up, not on a full look, not on the late event.
  assert.deepEqual(await w.ok('ann', 'catchUp'), { changed: false });
  assert.equal((await w.ok('ann', 'getTicket')).outside.changes.length, 1);
  const e = event('1', [moved('Garden Room', 'Cafe')]);
  e.changelog.id = '1';
  await w.server().ticketChanged(e);
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows.filter((r) => r.status === 'outside').length, 1);
});

test('the catch-up call with nothing new only reads', async () => {
  const w = ready();
  const before = new Map(w.kvs.data);
  assert.deepEqual(await w.ok('ann', 'catchUp'), { changed: false });
  assert.deepEqual(new Map(w.kvs.data), before);
  assert.equal(await w.code('eve', 'catchUp', {}, null), 'not-found');
  w.hidden['1'] = ['eve'];
  assert.equal(await w.code('eve', 'catchUp'), 'not-found');
});

test('when the catch-up call saves a waiting change, it returns the saved value', async () => {
  const w = ready();
  w.addIssue('2');
  w.block('2', '1');
  await w.ask();
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  w.issues.get('2').status = 'done'; // and no event comes
  const caught = await w.ok('ann', 'catchUp');
  assert.deepEqual([caught.changed, w.guests(), caught.view.values.customfield_1, caught.view.waiting], [true, '36', '36', null]);
  assert.equal(w.writes.length, 1);
});

test('a catch-up that fails does not stop the panel', async () => {
  const w = ready();
  w.time += 60_000;
  w.editInJira('1', ROOM, 'Cafe', 'eve');
  w.intercept = (who, method, path) => { if (path === '/rest/api/3/changelog/bulkfetch') throw new Error('down'); };
  assert.deepEqual(await w.ok('ann', 'catchUp'), { changed: false });
  assert.equal((await w.ok('ann', 'getTicket')).outside, null);
  w.intercept = null;
  assert.equal((await w.ok('ann', 'catchUp')).changed, true, 'the next look catches it');
});
