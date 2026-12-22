import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRovoActions } from './rovo.js';
import { answerSetup } from './rovo-setup.js';
import { TICKET_ACTIONS, ago, filterOf } from './rovo-ticket.js';
import { ready, world } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

/** The what-if, as this person, with the note it leaves for propose-change. */
const whatIf = (w, user, payload) => {
  const server = w.server(user);
  return createRovoActions({ getTicketView: server.getTicketView, getOverview: server.getOverview, noteWhatIf: server.noteWhatIf }).whatIf(payload, { accountId: user });
};
/** One Rovo action, as this person. A propose-change first runs its what-if, as the agent must, unless noWhatIf is set. */
async function run(w, user, name, { noWhatIf = false, ...payload } = {}) {
  if (name === 'proposeChange' && !noWhatIf) await whatIf(w, user, { ticket: payload.ticket ?? payload.context?.jira?.issueKey, detail: payload.detail, value: payload.value });
  return answerSetup(w.server(user).rovoTicket, name, payload, { accountId: user }, 'ticket.error.failed');
}
const list = (w, user, filter, more = {}) => run(w, user, 'listChanges', { project: 'EVT', filter, ...more });

test('lists: waiting for me, asked by me, for a team, all, as on the Overview page', async () => {
  const w = ready();
  await w.ask();
  w.time += 3 * 3_600_000;
  const mine = await list(w, 'cat', 'waiting for me');
  assert.deepEqual([mine.outcome, mine.changed, mine.filter, mine.count], ['list', false, 'for-me', 1]);
  assert.equal(mine.summary, [
    "📋 **1 in EVT waiting for you to answer**",
    "- **EVT-1:** Guests 25 → 36. Waits for Catering and Rooms. Asked by Ann Asker, 3 hours ago.",
  ].join('\n'));
  assert.equal((await list(w, 'eve', 'for-me')).summary, '📋 **Nothing in EVT is waiting for you to answer**');
  assert.equal((await list(w, 'ann', 'asked-by-me')).count, 1);
  assert.equal((await list(w, 'cat', 'asked-by-me')).count, 0);
  assert.equal((await list(w, 'eve', 'team', { name: 'rooms' })).count, 1);
  assert.equal((await list(w, 'eve', 'team', { name: 'Nobody' })).count, 0);
  assert.equal((await list(w, 'eve', 'team', { name: 'Kitchen' })).code, 'unknown');
  assert.equal((await list(w, 'eve', 'all')).count, 1);
  assert.equal((await list(w, 'eve', 'sideways')).code, 'badChoice');
});

test('lists: waiting on a person, as the asker or through a team; groups only when Jira lets the asker see them', async () => {
  const w = ready();
  await w.ask();
  assert.equal((await list(w, 'eve', 'person', { name: 'Ann' })).count, 1, 'she asked');
  const cat = await list(w, 'eve', 'person', { name: 'cat cook' });
  assert.equal(cat.count, 1, 'she is in Catering');
  assert.match(cat.summary, /waiting on Cat Cook/);
  assert.equal((await list(w, 'eve', 'person', { name: 'Adam' })).count, 0);
  w.noBrowse.push('eve');
  const blind = await list(w, 'eve', 'person', { name: 'Ann' });
  assert.equal(blind.count, 1);
  assert.match(blind.summary, /\n- \*\*Note:\*\* I can only match changes Ann Asker asked for/);
  const zed = await list(w, 'eve', 'person', { name: 'Zed' });
  assert.equal(zed.summary, [
    "❓ **I need one more thing**",
    "- **Why:** There is no person called \"Zed\" in EVT.",
    "- **Choices:** Ann Asker",
  ].join('\n'));
  await w.ok('ann', 'cancel');
  assert.equal((await list(w, 'eve', 'person', { name: 'Zed' })).code, 'noPerson', 'nobody to match at all');
});

test('lists: a ticket the person cannot see is left out, as on the page', async () => {
  const w = ready();
  await w.ask();
  w.hidden['1'] = ['eve'];
  assert.equal((await list(w, 'eve', 'all')).count, 0);
  assert.equal((await list(w, 'eve', 'history')).count, 0);
});

test('lists: capped at 10 with how many more', async () => {
  const w = ready();
  for (let i = 2; i <= 13; i += 1) {
    w.addIssue(String(i), { customfield_1: '25' });
    await w.ok('ann', 'propose', { next: { customfield_1: '40' } }, String(i));
  }
  const r = await list(w, 'ann', 'all');
  assert.equal(r.count, 12);
  assert.equal(r.rows.length, 10);
  assert.match(r.summary, /\n- \*\*More:\*\* 2 more not listed\n- \*\*Next step:\*\* Open the Overview page in Ok to Change to see the rest\.$/);
});

test('lists: what I confirmed, and recent history', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: true });
  const done = await list(w, 'cat', 'i confirmed');
  assert.equal(done.filter, 'done-by-me');
  assert.equal(done.summary, [
    "📋 **1 in EVT confirmed or declined by you, or saved for you**",
    "- **EVT-1:** Guests 25 → 36, confirmed and saved. Asked by Ann Asker, just now.",
  ].join('\n'));
  assert.equal((await list(w, 'ann', 'done-by-me')).count, 1, 'her change was saved');
  assert.equal((await list(w, 'eve', 'done-by-me')).count, 0);
  assert.equal((await list(w, 'eve', 'history')).count, 1);
});

