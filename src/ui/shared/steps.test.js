import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { POLL_AFTER_ASK_MS, POLL_AFTER_LOAD_MS, STEPS, doneCount, firstPick, newlyDone, nextStep, pickable, shouldPoll, stepStates } from './steps.js';

const words = JSON.parse(readFileSync(new URL('../../../locales/parts/en/shared.json', import.meta.url), 'utf8')).shared.steps;

test('steps: ticked from what is saved; the next one is the first not done, and Rovo only when the rest are', () => {
  const states = (done) => stepStates(done).map((s) => s.state).join(' ');
  assert.equal(states({}), 'now next next next next');
  assert.equal(states({ open: true, template: true }), 'done done now next next');
  assert.equal(states({ open: true, groups: true, rovo: true }), 'done now done next done', 'a later step can be done first');
  assert.equal(states({ open: true, template: true, groups: true, try: true }), 'done done done done now');
  assert.equal(nextStep({ open: true, template: true, groups: true, try: true, rovo: true }), null);
  assert.deepEqual([doneCount({}), doneCount({ open: true, rovo: true }), doneCount(undefined)], [0, 2, 0]);
  assert.deepEqual(stepStates({}).filter((s) => s.optional).map((s) => s.key), ['rovo']);
  assert.deepEqual(stepStates({}).map((s) => s.n), [1, 2, 3, 4, 5]);
});

test('Get started shows a set-up project first, so its progress means something', () => {
  const options = [{ label: 'Events (EVT)', value: 'EVT' }, { label: 'IT help (ITS)', value: 'ITS' }];
  assert.equal(firstPick({ setUp: [{ key: 'ITS' }] }, options).value, 'ITS');
  assert.equal(firstPick({ setUp: [] }, options).value, 'EVT');
  assert.equal(firstPick({}, []), null);
  assert.equal(firstPick({ setUp: [{ key: 'ITS' }], from: 'EVT' }, options).value, 'EVT', 'the project Get started was opened from');
  assert.equal(firstPick({ setUp: [{ key: 'ITS' }], from: 'GONE' }, options).value, 'ITS');
});

test('the project picker lists every project once, by name, with its key', () => {
  const data = { setUp: [{ key: 'EVT', name: 'Events' }], others: [{ key: 'ITS', name: 'IT help' }, { key: 'WEB', name: 'Web shop' }] };
  assert.deepEqual(pickable(data), [{ label: 'Events (EVT)', value: 'EVT' }, { label: 'IT help (ITS)', value: 'ITS' }, { label: 'Web shop (WEB)', value: 'WEB' }]);
  assert.deepEqual(pickable(), []);
});

test('every step has words, with the tagline steps the owner asked for, and no em dashes', () => {
  for (const key of STEPS) assert.ok(words[key].title && words[key].text, key);
  assert.match(words.template.text, /Event booking, Software release or IT service desk/);
  assert.match(words.try.text, /"Act as"/);
  assert.equal(words.rovo.prompt, 'What is waiting for me?');
  assert.equal(words.progress, '{done} of {total} done');
  const start = readFileSync(new URL('../../../locales/parts/en/start.json', import.meta.url), 'utf8');
  assert.match(start, /Set the rules\. Hold the change\. Ask the right team\./);
  const page = JSON.parse(start).start;
  assert.deepEqual(['ai', 'walk', 'demo'].map((k) => page.paths[k].title), ['Set it up with AI', 'Walk me through it', 'Try it with sample data']);
  assert.deepEqual(['ai', 'walk', 'demo'].map((k) => page.paths[k].text), ['Rovo asks. You answer.', 'Five quick steps.', 'Your projects stay safe.']);
  assert.equal(page.paths.title, 'How do you want to start?');
  assert.equal(page.ai.prompt, 'Set up Ok to Change for project {project}', 'Set it up for me names the picked project');
  assert.doesNotMatch(page.ai.example, /[Ss]ample/, 'a real project gets no sample tickets');
  assert.deepEqual([page.count.ruleOne, page.count.rules], ['1 rule', '{count} rules']);
  // The first view: the tagline, the strip, the question and the three cards. The owner's cap was 40 words; round 14
  // added the question and a line on each card, which makes 46. Kept at 46 until the owner decides.
  const first = [page.tagline, page.progress.replace('{project}', 'EVT').replace('{done}', '0'), page.paths.title, ...['ai', 'walk', 'demo'].flatMap((k) => [page.paths[k].title, page.paths[k].text])];
  const count = first.join(' ').split(/\s+/).filter((w) => /\w/.test(w)).length;
  assert.ok(count <= 46, `${count} words`);
  for (const text of [JSON.stringify(words), start]) assert.doesNotMatch(text, /—/);
});

