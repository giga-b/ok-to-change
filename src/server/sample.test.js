import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG, ready, world } from './testkit.js';

const PROPERTY = 'ok-to-change-sample';
const find = (w, summary) => [...w.issues.values()].find((i) => i.summary === summary);
/** The main sample ticket: the one with a blocker, no waiting change, and both past answers. */
const mainId = (w) => w.keys('sample:').map((k) => [k.slice(7), w.kvs.data.get(k)]).find(([, s]) => s.main)[0];
test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

for (const template of ['event', 'release']) {
  test(`${template}: three tickets, four history rows and one waiting change, no emails`, async () => {
    const w = world();
    w.jiraAdmins.push('adam');
    assert.equal(await w.code('ann', 'addSamples', { template }, null), 'not-admin');
    assert.equal(await w.code('adam', 'addSamples', { template: 'constructor' }, null), 'not-found');
    assert.deepEqual(await w.ok('adam', 'addSamples', { template }, null), { added: 3, notes: [] });
    assert.equal(w.issues.size, 6);
    assert.ok([...w.issues.values()].every((i) => i.properties[PROPERTY]));
    const { rows } = await w.ok('ann', 'getOverview', {}, null);
    assert.deepEqual(rows.map((r) => r.state), ['waiting']);
    const history = (await w.ok('ann', 'getHistory', {}, null)).rows;
    assert.equal(history.length, 4);
    // Sample teams have no Jira group and samples never send email, so nothing says an email failed.
    assert.ok(!history.some((r) => r.steps.some((s) => s.code === 'mailFailed')));
    assert.equal(w.config().rules.length, template === 'event' ? 4 : 2);
    assert.equal(w.synced.length, 1);
    assert.equal(await w.code('adam', 'addSamples', { template }, null), 'already');
    assert.equal(w.mails.length, 0);
  });
}

test('"as" lets one person play every part, on a sample only', async () => {
  const w = world();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  const id = mainId(w);
  const { fieldIds } = w.kvs.data.get(`sample:${id}`);
  const asked = await w.ok('ann', 'propose', { next: { [fieldIds.guests]: '36' } }, id);
  assert.equal(asked.sample, true);
  assert.ok(asked.people.length >= 3);
  assert.deepEqual(asked.waiting.mailFailed, []);
  assert.equal(w.mails.length, 0);
  assert.equal(await w.code('ann', 'answer', { teamId: 'catering', yes: true }, id), 'not-member');
  assert.deepEqual((await w.ok('ann', 'getTicket', { as: 'catering' }, id)).me.canAnswer, ['catering']);
  await w.ok('ann', 'answer', { teamId: 'catering', yes: true, as: 'catering' }, id);
  assert.equal(await w.code('ann', 'answer', { teamId: 'room-setup', yes: true, as: 'catering' }, id), 'not-member');
  const half = await w.ok('ann', 'answer', { teamId: 'room-setup', yes: true, as: 'room-setup' }, id);
  assert.deepEqual(half.waiting.left, ['blockers']);
  const done = await w.ok('ann', 'sampleFinishBlocker', {}, id);
  assert.equal(done.saved.kind, 'confirmed');
  assert.equal(w.issues.get(id).fields[fieldIds.guests], '36');
});

test('a ticket that only carries the mark is not a sample', async () => {
  const w = ready();
  w.issues.get('1').properties[PROPERTY] = { v: 1 }; // anyone who can edit a ticket can add this
  w.config().teams[0].sampleName = 'Mia';
  await w.ask();
  const real = await w.ok('eve', 'getTicket', { as: 'catering' });
  assert.equal(real.sample, false);
  // A sample person's name never reaches a real ticket's panel, nor the Overview.
  assert.ok(real.config.teams.every((t) => !('sampleName' in t)));
  const { rows } = await w.ok('ann', 'getOverview', {}, null);
  assert.ok(rows.length > 0 && rows.every((r) => r.teams.every((t) => !('sampleName' in t))));
  assert.equal(JSON.stringify(real).includes('Mia'), false);
  assert.equal(await w.code('eve', 'answer', { teamId: 'catering', yes: true, as: 'catering' }), 'not-member');
  for (const call of ['sampleFinishBlocker', 'sampleChangeOutside']) assert.equal(await w.code('ann', call), 'not-sample');
});

test('changed outside the app: flagged, then put back', async () => {
  const w = world();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  const id = mainId(w);
  const { room } = w.kvs.data.get(`sample:${id}`).fieldIds;
  const before = w.issues.get(id).fields[room];
  const view = await w.ok('ann', 'sampleChangeOutside', {}, id);
  assert.equal(view.outside.changes[0].from, before);
  assert.notEqual(w.issues.get(id).fields[room], before);
  assert.equal(await w.code('ann', 'sampleChangeOutside', {}, id), 'same');
  const back = await w.ok('ann', 'putBack', {}, id);
  assert.equal(back.outside, null);
  assert.equal(w.issues.get(id).fields[room], before);
});