test('ask: the what-if shows the blast radius first and writes nothing, then propose asks', async () => {
  const w = ready();
  const server = w.server('ann');
  const what = await createRovoActions({ getTicketView: server.getTicketView, getOverview: server.getOverview })
    .whatIf({ issueKey: 'EVT-1', field: 'Guests', value: '36' }, { accountId: 'ann' });
  assert.equal(what.outcome, 'waits');
  assert.deepEqual(what.who.map((x) => [x.who, x.why]), [['Catering', 'Guests goes above 30'], ['Rooms', 'Guests goes above 30']]);
  assert.deepEqual([w.writes, w.keys('waiting:')], [[], []], 'the what-if changed nothing');

  const r = await run(w, 'ann', 'proposeChange', { ticket: 'evt-1', detail: 'guests', value: '36', from: '25', reason: 'Two more tables' });
  assert.deepEqual([r.outcome, r.changed], ['waiting', true]);
  assert.equal(r.summary, [
    "⏳ **Asked: waiting on 2 teams**",
    "- **Ticket:** EVT-1",
    "- **Change:** Guests 25 → 36",
    "- **Waits for:** Catering and Rooms",
    "- **Next step:** EVT-1 keeps the old value until everyone listed confirms.",
  ].join('\n'));
  assert.equal(w.guests(), '25');
  assert.equal(w.kvs.data.get('waiting:1').reason, 'Two more tables');
  assert.equal((await run(w, 'ann', 'proposeChange', { ticket: 'EVT-1', detail: 'Room', value: 'Hall B' })).code, 'busy');
});

test('ask: inside the rules it saves at once, read back from Jira', async () => {
  const w = ready();
  const r = await run(w, 'ann', 'proposeChange', { context: { jira: { issueKey: 'EVT-1' } }, detail: 'Guests', value: '29' });
  assert.deepEqual([r.outcome, r.summary], ['saved', [
    "✅ **Saved**",
    "- **Ticket:** EVT-1",
    "- **Change:** Guests 25 → 29",
    "- **Waits for:** nobody",
  ].join('\n')]);
  assert.equal(w.guests(), '29');
});

test('ask: refused without edit rights, for an unknown or hidden ticket, an old value, or an unknown detail', async () => {
  const w = ready();
  const eve = await run(w, 'eve', 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: '36' });
  assert.deepEqual([eve.code, eve.changed], ['no-permission', false]);
  assert.equal(eve.summary, '⛔ **Not changed**\n- **Why:** You cannot edit EVT-1, so you cannot ask for a change or answer there.');
  assert.equal((await run(w, 'ann', 'proposeChange', { ticket: 'EVT-99', detail: 'Guests', value: '36' })).summary, '⛔ **Not changed**\n- **Why:** I cannot find EVT-99, or you cannot see it.');
  w.hidden['1'] = ['cat'];
  assert.equal((await run(w, 'cat', 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: '36' })).code, 'notFound');
  const old = await run(w, 'ann', 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: '36', from: '20' });
  assert.equal(old.summary, '⛔ **Not changed**\n- **Why:** Guests on EVT-1 is 25 now, not 20. Tell me if you still want the change.');
  assert.equal((await run(w, 'ann', 'proposeChange', { ticket: 'EVT-1', detail: 'Attendees', value: '36' })).code, 'unknown');
  assert.equal((await run(w, 'ann', 'proposeChange', { detail: 'Guests', value: '36' })).code, 'badTicket');
  // A value the what-if refuses leaves no note, so propose-change refuses too, before anything is asked.
  assert.equal((await whatIf(w, 'ann', { issueKey: 'EVT-1', field: 'Guests', value: 'lots' })).code, 'number');
  assert.equal((await run(w, 'ann', 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: 'lots' })).code, 'whatIfFirst');
  assert.deepEqual([w.writes, w.keys('waiting:')], [[], []]);
});

test('answer: confirm for my team, then the last confirm saves', async () => {
  const w = ready();
  await w.ask();
  const one = await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'confirm', value: '36' });
  assert.equal(one.summary, [
    "✅ **Confirm for Catering: still waiting on 1 team**",
    "- **Ticket:** EVT-1",
    "- **Change:** Guests 25 → 36",
    "- **Waits for:** Rooms",
    "- **Next step:** EVT-1 keeps the old value until everyone listed confirms.",
  ].join('\n'));
  const two = await run(w, 'rob', 'answerChange', { ticket: 'EVT-1', decision: 'yes' });
  assert.equal(two.summary, [
    "✅ **Confirm for Rooms: saved**",
    "- **Ticket:** EVT-1",
    "- **Change:** Guests 25 → 36",
    "- **Waits for:** nobody",
  ].join('\n'));
  assert.equal(w.guests(), '36');
  // The same emails to the person asking as from the panel.
  const toAnn = w.mails.filter((m) => m.to.users?.[0]?.accountId === 'ann').map((m) => m.subject);
  assert.deepEqual(toAnn, ['EVT-1: Catering confirmed your change to Guests', 'EVT-1: your change to Guests is done']);
});

