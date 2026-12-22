import assert from 'node:assert/strict';
import test from 'node:test';
import { answerCall } from './resolver.js';
import { MAX_TICKETS, keysIn } from './confluence.js';
import { ready } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

const para = (...content) => ({ type: 'paragraph', content });
const words = (text) => ({ type: 'text', text });
const card = (url) => ({ type: 'inlineCard', attrs: { url } });
const doc = (...content) => ({ type: 'doc', version: 1, content });
const PAGE_URL = 'https://site.example/wiki/spaces/EV/pages/77/Event+plan';

/** A call from Confluence: the page comes from Confluence's context, not from the screen. */
const fromPage = async (w, user, pageId = '77') => answerCall(w.server(user).calls, 'pageStatus', { payload: {}, context: { accountId: user, extension: { content: { id: pageId } } } });
const fromMacro = async (w, user, target) => answerCall(w.server(user).calls, 'macroStatus', { payload: { target }, context: { accountId: user, extension: {} } });
const ok = (reply) => {
  if (!reply.ok) throw new Error(JSON.stringify(reply.error));
  return reply.data;
};

test('keys: only set-up projects, upper case, whole keys, and web addresses only on this site', () => {
  const adf = doc(
    para(words('See EVT-12, OPS-4, evt-9, XEVT-3, EVT-0, EVT-12 again and EVT-7.')),
    para(card('https://site.example/browse/EVT-20'), card('https://other.example/browse/EVT-21')),
    para({ type: 'text', text: 'the plan', marks: [{ type: 'link', attrs: { href: 'https://site.example/browse/EVT-22?focus=1' } }] }),
    { type: 'extension', attrs: { extensionKey: 'jira', parameters: { macroParams: { key: { value: 'EVT-23' } } } } },
  );
  assert.deepEqual(keysIn(adf, ['EVT'], 'https://site.example'), ['EVT-12', 'EVT-7', 'EVT-20', 'EVT-22', 'EVT-23']);
  assert.deepEqual(keysIn(adf, [], 'https://site.example'), []);
  assert.deepEqual(keysIn(null, ['EVT'], 'https://site.example'), []);
});

test('the byline lists linked tickets first, then keys in the page, each once', async () => {
  const w = ready();
  w.addIssue('2', { customfield_1: '10' });
  await w.ask(); // ticket 1 now waits on Catering and Rooms
  w.webLinks['1'] = [{ url: PAGE_URL, title: 'Event plan' }];
  w.pages['77'] = doc(para(words('Tickets: EVT-2 and EVT-1.')), para(card('https://site.example/browse/EVT-2')));
  const before = JSON.stringify([...w.kvs.data]);
  const writes = w.writes.length;

  const { rows, waiting } = ok(await fromPage(w, 'ann'));
  assert.deepEqual(rows.map((r) => [r.key, r.state]), [['EVT-1', 'waiting'], ['EVT-2', 'clear']]);
  assert.equal(waiting, 1);
  assert.deepEqual(rows[0].changes, [{ field: 'Guests', from: '25', to: '36' }]);
  assert.deepEqual(rows[0].left, [{ id: 'catering', label: 'Catering' }, { id: 'rooms', label: 'Rooms' }]);
  assert.equal(rows[0].url, 'https://site.example/browse/EVT-1');
  // It only reads.
  assert.equal(JSON.stringify([...w.kvs.data]), before);
  assert.equal(w.writes.length, writes);
});

test('a web link to another page, or to the same page number on another site, does not connect', async () => {
  const w = ready();
  await w.ask();
  w.webLinks['1'] = [{ url: 'https://site.example/wiki/spaces/EV/pages/78' }, { url: 'https://other.example/wiki/spaces/EV/pages/77' }];
  w.pages['77'] = doc(para(words('Nothing here.')));
  assert.deepEqual(ok(await fromPage(w, 'ann')), { rows: [], waiting: 0 });
});

test('the list stops at 10 tickets', async () => {
  const w = ready();
  const keys = [];
  for (let i = 2; i <= 14; i += 1) {
    w.addIssue(String(i));
    keys.push(`EVT-${i}`);
  }
  w.pages['77'] = doc(para(words(keys.join(' '))));
  const { rows } = ok(await fromPage(w, 'ann'));
  assert.equal(MAX_TICKETS, 10);
  assert.deepEqual(rows.map((r) => r.key), keys.slice(0, 10));
});

