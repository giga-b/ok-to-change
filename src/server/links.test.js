import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorFor, findLinks, findValue, MAX_ITEMS, quoteAround } from './links.js';

const T = (text) => ({ type: 'text', text });
const P = (...c) => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? T(x) : x)) });
const H = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [T(text)] });
const doc = (...content) => ({ type: 'doc', version: 1, content });
const card = (url) => ({ type: 'inlineCard', attrs: { url } });
const jira = (parameters) => ({ type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'jira', parameters } });
const macro = (macroParams) => jira({ macroParams: Object.fromEntries(Object.entries(macroParams).map(([k, value]) => [k, { value }])) });

const fields = [{ id: 'guests', name: 'Guests' }];
const values = { guests: '25' };
const SITE = 'https://x.atlassian.net';
const link = (id, title = `Page ${id}`) => ({ url: `${SITE}/wiki/spaces/EV/pages/${id}/Page`, title });

function fakeApi({ pages = {}, remote = [], linked = [], issues = {}, own = { id: '1', key: 'EVT-12', title: 'Dinner' } } = {}) {
  return {
    async getIssue(id) {
      if (String(id) === String(own.id)) return own;
      return issues[id] ?? null;
    },
    async getSite() { return SITE; },
    async getRemoteLinks() { return remote; },
    async getLinkedIssues() { return linked; },
    async getPage(id) {
      const p = pages[id];
      if (p instanceof Error) throw p;
      return p ?? null;
    },
  };
}
const run = (api, v = values, f = fields) => findLinks({ api, issueId: '1', values: v, fields: f });

test('a link to another site never shows one of our pages', async () => {
  const pages = { 123: { title: 'Budget', adf: doc(P('25 guests')) } };
  const at = async (url) => (await run(fakeApi({ pages, remote: [{ url, title: 'x' }] }))).length;
  assert.equal(await at(`${SITE}/wiki/spaces/EV/pages/123/Budget`), 1);
  assert.equal(await at('https://evil.example/pages/123'), 0);
  assert.equal(await at('https://x.atlassian.net.evil.example/wiki/pages/123'), 0);
  assert.equal(await at('javascript:alert(1)/pages/123'), 0);
});

test('number matching is whole number only', () => {
  const hit = (text, v = '25') => findValue(text, v) !== null;
  assert.ok(hit('25 guests'));
  assert.ok(hit('Guests: 25.'));
  assert.ok(hit('for 25, then 30'));
  assert.ok(hit('(25)'));
  assert.ok(!hit('125 guests'));
  assert.ok(!hit('in 2025'));
  assert.ok(!hit('size 2.5'));
  assert.ok(!hit('2.25 cm'));
  assert.ok(!hit('25.5 kg'));
  assert.ok(!hit('25,000 people'));
  assert.ok(!hit('250'));
  assert.ok(!hit('25th'));
  assert.ok(hit('2.5 hours', '2.5'));
  assert.ok(!hit('12.5 hours', '2.5'));
  assert.ok(hit('goes live Jan 12 at noon', 'Jan 12'));
  assert.ok(hit('goes live JAN  12', 'Jan 12'));
  assert.ok(!hit('goes live Jan 125', 'Jan 12'));
});

test('quote is the short sentence and never above 80 characters', () => {
  const t = 'Intro here. Please prepare the menu for 25 guests. Thanks.';
  const m = findValue(t, '25');
  assert.equal(quoteAround(t, m.index, m.length), 'Please prepare the menu for 25 guests.');
  const long = `${'word '.repeat(30)}we expect 25 guests tonight ${'more '.repeat(30)}`;
  const n = findValue(long, '25');
  const q = quoteAround(long, n.index, n.length);
  assert.ok(q.length <= 80, q.length);
  assert.ok(q.includes('25'));
});