test('answer: decline needs a reason; only my teams; the value must be the one waiting', async () => {
  const w = ready();
  await w.ask();
  assert.equal((await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'decline' })).code, 'needReason');
  assert.equal((await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'confirm', value: '40' })).code, 'notThisOne');
  const eve = await run(w, 'eve', 'answerChange', { ticket: 'EVT-1', decision: 'confirm' });
  assert.equal(eve.summary, '⛔ **Not changed**\n- **Why:** You cannot answer the change on EVT-1. It is waiting for Catering and Rooms.');
  assert.equal((await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'confirm', team: 'Rooms' })).code, 'not-member');
  assert.equal((await run(w, 'ann', 'answerChange', { ticket: 'EVT-1', decision: 'confirm', team: 'Catering' })).code, 'own-change');
  const no = await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'decline', reason: 'No more chairs' });
  assert.equal(no.summary, [
    "✅ **Decline for Catering: the change stopped**",
    "- **Ticket:** EVT-1",
    "- **Change:** Guests 25 → 36",
    "- **Reason:** No more chairs",
    "- **Next step:** EVT-1 keeps the old value.",
  ].join('\n'));
  assert.equal(w.guests(), '25');
  assert.equal(w.mails.at(-1).textBody, 'Cat Cook declined for Catering: "No more chairs". The change was not made.');
  assert.equal((await run(w, 'cat', 'answerChange', { ticket: 'EVT-99', decision: 'confirm' })).code, 'notFound');
});

test('answer: the project\'s own button words are used and understood', async () => {
  const w = ready();
  const config = JSON.parse(JSON.stringify(w.kvs.data.get('config:100')));
  w.kvs.data.set('config:100', { ...config, buttons: { yes: 'Approve', no: 'Reject' } });
  await w.ask();
  const r = await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'Approve' });
  assert.match(r.summary, /^✅ \*\*Approve for Catering: still waiting on 1 team\*\*/);
  const bad = await run(w, 'rob', 'answerChange', { ticket: 'EVT-1', decision: 'maybe' });
  assert.match(bad.summary, /- \*\*Choices:\*\* Approve and Reject/);
});

test('answer: the asker confirms a change no rule covers, and cannot decline it', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { duedate: '2027-01-05' } });
  assert.equal((await run(w, 'ann', 'answerChange', { ticket: 'EVT-1', decision: 'decline', reason: 'x' })).code, 'askerNoDecline');
  assert.equal((await run(w, 'cat', 'answerChange', { ticket: 'EVT-1', decision: 'confirm' })).code, 'cannotAnswer');
  const r = await run(w, 'ann', 'answerChange', { ticket: 'EVT-1', decision: 'confirm' });
  assert.match(r.summary, /^✅ \*\*Confirm for the person asking: saved\*\*\n- \*\*Ticket:\*\* EVT-1\n- \*\*Change:\*\* Day empty → 2027-01-05\n/);
});

test('cancel: only my own change, through the panel path', async () => {
  const w = ready();
  assert.equal((await run(w, 'ann', 'cancelChange', { ticket: 'EVT-1' })).summary, '⛔ **Not changed**\n- **Why:** No change is waiting on EVT-1.');
  await w.ask();
  assert.equal((await run(w, 'cat', 'cancelChange', { ticket: 'EVT-1' })).summary, '⛔ **Not changed**\n- **Why:** Only Ann Asker, who asked for it, can cancel the change on EVT-1.');
  const r = await run(w, 'ann', 'cancelChange', { ticket: 'EVT-1' });
  assert.equal(r.summary, [
    "✅ **Cancelled**",
    "- **Ticket:** EVT-1",
    "- **Change:** Guests 25 → 36",
    "- **Next step:** EVT-1 keeps the old value.",
  ].join('\n'));
  assert.deepEqual([w.keys('waiting:'), w.guests()], [[], '25']);
});

test('Done: refused while a change waits, with what waits; then moves as the person', async () => {
  const w = ready();
  await w.ask();
  const blocked = await run(w, 'ann', 'finishTicket', { ticket: 'EVT-1' });
  assert.deepEqual([blocked.code, blocked.changed], ['doneWaiting', false]);
  assert.equal(blocked.summary, [
    "⛔ **Not done yet**",
    "- **Status:** EVT-1 is not done",
    "- **Change:** Guests 25 → 36",
    "- **Waits for:** Catering and Rooms",
    "- **Next step:** Finish or cancel that change, then ask me again.",
  ].join('\n'));
  assert.deepEqual(w.moves, []);
  await w.ok('ann', 'cancel');
  const r = await run(w, 'ann', 'finishTicket', { ticket: 'EVT-1' });
  assert.equal(r.summary, '✅ **Done**\n- **Ticket:** EVT-1\n- **Status:** EVT-1 is now in Done');
  assert.deepEqual(w.moves, [{ issue: '1', who: 'user', transition: '5' }]);
  assert.equal((await run(w, 'ann', 'finishTicket', { ticket: 'EVT-1' })).code, 'alreadyDone');
});