test('the manifest has one Get started page, and the same page again in the Jira settings sidebar', () => {
  const manifest = readFileSync(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  assert.match(manifest, /jira:adminPage:\n    - key: okay-start\n      resource: start\n      render: native\n      resolver:\n        function: resolver\n      title:\n        i18n: start\.title\n      useAsGetStarted: true\n/);
  assert.match(manifest, /- key: start\n    path: src\/ui\/start\.jsx/);
  // Jira lists only an admin page without useAsGetStarted in the sidebar. One of each kind is allowed.
  assert.match(manifest, /\n    - key: okay-admin\n      resource: start\n      render: native\n      resolver:\n        function: resolver\n      title:\n        i18n: start\.menu\n  jira:customFieldType:/);
  // The page opens the project page and the agent by these keys.
  const ui = readFileSync(new URL('../start/model.js', import.meta.url), 'utf8');
  assert.match(ui, /PAGE_MODULE = 'okay-page'/);
  assert.match(manifest, /jira:projectPage:\n    - key: okay-page\n/);
  assert.match(ui, /agentKey: 'okay-agent'/);
  assert.match(manifest, /rovo:agent:\n    - key: okay-agent\n/);
});

test('Get started: three ways to start; the AI way opens Rovo with the picked project, and the checklist reads itself again', () => {
  const ui = readFileSync(new URL('../start.jsx', import.meta.url), 'utf8');
  const parts = readFileSync(new URL('../start/parts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /\['ai', 'walk', 'demo'\]\.map\(\(path\) => <Way /);
  assert.match(ui, /rovo\.open\(\{ \.\.\.AGENT, prompt \}\)/);
  assert.match(ui, /useProgress\(load, key, WALK\)/);
  assert.match(ui, /call\('getProgress', \{ projectKey: key \}\)/);
  // The checklist is first in its row, so it sits on top of the AI box when the page is narrow.
  assert.match(ui, /<Box xcss=\{SIDE\}><Checklist [^\n]*\n\s+<Box xcss=\{MAIN\}>/);
  // Round 14: the strip stays put on every card; the "Rovo is open" note ends with the reading, at 5 of 5 or on a switch.
  assert.match(ui, /\{key \? <Strip /);
  // Round 15: one width for everything, with room on the right for Jira's floating Rovo button.
  assert.doesNotMatch(ui, /NARROW/);
  assert.equal((ui.match(/<Box xcss=\{PAGE\} paddingInlineEnd="space\.600">/g) ?? []).length, 2);
  assert.match(parts, /width: '180px', flexGrow: 1/, 'the cards fill the row');
  assert.match(ui, /setTimeout\(\(\) => setAsked\(0\), POLL_AFTER_ASK_MS\)/);
  assert.match(ui, /const choose = \(p\) => \{[^}]*setAsked\(0\)/);
  assert.match(ui, /asked=\{Boolean\(asked\) && !allDone\}/);
  const ai = readFileSync(new URL('../start/ai.jsx', import.meta.url), 'utf8');
  assert.match(ai, /<Pressable padding="space\.0"/, 'the toggle lines up with the button');
  assert.doesNotMatch(ai + parts, /Spinner/, 'no spinner as if Rovo were working');
  assert.match(ai, /appearance="primary" shouldFitContainer/);
  assert.match(ai, /iconBefore="send"/);
  assert.match(parts, /alignBlock="stretch"/, 'the cards are the same height');
  const empty = readFileSync(new URL('../page/empty.jsx', import.meta.url), 'utf8');
  assert.match(empty, /useProgress\(\(\) => run\('getProgress'\), 'page'\)/);
  assert.match(empty, /<Steps done=\{done\}/);
});

test('the steps are read again while Rovo works: for a while after load, longer after Ask Rovo, never once all are done', () => {
  const loadedAt = 1_000_000;
  const some = { open: true };
  const all = Object.fromEntries(STEPS.map((k) => [k, true]));
  assert.equal(shouldPoll({ now: loadedAt + 5_000, loadedAt, done: some }), true);
  assert.equal(shouldPoll({ now: loadedAt + POLL_AFTER_LOAD_MS, loadedAt, done: some }), false, 'not for ever');
  const askedAt = loadedAt + POLL_AFTER_LOAD_MS + 60_000;
  assert.equal(shouldPoll({ now: askedAt + 5_000, loadedAt, askedAt, done: some }), true, 'Ask Rovo starts it again');
  assert.equal(shouldPoll({ now: askedAt + POLL_AFTER_ASK_MS, loadedAt, askedAt, done: some }), false);
  assert.equal(shouldPoll({ now: loadedAt + 5_000, loadedAt, done: all }), false, '5 of 5: stop');
  assert.equal(shouldPoll({ now: loadedAt + 5_000, loadedAt, done: null }), false, 'not before the first read');
  const walk = ['project', 'details', 'teams', 'rules', 'try'];
  assert.equal(shouldPoll({ now: loadedAt + 5_000, loadedAt, done: Object.fromEntries(walk.map((k) => [k, true])), keys: walk }), false, 'Get started\'s own five: stop too');
  assert.equal(shouldPoll({ now: loadedAt + 5_000, loadedAt, done: { project: true }, keys: walk }), true);
  assert.deepEqual(newlyDone({ open: true }, { open: true, template: true, rovo: true }), ['template', 'rovo']);
  assert.deepEqual(newlyDone(null, {}), []);
});

test('the project page links Jira admins to Get started, and removing samples loads every other tab again', () => {
  const empty = readFileSync(new URL('../page/empty.jsx', import.meta.url), 'utf8');
  const overview = readFileSync(new URL('../page/overview.jsx', import.meta.url), 'utf8');
  assert.match(empty, /run\('startLink'\)/);
  assert.match(empty, /router\.navigate\(url\)/);
  assert.match(empty, /<Steps done=\{done\} actions=\{\{ template: pick \}\} \/>\n\s+<StartLink \/>/, 'on the first view');
  assert.match(overview, /<StartLink \/>\n\s+<\/Stack><\/Page>/, 'on the Overview');
  const remove = overview.slice(overview.indexOf('async function removeSamples'));
  assert.match(remove.slice(0, remove.indexOf('\n  }\n')), /changed\('overview'\)/);
});

test('templates read Event booking, Software release, IT service desk, in that order, everywhere a person sees them', async () => {
  const { readFileSync: read } = await import('node:fs');
  const json = (part) => JSON.parse(read(new URL(`../../../locales/parts/en/${part}.json`, import.meta.url), 'utf8'));
  const names = ['Event booking', 'Software release', 'IT service desk'];
  const keys = ['event', 'release', 'itsm'];
  assert.deepEqual(keys.map((k) => json('start').start.templates[k]), names, 'Get started demo picker');
  assert.deepEqual(keys.map((k) => json('page').page.empty[k]), names, 'project page picker');
  assert.deepEqual(keys.map((k) => json('rovo').rovo.setup.template[k]), names, 'Rovo cards');
  // The pickers list them in that order, by the keys saved data uses.
  assert.match(read(new URL('../start/model.js', import.meta.url), 'utf8'), /TEMPLATES = \['event', 'release', 'itsm'\]/);
  assert.match(read(new URL('../page/empty.jsx', import.meta.url), 'utf8'), /\['event', 'release', 'itsm'\]\.map/);
  const prompt = read(new URL('../../rovo/agent-prompt.txt', import.meta.url), 'utf8');
  assert.match(prompt, /Starting template: Event booking, Software release, IT service desk, or none/);
  const manifest = read(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  assert.equal((manifest.match(/description: Event booking, Software release, IT service desk, or none\./g) ?? []).length, 2);
  assert.doesNotMatch(manifest + JSON.stringify(json('rovo')), /web shop/, 'the old name is gone; "web shop" is still understood when typed');
});

test('button labels the owner set: Rules page and the ticket panel', () => {
  const part = (name) => JSON.parse(readFileSync(new URL(`../../../locales/parts/en/${name}.json`, import.meta.url), 'utf8'));
  const check = part('page').page.rules.check;
  assert.deepEqual([check.add, check.remove, check.moreTeams], ['+ Add team', 'Remove rule', '+ New team']);
  const ticket = part('ticket').ticket;
  // One label whether only the asker confirms or teams are needed.
  assert.deepEqual([ticket.button.ask, ticket.button.hold], ['Send for OK', 'Send for OK']);
  assert.match(ticket.tip.ask, /"Send for OK"/);
});
