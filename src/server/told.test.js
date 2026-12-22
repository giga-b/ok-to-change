// The person asking hears how their change goes: a team's confirm, a decline, and the save. Never on a sample, never
// about their own answer, and never twice for one step.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ready, world } from './testkit.js';

const G = 'customfield_1';
const yes = (teamId) => ({ teamId, yes: true });
const toAnn = (w) => w.mails.filter((m) => m.to.users?.[0]?.accountId === 'ann');
const looks = (m) => [m.subject, m.textBody];

test('a confirm with others to go, then the last confirm: two emails to the asker, each with the button', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  assert.deepEqual(toAnn(w).map(looks), [['EVT-1: Catering confirmed your change to Guests', 'Cat Cook confirmed for Catering. Still waiting for: Rooms.']]);
  assert.match(toAnn(w)[0].htmlBody, /<a href="[^"]+">Open the ticket<\/a>/);
  await w.ok('rob', 'answer', yes('rooms'));
  assert.equal(w.guests(), '36');
  assert.deepEqual(looks(toAnn(w).at(-1)), ['EVT-1: your change to Guests is done', 'Everyone confirmed. Guests is now 36.']);
  assert.match(toAnn(w).at(-1).htmlBody, /Open the ticket/);
  assert.equal(toAnn(w).length, 2);
});

test('a decline tells the asker who, for which team, and the note', async () => {
  const w = ready();
  await w.ask();
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: false, reason: 'Hall is full' });
  assert.deepEqual(toAnn(w).map(looks), [['EVT-1: your change to Guests was declined', 'Rob Rooms declined for Rooms: "Hall is full". The change was not made.']]);
  assert.match(toAnn(w)[0].htmlBody, /Open the ticket/);
});

test('a step already told is not told again', async () => {
  const w = ready();
  const view = await w.ask();
  w.kvs.data.set(`told:${view.waiting.id}:declined`, { claimId: 'earlier run' });
  await w.ok('rob', 'answer', { teamId: 'rooms', yes: false, reason: 'Full' });
  assert.deepEqual(toAnn(w), []);
});

test('no email about your own answer: the asker confirming as "The person asking"', async () => {
  const w = ready();
  w.config().rules.unshift({ id: 'r0', field: G, op: 'above', value: '30', needs: ['catering', 'asker'] });
  w.config().rules = w.config().rules.filter((r) => r.id !== 'r1');
  await w.ask();
  await w.ok('cat', 'answer', yes('catering'));
  assert.deepEqual(toAnn(w).map((m) => m.textBody), ['Cat Cook confirmed for Catering. Still waiting for: you.']);
  await w.ok('ann', 'answer', yes('asker'));
  assert.equal(w.guests(), '36');
  assert.equal(toAnn(w).length, 1, 'the asker made the last confirm, so no "done" email');
});

test('a sample change never emails anyone', async () => {
  const w = world();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  const id = w.keys('sample:').map((k) => [k.slice(7), w.kvs.data.get(k)]).find(([, s]) => s.main)[0];
  const { fieldIds } = w.kvs.data.get(`sample:${id}`);
  await w.ok('ann', 'propose', { next: { [fieldIds.guests]: '36' } }, id);
  await w.ok('ann', 'answer', { teamId: 'catering', yes: true, as: 'catering' }, id);
  await w.ok('ann', 'answer', { teamId: 'room-setup', yes: false, reason: 'No', as: 'room-setup' }, id);
  assert.equal(w.mails.length, 0);
  assert.deepEqual(w.keys('told:'), []);
});