test('Done: an outside change blocks it too, someone who may not move tickets is refused, unknown ticket', async () => {
  const w = ready();
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_2', from: 'Garden Room', to: 'Terrace' }] });
  const outside = await run(w, 'ann', 'finishTicket', { ticket: 'EVT-1' });
  assert.equal(outside.code, 'doneOutside');
  assert.match(outside.summary, /^⛔ \*\*Not done yet\*\*\n- \*\*Status:\*\* EVT-1 is not done\n- \*\*Blocked by:\*\* A watched detail was changed outside Ok to Change\./);
  w.kvs.data.delete('outside:1');
  assert.equal((await run(w, 'eve', 'finishTicket', { ticket: 'EVT-1' })).code, 'noDoneMove');
  assert.equal((await run(w, 'ann', 'finishTicket', { ticket: 'EVT-99' })).code, 'notFound');
  assert.deepEqual(w.moves, []);
});

test('Done: more than one way is listed and never guessed', async () => {
  const w = ready();
  w.transitions.push({ id: '9', name: 'Close', to: { name: 'Closed', statusCategory: { key: 'done' } } });
  const r = await run(w, 'ann', 'finishTicket', { ticket: 'EVT-1' });
  assert.equal(r.summary, [
    "❓ **I need one more thing**",
    "- **Why:** EVT-1 can go to Done in more than one way. Say which one.",
    "- **Choices:** Done and Close (to Closed)",
  ].join('\n'));
  assert.deepEqual(w.moves, []);
  assert.equal((await run(w, 'ann', 'finishTicket', { ticket: 'EVT-1', transition: 'close' })).summary, '✅ **Done**\n- **Ticket:** EVT-1\n- **Status:** EVT-1 is now in Closed');
  assert.deepEqual(w.moves.map((m) => m.transition), ['9']);
});

test('can-finish: a GET that says what blocks Done, or that it is ready, and moves nothing', async () => {
  const w = ready();
  await w.ask();
  const blocked = await run(w, 'ann', 'canFinish', { ticket: 'EVT-1' });
  assert.deepEqual([blocked.code, blocked.canFinish, blocked.changed], ['doneWaiting', false, false]);
  assert.equal(blocked.summary, [
    '⛔ **Not done yet**',
    '- **Status:** EVT-1 is not done',
    '- **Change:** Guests 25 → 36',
    '- **Waits for:** Catering and Rooms',
    '- **Next step:** Finish or cancel that change, then ask me again.',
  ].join('\n'));
  await w.ok('ann', 'cancel');
  const ok = await run(w, 'ann', 'canFinish', { context: { jira: { issueKey: 'EVT-1' } } });
  assert.deepEqual([ok.outcome, ok.canFinish, ok.changed, ok.ways], ['ready', true, false, ['Done']]);
  assert.equal(ok.summary, '✅ **Ready for Done**\n- **Ticket:** EVT-1\n- **Status:** nothing blocks EVT-1\n- **Way to Done:** Done\n- **Next step:** Say yes and I will move it to Done.');
  w.transitions.push({ id: '9', name: 'Close', to: { name: 'Closed', statusCategory: { key: 'done' } } });
  assert.match((await run(w, 'ann', 'canFinish', { ticket: 'EVT-1' })).summary, /- \*\*Choices:\*\* Done and Close \(to Closed\)\n- \*\*Next step:\*\* Say which way/);
  assert.equal((await run(w, 'eve', 'canFinish', { ticket: 'EVT-1' })).code, 'noDoneMove');
  w.kvs.data.set('outside:1', { id: 'o1', changes: [{ field: 'customfield_2', from: 'Garden Room', to: 'Terrace' }] });
  const outside = await run(w, 'ann', 'canFinish', { ticket: 'EVT-1' });
  assert.deepEqual([outside.code, outside.canFinish], ['doneOutside', false]);
  assert.match(outside.summary, /^⛔ \*\*Not done yet\*\*/);
  assert.deepEqual(w.moves, [], 'a check never moves the ticket');
});

