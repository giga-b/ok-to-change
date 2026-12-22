import assert from 'node:assert/strict';
import test from 'node:test';
import { answerCall } from './resolver.js';
import { CONFIG, ready, world } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

const started = (w, user) => w.call(user, 'getStarted', {}, null);

test('Get started: set-up projects with their counts, and the projects still to pick', async () => {
  const w = ready();
  w.moreProjects.push({ id: '200', key: 'WEB', name: 'Web shop' }, { id: '300', key: 'ITS', name: 'IT help' });
  const { ok, data } = await started(w, 'adam');
  assert.equal(ok, true);
  assert.deepEqual(data.setUp, [{ id: '100', key: 'EVT', name: 'Events', details: 3, rules: 3, teams: 3, noGroup: 0 }]);
  assert.deepEqual(data.others, [{ id: '200', key: 'WEB', name: 'Web shop' }, { id: '300', key: 'ITS', name: 'IT help' }]);
});

test('Get started: a project the person cannot see is never listed, set up or not', async () => {
  const w = ready();
  w.moreProjects.push({ id: '200', key: 'WEB', name: 'Web shop', hiddenFrom: ['eve'] });
  w.kvs.data.set('config:200', JSON.parse(JSON.stringify(CONFIG)));
  const eve = (await started(w, 'eve')).data;
  assert.deepEqual(eve.setUp.map((p) => p.key), ['EVT']);
  assert.deepEqual(eve.others, []);
  const adam = (await started(w, 'adam')).data;
  assert.deepEqual(adam.setUp.map((p) => p.key), ['EVT', 'WEB']);
  // Read as the person, every time.
  assert.ok(w.calls.filter((c) => c.path.includes('/project')).every((c) => c.who === 'user'));
});

test('Get started: a team with no Jira group is counted, and a new site lists only projects to pick', async () => {
  const w = ready();
  const config = w.config();
  w.kvs.data.set('config:100', { ...config, teams: [...config.teams, { id: 'music', name: 'Music', groupId: null, icon: 'music', color: 'purple' }] });
  assert.equal((await started(w, 'adam')).data.setUp[0].noGroup, 1);
  const fresh = world();
  assert.deepEqual((await started(fresh, 'adam')).data, { setUp: [], others: [{ id: '100', key: 'EVT', name: 'Events' }] });
});

test('Get started: nobody signed in gets nothing', async () => {
  const w = ready();
  const r = await w.call(undefined, 'getStarted', {}, null);
  assert.deepEqual([r.ok, r.error.code], [false, 'no-permission']);
});

test('progress: each step from what is really saved, for the project on screen or one named on Get started', async () => {
  const w = world();
  const progress = async (user) => (await w.ok(user, 'getProgress', {}, null));
  assert.deepEqual(await progress('adam'), { steps: { open: false, template: false, groups: false, try: false, rovo: false }, done: 0, total: 5 });
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  // The samples bring a setup and a template, and History rows that were made up with them. Those are not a try.
  assert.deepEqual((await progress('adam')).steps, { open: true, template: true, groups: false, try: false, rovo: false });
  assert.ok(w.keys('history:100:').length > 0);

  const r = ready();
  await r.ask('29'); // inside the rules: saved right away, by a real person
  const named = await answerCall(r.server('ann').calls, 'getProgress', { payload: { projectKey: 'EVT' }, context: { accountId: 'ann', extension: {} } });
  assert.deepEqual(named.data, { steps: { open: true, template: false, groups: true, try: true, rovo: false }, done: 3, total: 5 });
  await r.server('ann').noteRovo('ann');
  assert.equal((await r.ok('ann', 'getProgress', {}, null)).steps.rovo, true, 'Ann has used Rovo');
  assert.equal((await r.ok('cat', 'getProgress', {}, null)).steps.rovo, false, 'Cat has not');
  assert.deepEqual(r.keys('rovo-used:'), ['rovo-used:ann']);
});

test('progress: a project the person cannot see is not found, and nobody signed in gets nothing', async () => {
  const w = ready();
  w.moreProjects.push({ id: '200', key: 'WEB', name: 'Web shop', hiddenFrom: ['eve'] });
  const ask = (accountId) => answerCall(w.server(accountId).calls, 'getProgress', { payload: { projectKey: 'WEB' }, context: { accountId, extension: {} } });
  assert.equal((await ask('eve')).error.code, 'not-found');
  assert.equal((await ask('ann')).ok, true);
  assert.equal((await ask(undefined)).error.code, 'no-permission');
});

test('startLink: the Get started address from the app\'s own ids, only for a Jira admin', async () => {
  const w = ready();
  assert.deepEqual((await w.call('jo', 'startLink', {}, null)).data, { url: '/jira/settings/apps/get-started/app/env' });
  for (const user of ['adam', 'ann', 'eve']) assert.deepEqual((await w.call(user, 'startLink', {}, null)).data, { url: null }, `${user} is not a Jira admin`);
  const { startUrl } = await import('./resolver.js');
  assert.equal(startUrl(null), null, 'no ids, no link');
  assert.equal(startUrl({ appId: 'a1' }), null);
});