test('tickets the person cannot open are left out, with nothing about them', async () => {
  const w = ready();
  w.addIssue('2');
  w.addIssue('3');
  await w.ask();
  w.hidden['1'] = ['eve'];
  w.hidden['3'] = ['eve'];
  w.webLinks['1'] = [{ url: PAGE_URL }];
  w.pages['77'] = doc(para(words('EVT-1 EVT-3 EVT-2')));
  const eve = ok(await fromPage(w, 'eve'));
  assert.deepEqual(eve.rows.map((r) => r.key), ['EVT-2']);
  assert.equal(eve.waiting, 0);
  assert.doesNotMatch(JSON.stringify(eve), /EVT-1|EVT-3|Guests|Catering/);
  // Ann can see them all.
  assert.deepEqual(ok(await fromPage(w, 'ann')).rows.map((r) => r.key), ['EVT-1', 'EVT-3', 'EVT-2']);
});

test('a page the person cannot open shows nothing', async () => {
  const w = ready();
  w.pages['77'] = doc(para(words('EVT-1')));
  w.hiddenPages['77'] = ['eve'];
  assert.equal((await fromPage(w, 'eve')).error.code, 'not-found');
  assert.equal((await fromPage(w, 'eve', '../77')).error.code, 'not-found');
});

test('All clear: connected tickets with nothing waiting, or no tickets at all', async () => {
  const w = ready();
  w.pages['77'] = doc(para(words('Guests are on EVT-1.')));
  const one = ok(await fromPage(w, 'ann'));
  assert.deepEqual([one.waiting, one.rows.map((r) => [r.key, r.state, r.changes, r.left])], [0, [['EVT-1', 'clear', [], []]]]);
  w.pages['77'] = doc(para(words('No tickets here.')));
  assert.deepEqual(ok(await fromPage(w, 'ann')), { rows: [], waiting: 0 });
});

test('keys of projects that are not set up are ignored and never looked up', async () => {
  const w = ready();
  w.pages['77'] = doc(para(words('OPS-1 and REL-2 and EVT-1')));
  const { rows } = ok(await fromPage(w, 'ann'));
  assert.deepEqual(rows.map((r) => r.key), ['EVT-1']);
  assert.equal(w.calls.some((c) => /OPS-1|REL-2/.test(c.path)), false);
  // A project with no watched details is not set up either.
  w.kvs.data.set('config:100', { ...w.config(), fields: [] });
  assert.deepEqual(ok(await fromPage(w, 'ann')), { rows: [], waiting: 0 });
});

test('a declined change shows the team that said no', async () => {
  const w = ready();
  await w.ask();
  await w.ok('cat', 'answer', { teamId: 'catering', yes: false, reason: 'No more tables' });
  w.pages['77'] = doc(para(words('EVT-1')));
  const [row] = ok(await fromPage(w, 'ann')).rows;
  assert.deepEqual([row.state, row.left, row.changes], ['declined', [{ id: 'catering', label: 'Catering' }], [{ field: 'Guests', from: '25', to: '36' }]]);
});

test('the macro shows one ticket, or what is open in a project', async () => {
  const w = ready();
  w.addIssue('2');
  await w.ask();
  assert.deepEqual(ok(await fromMacro(w, 'ann', 'evt-1')).rows.map((r) => [r.key, r.state]), [['EVT-1', 'waiting']]);
  assert.deepEqual(ok(await fromMacro(w, 'ann', 'EVT-2')).rows.map((r) => [r.key, r.state]), [['EVT-2', 'clear']]);
  const project = ok(await fromMacro(w, 'ann', ' EVT '));
  assert.deepEqual([project.waiting, project.rows.map((r) => r.key)], [1, ['EVT-1']]);
  for (const bad of ['OPS', 'OPS-1', '', 'EVT-1; drop', null]) assert.equal((await fromMacro(w, 'ann', bad)).error.code, 'not-found', String(bad));
  w.hidden['1'] = ['eve'];
  assert.equal((await fromMacro(w, 'eve', 'EVT-1')).error.code, 'not-found');
  assert.deepEqual(ok(await fromMacro(w, 'eve', 'EVT')), { rows: [], waiting: 0 });
});

test('someone not signed in gets nothing', async () => {
  const w = ready();
  w.pages['77'] = doc(para(words('EVT-1')));
  assert.equal((await fromPage(w, undefined)).error.code, 'no-permission');
  assert.equal((await fromMacro(w, undefined, 'EVT-1')).error.code, 'no-permission');
});