test('ask on a ticket that already has a change waiting: the what-if shows what it would need but cannot be asked for, propose refuses', async () => {
  const w = ready();
  await w.ask();
  const server = w.server('ann');
  const what = await createRovoActions({ getTicketView: server.getTicketView, getOverview: server.getOverview })
    .whatIf({ issueKey: 'EVT-1', field: 'Room', value: 'Hall B' }, { accountId: 'ann' });
  const busy = [
    '⛔ **Not changed**',
    '- **Ticket:** EVT-1',
    '- **Why:** EVT-1 already has a change waiting, so a new one cannot start.',
    '- **Already waiting:** Guests 25 → 36',
    '- **Waits for:** Catering and Rooms',
    '- **Asked by:** Ann Asker',
    '- **Next step:** Finish or cancel the waiting change first. Nothing new was asked.',
  ].join('\n');
  // The what-if still shows what it would need, and says it cannot be asked for yet. Nothing was asked, so no "Not changed".
  assert.deepEqual([what.outcome, what.canAsk, what.summary], ['notYet', false, [
    '⚠️ **What it would need**',
    '- **Ticket:** EVT-1',
    '- **Change:** Room Garden Room → Hall B',
    '- **Waits for:** Rooms',
    '- **Why:** Room changes',
    "- **Next step:** You can't ask for this yet: EVT-1 already has a change waiting (Guests 25 → 36). Answer or cancel that one first.",
  ].join('\n')]);
  assert.deepEqual(what.who.map((x) => x.who), ['Rooms']);
  assert.equal(w.keys('whatif:').length, 0, 'no note, so propose-change cannot follow it');
  // The conversation starter: "What would happen if Guests on EVT-1 became 50?"
  const guests = await createRovoActions({ getTicketView: server.getTicketView, getOverview: server.getOverview, noteWhatIf: server.noteWhatIf })
    .whatIf({ ticket: 'EVT-1', detail: 'Guests', value: '50' }, { accountId: 'ann' });
  assert.deepEqual([guests.outcome, guests.canAsk], ['notYet', false]);
  assert.match(guests.summary, /^⚠️ \*\*What it would need\*\*\n- \*\*Ticket:\*\* EVT-1\n- \*\*Change:\*\* Guests 25 → 50\n- \*\*Waits for:\*\* /);
  assert.doesNotMatch(guests.summary, /Not changed|Nothing new was asked/);
  assert.equal(w.keys('whatif:').length, 0);
  // Asking for it is still refused, with the waiting change.
  const r = await run(w, 'ann', 'proposeChange', { ticket: 'EVT-1', detail: 'Room', value: 'Hall B' });
  assert.deepEqual([r.code, r.changed, r.summary], ['busy', false, busy]);
});

test('the person asking is lower case mid-sentence, or named; the old value line fits who it waits for', async () => {
  const w = ready();
  await w.ok('ann', 'propose', { next: { duedate: '2027-01-05' } });
  const mine = await list(w, 'ann', 'asked-by-me');
  assert.match(mine.summary, /Waits for Ann Asker \(who asked\)\./);
  assert.doesNotMatch(mine.summary, /The person asking/);
  const r = await run(w, 'ann', 'listChanges', { project: 'EVT', filter: 'all' });
  assert.doesNotMatch(r.summary, /The person asking/);
  const w2 = ready();
  w2.addIssue('9', {});
  w2.block('9', '1');
  const asked = await run(w2, 'ann', 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: '36' });
  assert.match(asked.summary, /- \*\*Next step:\*\* EVT-1 keeps the old value until everyone listed confirms and the blocking tickets are done\.$/);
});

test('who is asking comes from the Forge context only', async () => {
  const w = ready();
  const r = await answerSetup(w.server('ann').rovoTicket, 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: '29', accountId: 'ann' }, {});
  assert.equal(r.code, 'noUser');
  assert.equal(w.guests(), '25');
});

test('small helpers: filters in plain words and ages', () => {
  assert.deepEqual(['', 'waiting for me', 'I asked for', 'I completed', 'recent'].map(filterOf), ['all', 'for-me', 'asked-by-me', 'done-by-me', 'history']);
  const t = Date.parse('2026-12-21T10:00:00Z');
  assert.deepEqual([0, 61_000, 3_600_000, 5 * 3_600_000, 3 * 86_400_000].map((ms) => ago(new Date(t - ms).toISOString(), t)), ['just now', '1 minute ago', '1 hour ago', '5 hours ago', '3 days ago']);
});

test('the manifest offers every ticket action to the agent, and every write asks first', () => {
  const manifest = readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const keys = { listChanges: 'list-changes', proposeChange: 'propose-change', answerChange: 'answer-change', cancelChange: 'cancel-change', canFinish: 'can-finish', finishTicket: 'finish-ticket' };
  assert.deepEqual(Object.keys(keys), TICKET_ACTIONS);
  for (const [handler, key] of Object.entries(keys)) {
    const block = manifest.split(/\n    - key: /).find((b) => b.startsWith(`${key}\n`));
    assert.ok(block, `${key} is an action`);
    assert.match(block, ['listChanges', 'canFinish'].includes(handler) ? /actionVerb: GET/ : /actionVerb: (CREATE|UPDATE|DELETE)/);
    assert.match(manifest, new RegExp(`\\n        - ${key}\\n`), `${key} is offered to the agent`);
    assert.match(manifest, new RegExp(`handler: index\\.${handler}\\n`));
    assert.match(index, new RegExp(`export const ${handler} = `));
  }
  assert.doesNotMatch(manifest, /It never changes a\s+ticket/);
  assert.match(manifest, /- What is waiting for me\?\n\s+- What would happen if Guests on EVT-12 became 50\?\n/);
});

