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
  assert.deepEqual((await started(fresh, 'adam')).data, { setUp: [], others: [{ id: '100', key: 'EVT', name: 'Events' }], from: null, demo: null });
});

test('Get started: nobody signed in gets nothing', async () => {
  const w = ready();
  const r = await w.call(undefined, 'getStarted', {}, null);
  assert.deepEqual([r.ok, r.error.code], [false, 'no-permission']);
});

test('progress: each step from what is really saved, for the project on screen or one named on Get started', async () => {
  const w = world();
  const progress = async (user) => (await w.ok(user, 'getProgress', {}, null));
  const none = { project: false, details: false, teams: false, rules: false, try: false };
  assert.deepEqual(await progress('adam'), { steps: { open: false, template: false, groups: false, try: false, rovo: false }, done: 0, total: 5, walk: none });
  await w.ok('adam', 'addSamples', { template: 'event' }, null);
  // The samples bring a setup and a template, and History rows that were made up with them. Those are not a try.
  assert.deepEqual((await progress('adam')).steps, { open: true, template: true, groups: false, try: false, rovo: false });
  // Get started's own five: the template teams have no Jira group yet, and a sample is not a try.
  assert.deepEqual((await progress('adam')).walk, { project: true, details: true, teams: false, rules: true, try: false });
  assert.ok(w.keys('history:100:').length > 0);

  const r = ready();
  await r.ask('29'); // inside the rules: saved right away, by a real person
  const named = await answerCall(r.server('ann').calls, 'getProgress', { payload: { projectKey: 'EVT' }, context: { accountId: 'ann', extension: {} } });
  assert.deepEqual(named.data, { steps: { open: true, template: false, groups: true, try: true, rovo: false }, done: 3, total: 5, walk: { project: true, details: true, teams: true, rules: true, try: true } });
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

test('Get started opens on the project page it was opened from, while the person can still see it', async () => {
  const w = ready();
  w.moreProjects.push({ id: '200', key: 'WEB', name: 'Web shop' });
  assert.equal((await started(w, 'jo')).data.from, null, 'not opened from a project');
  // Open Get started on EVT's project page.
  assert.deepEqual(await w.ok('jo', 'startFrom', {}, null), { noted: true });
  assert.equal((await started(w, 'jo')).data.from, 'EVT');
  assert.equal((await started(w, 'ann')).data.from, null, 'only for the person who pressed it');
  // A project the person can no longer see is not opened.
  w.kvs.data.set('came-from:jo', { projectId: '200' });
  assert.equal((await started(w, 'jo')).data.from, 'WEB');
  w.moreProjects[0].hiddenFrom = ['jo'];
  assert.equal((await started(w, 'jo')).data.from, null);
});

test('a set-up project that is gone, such as one in the trash, is left out without asking Jira again or logging an error', async (t) => {
  const w = ready();
  w.kvs.data.set('config:10206', JSON.parse(JSON.stringify(CONFIG)));
  const errors = t.mock.method(console, 'error', () => {});
  w.calls.length = 0;
  const { data } = await started(w, 'adam');
  assert.deepEqual(data.setUp.map((p) => p.key), ['EVT']);
  assert.ok(!w.calls.some((c) => /\/project\/10206/.test(c.path)), 'the full project list already says it is gone');
  assert.equal(errors.mock.callCount(), 0);
  // With more projects than one list holds, it is asked for once, quietly.
  const { createJira } = await import('./jira.js');
  const quiet = createJira({ request: async () => ({ ok: false, status: 404, text: async () => '{"errorMessages":["No project could be found"]}' }), typeId: 'x' });
  assert.equal(await quiet.findProject('10206'), null);
  assert.equal(errors.mock.callCount(), 0);
});

// ---- the demo project ---------------------------------------------------------------------------------------------

const demoCall = (w, user, name, payload = {}) => answerCall(w.server(user).calls, name, { payload, context: { accountId: user, extension: {} } });

test('demo: a Jira admin makes one demo project, as themselves, with a template and sample tickets; real projects stay untouched', async () => {
  const w = ready();
  const before = JSON.stringify(w.config());
  const made = await demoCall(w, 'jo', 'makeDemo', { template: 'event' });
  assert.deepEqual(made.data, { demo: { key: 'OKDEMO', name: 'Ok to Change demo', ready: true } });
  const project = w.moreProjects.find((p) => p.key === 'OKDEMO');
  assert.deepEqual(
    { ...project.made, description: undefined },
    { key: 'OKDEMO', name: 'Ok to Change demo', description: undefined, leadAccountId: 'jo', assigneeType: 'UNASSIGNED', projectTypeKey: 'business', projectTemplateKey: 'com.atlassian.jira-core-project-templates:jira-core-simplified-project-management' },
  );
  assert.ok(w.calls.some((c) => c.method === 'POST' && c.path === '/rest/api/3/project' && c.who === 'user'), 'made as the person');
  assert.deepEqual(w.kvs.data.get('demo-project'), { projectId: project.id, key: 'OKDEMO' });
  assert.ok(w.kvs.data.get(`config:${project.id}`).fields.length > 0, 'the template setup');
  assert.ok(w.keys(`samples:${project.id}:`).length > 0, 'and its sample tickets');
  assert.equal(JSON.stringify(w.config()), before, 'EVT is untouched');
  // Get started shows the demo on its own, and never offers it as a project to set up.
  const started = (await demoCall(w, 'jo', 'getStarted')).data;
  assert.deepEqual(started.demo, { key: 'OKDEMO', name: 'Ok to Change demo', ready: true });
  assert.ok(![...started.setUp, ...started.others].some((p) => p.key === 'OKDEMO'));
  assert.equal((await demoCall(w, 'jo', 'makeDemo', { template: 'event' })).error.code, 'demo-ready');
});

test('demo: only a Jira admin, a known template, and the next free key when OKDEMO is taken', async () => {
  const w = ready();
  assert.equal((await demoCall(w, 'adam', 'makeDemo', { template: 'event' })).error.code, 'no-permission', 'a project admin may not make a project');
  assert.equal((await demoCall(w, 'jo', 'makeDemo', { template: 'gardening' })).error.code, 'not-found');
  assert.deepEqual([w.moreProjects.length, w.kvs.data.get('demo-project')], [0, undefined]);
  w.moreProjects.push({ id: '200', key: 'OKDEMO', name: 'Somebody else' });
  const made = await demoCall(w, 'jo', 'makeDemo', { template: 'release' });
  assert.deepEqual(made.data.demo, { key: 'OKDEMO2', name: 'Ok to Change demo 2', ready: true });
});

test('demo: Remove takes its tickets and setup away and keeps the empty project, which the next demo uses again', async () => {
  const w = ready();
  await demoCall(w, 'jo', 'makeDemo', { template: 'event' });
  const { projectId } = w.kvs.data.get('demo-project');
  assert.equal((await demoCall(w, 'adam', 'removeDemo')).error.code, 'no-permission');
  const removed = await demoCall(w, 'jo', 'removeDemo');
  assert.deepEqual(removed.data.demo, { key: 'OKDEMO', name: 'Ok to Change demo', ready: false });
  assert.deepEqual([w.keys(`samples:${projectId}:`).length, w.kvs.data.get(`config:${projectId}`).fields], [0, []]);
  assert.equal((await demoCall(w, 'jo', 'getStarted')).data.demo.ready, false);
  const posts = () => w.calls.filter((c) => c.method === 'POST' && c.path === '/rest/api/3/project').length;
  const again = await demoCall(w, 'jo', 'makeDemo', { template: 'itsm' });
  assert.deepEqual([again.data.demo.key, posts()], ['OKDEMO', 1], 'the same project, not a second one');
});

test('the Get started setup calls take a project key, and still check the person\'s own rights', async () => {
  const w = ready();
  const named = (user, name, payload) => answerCall(w.server(user).calls, name, { payload: { projectKey: 'EVT', ...payload }, context: { accountId: user, extension: {} } });
  const rules = await named('adam', 'getRules');
  assert.equal(rules.data.config.fields.length, 3);
  assert.ok((await named('adam', 'listFields')).data.length > 0);
  assert.equal((await named('ann', 'saveRules', { config: rules.data.config })).error.code, 'not-admin');
  assert.equal((await named('adam', 'saveRules', { config: rules.data.config })).ok, true);
});
