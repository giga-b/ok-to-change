import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STEPS, pickable, startStep, stepStates } from './steps.js';

const words = JSON.parse(readFileSync(new URL('../../../locales/parts/en/shared.json', import.meta.url), 'utf8')).shared.steps;

test('steps: done before the current one, now for it, next after it, and Rovo is optional', () => {
  assert.deepEqual(stepStates('template').map((s) => [s.n, s.key, s.state]), [
    [1, 'open', 'done'], [2, 'template', 'now'], [3, 'groups', 'next'], [4, 'try', 'next'], [5, 'rovo', 'next'],
  ]);
  assert.deepEqual(stepStates('nope').map((s) => s.state)[0], 'now', 'an unknown step starts at the first');
  assert.deepEqual(stepStates('open').filter((s) => s.optional).map((s) => s.key), ['rovo']);
});

test('where a site stands: nothing set up, a team with no group, or ready to try', () => {
  assert.equal(startStep({ setUp: [] }), 'open');
  assert.equal(startStep(undefined), 'open');
  assert.equal(startStep({ setUp: [{ noGroup: 0 }, { noGroup: 2 }] }), 'groups');
  assert.equal(startStep({ setUp: [{ noGroup: 0 }] }), 'try');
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
  const start = readFileSync(new URL('../../../locales/parts/en/start.json', import.meta.url), 'utf8');
  assert.match(start, /Set the rules\. Hold the change\. Ask the right team\./);
  for (const text of [JSON.stringify(words), start]) assert.doesNotMatch(text, /—/);
});

test('the manifest has one Get started page, on the resolver, with no sidebar entry of its own', () => {
  const manifest = readFileSync(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  assert.match(manifest, /jira:adminPage:\n    - key: okay-start\n      resource: start\n      render: native\n      resolver:\n        function: resolver\n      title:\n        i18n: start\.title\n      useAsGetStarted: true\n/);
  assert.match(manifest, /- key: start\n    path: src\/ui\/start\.jsx/);
  // The page opens the project page and the agent by these keys.
  const ui = readFileSync(new URL('../start.jsx', import.meta.url), 'utf8');
  assert.match(ui, /PAGE_MODULE = 'okay-page'/);
  assert.match(manifest, /jira:projectPage:\n    - key: okay-page\n/);
  assert.match(ui, /agentKey: 'okay-agent'/);
  assert.match(manifest, /rovo:agent:\n    - key: okay-agent\n/);
});
