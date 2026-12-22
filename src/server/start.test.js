import assert from 'node:assert/strict';
import test from 'node:test';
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