test('remove deletes only samples', async () => {
  const w = ready();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  w.addIssue('2', {}, { properties: { [PROPERTY]: { v: 1 } } }); // marked by somebody, not on our list
  const listed = w.addIssue('3', {}); // on our list, but without the mark
  w.kvs.data.set('samples:100:3', { issueId: '3' });
  w.kvs.data.set('sample:3', { template: 'event', role: 'ticket' });
  await w.ask();
  // Overview shows Remove samples only to an admin, and the server refuses everyone else.
  assert.equal((await w.ok('ann', 'getOverview', {}, null)).canRemoveSamples, false);
  assert.equal((await w.ok('adam', 'getOverview', {}, null)).canRemoveSamples, true);
  assert.equal(await w.code('ann', 'removeSamples', {}, null), 'not-admin');
  assert.deepEqual(await w.ok('adam', 'removeSamples', {}, null), { removed: 3 });
  assert.equal((await w.ok('adam', 'getOverview', {}, null)).canRemoveSamples, false);
  assert.deepEqual([...w.issues.keys()].sort(), ['1', '2', listed.id]);
  for (const start of ['sample:', 'samples:']) assert.deepEqual(w.keys(start), []);
  // The real waiting change and the real rules are still there.
  assert.deepEqual((await w.ok('ann', 'getOverview', {}, null)).rows.map((r) => r.issue.id), ['1']);
  assert.ok(CONFIG.rules.every((r) => w.config().rules.some((x) => x.id === r.id)));
  assert.equal((await w.ok('ann', 'getHistory', {}, null)).rows.length, 1);
});

test('an add that stopped half way can be cleaned up', async () => {
  const w = world();
  w.intercept = (who, method, path) => { if (path.endsWith('/issueLink') && w.issues.size >= 5) throw new Error('network'); };
  assert.equal(await w.code('adam', 'addSamples', { template: 'event' }, null), 'jira-failed');
  w.intercept = null;
  assert.ok(w.issues.size > 0);
  await w.ok('adam', 'removeSamples', {}, null);
  assert.equal(w.issues.size, 0);
  assert.equal((await w.ok('adam', 'addSamples', { template: 'event' }, null)).added, 3);
  assert.ok(find(w, [...w.issues.values()][0].summary));
});

test('a sample opened by its key, as the page does, is still a sample', async () => {
  const w = world();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  const id = mainId(w);
  assert.equal((await w.ok('ann', 'getTicket', { issueId: w.issues.get(id).key }, null)).sample, true);
  assert.equal((await w.ok('ann', 'getTicket', { issueId: id }, null)).sample, true);
});

test('the sample ticket panel says who may remove the samples, and an admin can remove them from there', async () => {
  const w = world();
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  const id = mainId(w);
  w.addIssue('1');
  assert.equal((await w.ok('adam', 'getTicket', {}, id)).canRemoveSamples, true);
  assert.equal((await w.ok('ann', 'getTicket', {}, id)).canRemoveSamples, false);
  w.calls = [];
  assert.equal((await w.ok('adam', 'getTicket', {}, '1')).canRemoveSamples, false);
  assert.ok(!w.calls.some((c) => c.path.includes('mypermissions') && c.path.includes('ADMINISTER_PROJECTS')), 'a real ticket does not ask');
  // From the panel, as from the page: only an admin, and the ticket on screen is deleted with the rest.
  assert.equal(await w.code('ann', 'removeSamples', {}, id), 'not-admin');
  assert.deepEqual(await w.ok('adam', 'removeSamples', {}, id), { removed: 3 });
  assert.equal(w.issues.has(id), false);
  assert.deepEqual([[...w.issues.keys()], w.keys('sample:')], [['1'], []]);
});

test('sample history is chained, and still checks out after the samples are removed', async () => {
  const w = world();
  w.jiraAdmins.push('adam');
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  assert.deepEqual(await w.ok('ann', 'verifyHistory', {}, null), { ok: true, checked: 3, unchained: 0, capped: false, brokenAt: null });
  await w.ok('adam', 'removeSamples', {}, null);
  // Removing samples deletes the tickets, never their history, so the record stays whole.
  assert.equal(w.keys('history:100:').length, 3); // the fourth row on screen is the waiting change
  assert.deepEqual(await w.ok('ann', 'verifyHistory', {}, null), { ok: true, checked: 3, unchained: 0, capped: false, brokenAt: null });
});