test('anchors: spaces become hyphens, case kept, risky headings get none', () => {
  assert.equal(anchorFor('Spring events'), 'Spring-events');
  assert.equal(anchorFor('Key Dates 2026'), 'Key-Dates-2026');
  assert.equal(anchorFor('Pre-launch plan'), 'Pre-launch-plan');
  for (const h of ['Q&A', 'Dates: final', 'Cost (EUR)', "What's next", 'Two  spaces', ' lead', 'Café', 'A - B', '']) {
    assert.equal(anchorFor(h), null, h);
  }
  assert.equal(anchorFor('Notes', ['Notes', 'Notes']), null);
});

test('typed value: not automatic, with quote, heading and anchor', async () => {
  const api = fakeApi({
    remote: [link('100', 'Dinner order sheet')],
    pages: { 100: { id: '100', title: 'Dinner order sheet', adf: doc(H('Menu'), P('Three courses.'), H('Final numbers'), P('Please prepare the menu for 25 guests.')) } },
  });
  const [x] = await run(api);
  assert.deepEqual(x, {
    kind: 'page', title: 'Dinner order sheet', heading: 'Final numbers', field: 'guests', auto: false,
    url: `${SITE}/wiki/spaces/EV/pages/100/Page#Final-numbers`, quote: 'Please prepare the menu for 25 guests.',
  });
});

test('heading with punctuation: heading is kept, anchor is dropped', async () => {
  const api = fakeApi({
    remote: [link('101')],
    pages: { 101: { id: '101', title: 'Run', adf: doc(H('Q&A: arrivals'), P('25 guests seated by 18:15.')) } },
  });
  const [x] = await run(api);
  assert.equal(x.heading, 'Q&A: arrivals');
  assert.equal(x.url, `${SITE}/wiki/spaces/EV/pages/101/Page`);
  assert.equal(x.auto, false);
});

test('duplicate headings get no anchor', async () => {
  const api = fakeApi({
    remote: [link('102')],
    pages: { 102: { id: '102', title: 'T', adf: doc(H('Notes'), P('a'), H('Notes'), P('25 guests')) } },
  });
  const [x] = await run(api);
  assert.equal(x.heading, 'Notes');
  assert.ok(!x.url.includes('#'));
});

test('only a Jira table with a column for the detail is automatic', async () => {
  const api = fakeApi({
    remote: [link('200'), link('201'), link('202'), link('203'), link('204')],
    pages: {
      200: { id: '200', title: 'Calendar', adf: doc(H('Spring events'), macro({ key: 'EVT-12', columnIds: 'issuekey,guests' })) },
      201: { id: '201', title: 'Smart', adf: doc(H('This week'), P('See ', card(`${SITE}/browse/EVT-12`))) },
      202: { id: '202', title: 'Table', adf: doc(H('Open'), macro({ jqlQuery: 'issue = EVT-12', columns: 'key;summary;Guests' })) },
      203: { id: '203', title: 'Other ticket', adf: doc(H('X'), macro({ key: 'EVT-120', columns: 'Guests' }), P('See ', card(`${SITE}/browse/EVT-123`))) },
      204: { id: '204', title: 'No columns', adf: doc(H('Y'), macro({ key: 'EVT-12' })) },
    },
  });
  const r = await run(api);
  const by = Object.fromEntries(r.map((i) => [i.title, i]));
  assert.equal(by.Calendar.auto, true);
  assert.equal(by.Calendar.url, `${SITE}/wiki/spaces/EV/pages/200/Page#Spring-events`);
  assert.equal(by.Calendar.quote, null);
  // a smart link shows the title and status only, and a table without stated columns proves nothing
  assert.equal(by.Smart.auto, false);
  assert.equal(by['No columns'].auto, false);
  assert.equal(by.Table.auto, true);
  // a macro for a different ticket (even one that starts the same) proves nothing
  assert.equal(by['Other ticket'].auto, false);
  assert.equal(by['Other ticket'].quote, null);
});

test('macro whose columns leave the field out is not automatic', async () => {
  const api = fakeApi({
    remote: [link('210')],
    pages: { 210: { id: '210', title: 'Table', adf: doc(H('Open'), macro({ jqlQuery: 'key = EVT-12', columns: 'key;summary;status' })) } },
  });
  const [x] = await run(api);
  assert.equal(x.auto, false);
  assert.equal(x.quote, null);
});

