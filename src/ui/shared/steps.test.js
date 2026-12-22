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
  const ai = JSON.parse(start).start;
  assert.match(ai.vsAutomation, /holds the change until the right teams confirm\. Jira Automation runs after a change; Ok to Change runs before it/);
  // The owner's prompts, most useful first. Each names the project picked on the page, so Rovo never asks which one.
  assert.deepEqual(['setup', 'rule', 'team', 'waiting', 'change'].map((k) => ai.ai.prompts[k].text), [
    'Set up Ok to Change for project {project}', 'In {project}, tell Catering when Guests go over 30', 'In {project}, add a team called Security, shield icon, red, using the jira-admins group',
    'What is waiting for me in {project}?', 'Change Guests on {project}-1 to 36 because two more tables',
  ]);
  // "1 detail", never "1 details".
  assert.deepEqual([ai.setUp.counts, ai.setUp.detailOne, ai.setUp.details, ai.setUp.ruleOne, ai.setUp.teamOne], ['{details}, {rules}, {teams}', '1 detail', '{count} details', '1 rule', '1 team']);
  assert.match(ai.ai.how, /Open Rovo \(top right, Ask Rovo\), pick Ok to Change, and paste one of these/);
  assert.match(ai.ai.intro, /create the whole setup/);
  for (const text of [JSON.stringify(words), start]) assert.doesNotMatch(text, /—/);
});

test('the manifest has one Get started page, and the same page again in the Jira settings sidebar', () => {
  const manifest = readFileSync(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  assert.match(manifest, /jira:adminPage:\n    - key: okay-start\n      resource: start\n      render: native\n      resolver:\n        function: resolver\n      title:\n        i18n: start\.title\n      useAsGetStarted: true\n/);
  assert.match(manifest, /- key: start\n    path: src\/ui\/start\.jsx/);
  // Jira lists only an admin page without useAsGetStarted in the sidebar. One of each kind is allowed.
  assert.match(manifest, /\n    - key: okay-admin\n      resource: start\n      render: native\n      resolver:\n        function: resolver\n      title:\n        i18n: start\.menu\n  jira:customFieldType:/);
  // The page opens the project page and the agent by these keys.
  const ui = readFileSync(new URL('../start.jsx', import.meta.url), 'utf8');
  assert.match(ui, /PAGE_MODULE = 'okay-page'/);
  assert.match(manifest, /jira:projectPage:\n    - key: okay-page\n/);
  assert.match(ui, /agentKey: 'okay-agent'/);
  assert.match(manifest, /rovo:agent:\n    - key: okay-agent\n/);
});

test('Get started: two ways to start, both always on screen; the AI way opens Rovo with each prompt', () => {
  const ui = readFileSync(new URL('../start.jsx', import.meta.url), 'utf8');
  assert.match(ui, /<Choice path="ai" chosen=\{path\} onChoose=\{setPath\} \/>\n\s+<Choice path="walk" chosen=\{path\} onChoose=\{setPath\} \/>/);
  assert.match(ui, /export const PROMPTS = \['setup', 'rule', 'team', 'waiting', 'change'\]/);
  assert.match(ui, /rovo\.open\(\{ \.\.\.AGENT, prompt \}\)/);
  assert.match(ui, /useProgress\(\(\) => call\('getProgress', \{ projectKey: key \}\), key\)/);
  assert.match(ui, /ask\(promptFor\('waiting', key\)\)/, 'step 5 asks about the picked project');
  assert.doesNotMatch(ui, /kind="quiet"/, 'every step button lines up');
  assert.match(ui, /<Label labelFor=\{PICKER\}>\{t\('start\.pick'\)\}<\/Label>\n\s+<Inline[^\n]*\n\s+<Box><Select inputId=\{PICKER\}/, 'the label sits above its picker');
  // The note about your own names comes before the prompts, so no Ask Rovo button sits on it.
  assert.ok(ui.indexOf("t('start.ai.yours')") < ui.indexOf('PROMPTS.map('));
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