test('MCP: outside AI tools get every agent action, and skill.md explains each one and the safe order', () => {
  const manifest = readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8');
  const listAfter = (start) => manifest.slice(manifest.indexOf(start)).split('\n').slice(1).filter((l, i, all) => all.slice(0, i + 1).every((x) => /^\s+- [a-z-]+$/.test(x))).map((l) => l.trim().slice(2));
  const agent = listAfter('      actions:');
  const tools = listAfter('      tools:');
  assert.equal(agent.length, 19);
  assert.deepEqual(tools, agent, 'the MCP server offers exactly what the agent has');
  assert.match(manifest, /rovo:mcp:\n    - key: okay-mcp\n      name: Ok to Change\n/);
  const skill = readFileSync(new URL('../../skill.md', import.meta.url), 'utf8');
  for (const key of tools) assert.match(skill, new RegExp(`\`${key}\``), `${key} is in skill.md`);
  assert.match(skill, /A ⛔ card means stop/);
  assert.match(skill, /before `propose-change`: call `what-if-change`/);
  assert.match(skill, /before `finish-ticket`: call `can-finish`/);
  assert.match(skill, /https:\/\/mcp\.atlassian\.com\/forge\/2d05e321-340d-43d1-a169-10a1584f072a/);
  assert.match(manifest, /id: ari:cloud:ecosystem::app\/2d05e321-340d-43d1-a169-10a1584f072a/, 'the address uses this app');
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  for (const text of [skill, readme]) assert.doesNotMatch(text, /—/, 'no em dashes');
});