test('live macro and the old value typed in as well: not automatic', async () => {
  const api = fakeApi({
    remote: [link('300')],
    pages: { 300: { id: '300', title: 'Both', adf: doc(H('Numbers'), macro({ key: 'EVT-12', columns: 'Guests' }), H('Notes'), P('Guests: 25 (typed in by hand).')) } },
  });
  const r = await run(api);
  assert.equal(r.length, 1);
  assert.equal(r[0].auto, false);
  assert.equal(r[0].heading, 'Notes');
  assert.match(r[0].quote, /25/);
});

test('typed value in a table row keeps the field name beside the number', async () => {
  const row = (a, b) => ({ type: 'tableRow', content: [a, b].map((t) => ({ type: 'tableCell', content: [P(t)] })) });
  const api = fakeApi({
    remote: [link('310')],
    pages: { 310: { id: '310', title: 'Sheet', adf: doc(H('Totals'), P('Table: 25 chairs'), { type: 'table', content: [row('Guests', '25')] }) } },
  });
  const [x] = await run(api);
  assert.equal(x.quote, 'Guests | 25');
});

test('a page the user cannot open is left out, and a failing page does not break the rest', async () => {
  const api = fakeApi({
    remote: [link('400'), link('401'), link('402')],
    pages: {
      400: null,
      401: new Error('boom'),
      402: { id: '402', title: 'Fine', adf: doc(P('25 guests')) },
    },
  });
  const r = await run(api);
  assert.deepEqual(r.map((i) => i.title), ['Fine']);
});

test('linked page with nothing to show is listed as manual with no quote', async () => {
  const api = fakeApi({ remote: [link('500', 'Plan')], pages: { 500: { id: '500', title: 'Plan', adf: doc(P('Nothing here.')) } } });
  const r = await run(api);
  assert.deepEqual(r, [{ kind: 'page', title: 'Plan', url: `${SITE}/wiki/spaces/EV/pages/500/Page`, heading: null, quote: null, auto: false, field: 'guests' }]);
});

test('linked ticket: heading null, url opens the ticket, quote from its text', async () => {
  const api = fakeApi({
    linked: [{ id: '7', key: 'EVT-15' }, { id: '8', key: 'EVT-16' }],
    issues: {
      7: { id: '7', key: 'EVT-15', title: 'Name badges', url: `${SITE}/browse/EVT-15`, adf: doc(P('Please print 25 badges.')) },
      8: { id: '8', key: 'EVT-16', title: 'Parking', url: `${SITE}/browse/EVT-16`, adf: null },
    },
  });
  const r = await run(api);
  assert.deepEqual(r, [{ kind: 'issue', title: 'EVT-15 Name badges', url: `${SITE}/browse/EVT-15`, heading: null, quote: 'Please print 25 badges.', auto: false, field: 'guests' }]);
});

test('the ticket itself is unreadable: nothing is returned', async () => {
  const api = fakeApi({ remote: [link('600')], pages: { 600: { id: '600', title: 'P', adf: doc(P('25')) } } });
  api.getIssue = async () => null;
  assert.deepEqual(await run(api), []);
});

test('only linked things, at most 20, other links ignored, empty values skipped', async () => {
  const pages = {};
  const remote = [{ url: 'https://example.com/other', title: 'Web' }, { url: `${SITE}/browse/EVT-1`, title: 'Jira' }];
  for (let i = 0; i < 30; i += 1) {
    pages[1000 + i] = { id: String(1000 + i), title: `P${i}`, adf: doc(P('25 guests')) };
    remote.push(link(String(1000 + i)));
  }
  let reads = 0;
  const api = fakeApi({ remote, pages });
  const get = api.getPage;
  api.getPage = async (id) => { reads += 1; return get(id); };
  assert.equal((await run(api)).length, MAX_ITEMS);
  assert.equal(reads, MAX_ITEMS);
  assert.equal((await run(api, { guests: '' })).length, MAX_ITEMS); // no value: pages are only listed as manual
});