test('an empty value reads "empty" in replies, as in the panel and Confluence', async () => {
  const { valueText } = await import('./rovo.js');
  assert.deepEqual([valueText(''), valueText('  '), valueText(null), valueText('25')], ['empty', 'empty', 'empty', '25']);
  const src = readFileSync(new URL('./rovo.js', import.meta.url), 'utf8') + readFileSync(new URL('./rovo-ticket.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\|\| '-'/, 'no dash for an empty value');
  assert.doesNotMatch(readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8'), /- Change Guests on EVT-12 to 30/, 'no one-click real change as a starter');
});

test('propose-change needs a fresh what-if by the same person for the same ticket, detail and value', async () => {
  const w = ready();
  const ask = (user) => run(w, user, 'proposeChange', { ticket: 'EVT-1', detail: 'Guests', value: '36', noWhatIf: true });
  const none = await ask('ann');
  assert.deepEqual([none.code, none.changed], ['whatIfFirst', false]);
  assert.equal(none.summary, '⛔ **Not changed**\n- **Why:** I have not shown you yet who must confirm Guests 36 on EVT-1, or it was more than 10 minutes ago. I check that first with what-if-change, then ask again.');
  await whatIf(w, 'ann', { issueKey: 'EVT-1', field: 'Guests', value: '40' });
  assert.equal((await ask('ann')).code, 'whatIfFirst', 'a what-if for another value does not count');
  await whatIf(w, 'cat', { issueKey: 'EVT-1', field: 'Guests', value: '36' });
  assert.equal((await ask('ann')).code, 'whatIfFirst', 'nor one by someone else');
  await whatIf(w, 'ann', { issueKey: 'EVT-1', field: 'guests', value: '36' });
  w.time += 11 * 60_000;
  assert.equal((await ask('ann')).code, 'whatIfFirst', 'nor one from too long ago');
  assert.deepEqual(w.keys('waiting:'), [], 'nothing was asked');
  await whatIf(w, 'ann', { issueKey: 'EVT-1', field: 'Guests', value: '36' });
  w.time += 9 * 60_000;
  assert.equal((await ask('ann')).outcome, 'waiting');
  assert.deepEqual(w.keys('whatif:ann'), [], 'one what-if lets one change through');
  const p = readFileSync(new URL('../rovo/agent-prompt.txt', import.meta.url), 'utf8');
  assert.match(p, /Without one it refuses with ⛔ \*\*Not changed\*\*: then call what-if-change, show its card, and ask again/);
});

test('on a sample ticket Rovo acts as the real person, never as a sample person from "Act as"', async () => {
  const w = world();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  const [id, sample] = w.keys('sample:').map((k) => [k.slice(7), w.kvs.data.get(k)]).find(([, s]) => s.main);
  const ticket = w.issues.get(id).key;
  const r = await run(w, 'ann', 'proposeChange', { ticket, detail: 'Guests', value: '40', reason: 'More guests' });
  assert.deepEqual([r.outcome, r.changed], ['waiting', true]);
  const { by } = w.kvs.data.get(`waiting:${id}`);
  assert.deepEqual([by.accountId, by.name], ['ann', 'Ann Asker'], `not the sample asker ${sample.asker}`);
  // The panel's sample bar still plays the sample people. Rovo's view of the same ticket does not.
  const panel = await w.ok('ann', 'getTicket', {}, id);
  assert.equal(panel.me.isAsker, true);
  const view = await w.server('cat').getTicketView({ accountId: 'cat', issueKey: ticket });
  assert.deepEqual([view.me.isAsker, view.me.canAnswer], [false, []], 'cat did not ask and is in no sample team');
  // Only Ann may cancel it through Rovo, as with any other change.
  assert.equal((await run(w, 'cat', 'cancelChange', { ticket })).code, 'notYours');
  assert.equal((await run(w, 'ann', 'cancelChange', { ticket })).outcome, 'cancelled');
});

/**
 * EVT as it is live: Guests is a Jira number field, "Guests above 30" needs Catering and Room setup (and blockers),
 * and EVT-12 has Guests 25 → 36 waiting. twin: the event template's own Guests too, which the sample tickets brought,
 * listed first and with no rule of its own, as the live EVT has it.
 */
function evt({ twin = false } = {}) {
  const w = world();
  w.fields.push({ id: 'customfield_10040', name: 'Guests', schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', type: 'number' } });
  const guests = { id: 'customfield_10040', name: 'Guests', icon: 'user', source: 'jira', type: 'number' };
  const theirs = { id: 'customfield_1', name: 'Guests', icon: 'user', source: 'ours', type: 'string' };
  w.kvs.data.set('config:100', {
    version: 1,
    fields: [...(twin ? [theirs] : []), guests, { id: 'customfield_2', name: 'Room', icon: 'home', source: 'jira', type: 'string' }],
    teams: [
      { id: 'catering', name: 'Catering', groupId: 'food', icon: 'food', color: 'orange' },
      { id: 'room-setup', name: 'Room setup', groupId: 'rooms', icon: 'chair', color: 'teal' },
    ],
    rules: [
      { id: 'rule-1', field: 'customfield_10040', op: 'above', value: '30', needs: ['catering', 'room-setup', 'blockers'] },
      { id: 'rule-2', field: 'customfield_2', op: 'changes', value: '', needs: ['room-setup'] },
      { id: 'rule-3', field: 'customfield_10040', op: 'other', value: '', needs: ['asker'] },
    ],
    message: '{person} wants to change {field} from {old} to {new} on {ticket}.',
    buttons: { yes: 'Confirm', no: 'Decline' },
  });
  w.addIssue('12', { customfield_10040: 25, ...(twin ? { customfield_1: '25' } : {}) });
  w.addIssue('13', { customfield_10040: 20, ...(twin ? { customfield_1: '20' } : {}) });
  return w;
}

for (const twin of [false, true]) {
  test(`EVT-12: "What would happen if Guests became 50?" with Guests 25 → 36 waiting${twin ? ', and a second detail named Guests' : ''}`, async () => {
    const w = evt({ twin });
    await w.ok('ann', 'propose', { next: { customfield_10040: '36' }, reason: 'Two more tables' }, '12');
    const r = await whatIf(w, 'cat', { ticket: 'EVT-12', detail: 'Guests', value: '50' });
    assert.deepEqual([r.outcome, r.canAsk], ['notYet', false]);
    assert.equal(r.summary, [
      '⚠️ **What it would need**',
      '- **Ticket:** EVT-12',
      '- **Change:** Guests 25 → 50',
      '- **Waits for:** Catering and Room setup',
      '- **Why:** Guests goes above 30',
      "- **Next step:** You can't ask for this yet: EVT-12 already has a change waiting (Guests 25 → 36). Answer or cancel that one first.",
    ].join('\n'));
    assert.deepEqual(r.who.map((x) => x.who), ['Catering', 'Room setup']);
    // The same detail when it can be asked for: the what-if and propose-change agree on which Guests.
    const free = await whatIf(w, 'cat', { ticket: 'EVT-13', detail: 'Guests', value: '50' });
    assert.match(free.summary, /^⚠️ \*\*Before you confirm\*\*\n- \*\*Ticket:\*\* EVT-13\n- \*\*Change:\*\* Guests 20 → 50\n- \*\*Waits for:\*\* Catering and Room setup/);
    const asked = await run(w, 'cat', 'proposeChange', { ticket: 'EVT-13', detail: 'Guests', value: '50', reason: 'testing' });
    assert.equal(asked.changed, true);
    assert.deepEqual(w.kvs.data.get('waiting:13').to, { customfield_10040: '50' }, 'the Guests with the rules');
  });
}

test('two watched details with one name and nothing to tell them apart: the what-if asks, with their ids', async () => {
  const w = evt({ twin: true });
  const config = w.kvs.data.get('config:100');
  // A rule on each, and a value on each: either could be meant.
  w.kvs.data.set('config:100', { ...config, rules: [...config.rules, { id: 'rule-4', field: 'customfield_1', op: 'changes', value: '', needs: ['catering'] }] });
  const r = await whatIf(w, 'cat', { ticket: 'EVT-13', detail: 'Guests', value: '50' });
  assert.deepEqual([r.code, r.summary], ['whichField', '❓ **I need one more thing**\n- **Why:** Which watched detail do you mean?\n- **Choices:** Guests (customfield_1) and Guests (customfield_10040)']);
  const byId = await whatIf(w, 'cat', { ticket: 'EVT-13', detail: 'customfield_10040', value: '50' });
  assert.match(byId.summary, /- \*\*Waits for:\*\* Catering and Room setup/);
  const refused = await run(w, 'cat', 'proposeChange', { ticket: 'EVT-13', detail: 'Guests', value: '50', noWhatIf: true });
  assert.equal(refused.code, 'ambiguous');
});

test('EVT as its Rules page shows it: one protected Guests, "Guests is above 30" with blockers, six details; the log names the ids', async (t) => {
  const w = world();
  w.fields.push(
    { id: 'customfield_3', name: 'Start time', schema: { custom: 'ours', type: 'string' } },
    { id: 'customfield_4', name: 'Event count', schema: { custom: 'float', type: 'number' } },
    { id: 'customfield_5', name: 'Headcount', schema: { custom: 'float', type: 'number' } },
    { id: 'customfield_6', name: 'Event date', schema: { custom: 'datepicker', type: 'date' } },
  );
  w.kvs.data.set('config:100', {
    version: 1,
    fields: [
      { id: 'customfield_1', name: 'Guests', icon: 'user', source: 'ours', type: 'string' },
      { id: 'customfield_3', name: 'Start time', icon: 'clock', source: 'ours', type: 'string' },
      { id: 'customfield_2', name: 'Room', icon: 'home', source: 'jira', type: 'string' },
      { id: 'customfield_4', name: 'Event count', icon: 'tag', source: 'jira', type: 'number' },
      { id: 'customfield_5', name: 'Headcount', icon: 'eye', source: 'jira', type: 'number' },
      { id: 'customfield_6', name: 'Event date', icon: 'cal', source: 'jira', type: 'date' },
    ],
    teams: [
      { id: 'catering', name: 'Catering', groupId: null, icon: 'food', color: 'orange' },
      { id: 'room-setup', name: 'Room setup', groupId: null, icon: 'chair', color: 'teal' },
      { id: 'entertainment', name: 'Entertainment', groupId: null, icon: 'music', color: 'purple' },
      { id: 'team-sec', name: 'Security', groupId: 'food', icon: 'shield', color: 'red' },
    ],
    rules: [
      { id: 'event-1', field: 'customfield_1', op: 'above', value: '30', needs: ['catering', 'room-setup', 'blockers'] },
      { id: 'event-2', field: 'customfield_3', op: 'changes', value: '', needs: ['catering', 'entertainment', 'room-setup'] },
      { id: 'event-3', field: 'customfield_2', op: 'changes', value: '', needs: ['room-setup'] },
      { id: 'rule-4', field: 'customfield_6', op: 'other', value: '', needs: ['asker'] },
      { id: 'rule-5', field: 'customfield_6', op: 'changes', value: '', needs: ['catering', 'room-setup', 'entertainment'] },
    ],
    message: '{person} wants to change {field} from {old} to {new} on {ticket}.',
    buttons: { yes: 'Confirm', no: 'Decline' },
  });
  w.addIssue('12', { customfield_1: '25', customfield_2: 'Garden Room' });
  await w.ok('ann', 'propose', { next: { customfield_1: '36' }, reason: 'Two more tables' }, '12');
  const logs = t.mock.method(console, 'log', () => {});
  const r = await whatIf(w, 'cat', { ticket: 'EVT-12', detail: 'Guests', value: '50' });
  assert.match(r.summary, /^⚠️ \*\*What it would need\*\*\n- \*\*Ticket:\*\* EVT-12\n- \*\*Change:\*\* Guests 25 → 50\n- \*\*Waits for:\*\* Catering and Room setup\n- \*\*Why:\*\* Guests goes above 30\n/);
  const line = logs.mock.calls.map((c) => c.arguments[0]).find((l) => l.startsWith('what-if on EVT-12:'));
  assert.equal(line, 'what-if on EVT-12: picked customfield_1; details customfield_1, customfield_3, customfield_2, customfield_4, customfield_5, customfield_6; rules event-1=customfield_1:above>catering/room-setup/blockers, event-2=customfield_3:changes>catering/entertainment/room-setup, event-3=customfield_2:changes>room-setup, rule-4=customfield_6:other>asker, rule-5=customfield_6:changes>catering/room-setup/entertainment; result wait needs catering/room-setup');
  assert.doesNotMatch(line, /25|50|Garden/, 'no values in the log');
});

test('the what-if reads the ticket\'s own project setup, never a project named in the chat or another set-up project', async () => {
  const w = evt();
  // OKC: an event-style setup with a Guests detail and no Guests rule. Its ticket is OKC-50.
  w.kvs.data.set('config:200', {
    version: 1,
    fields: [{ id: 'customfield_10040', name: 'Guests', icon: 'user', source: 'jira', type: 'number' }],
    teams: [{ id: 'checks', name: 'Checks', groupId: 'food', icon: 'user', color: 'blue' }],
    rules: [],
    message: 'm',
    buttons: { yes: 'Confirm', no: 'Decline' },
  });
  w.addIssue('50', { customfield_10040: 25 }, { key: 'OKC-50', project: '200' });
  await w.ok('ann', 'propose', { next: { customfield_10040: '36' }, reason: 'Two more tables' }, '12');
  for (const payload of [{}, { project: 'OKC' }, { project: '200' }, { context: { jira: { projectKey: 'OKC' } } }]) {
    const r = await whatIf(w, 'cat', { ticket: 'EVT-12', detail: 'Guests', value: '50', ...payload });
    assert.match(r.summary, /- \*\*Waits for:\*\* Catering and Room setup\n- \*\*Why:\*\* Guests goes above 30\n/, JSON.stringify(payload));
  }
  // OKC's own ticket reads OKC's setup: no Guests rule there, so the person asking confirms.
  const okc = await whatIf(w, 'cat', { ticket: 'OKC-50', detail: 'Guests', value: '50' });
  assert.match(okc.summary, /- \*\*Waits for:\*\* you\n- \*\*Why:\*\* no rule covers Guests, so the person asking confirms it/);
});
