import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SETUP_ACTIONS, answerSetup, conditionOf, joinWord, listed, moreOf, splitWhen } from './rovo-setup.js';
import { joinsOf } from '../engine/engine.js';
import { ready, world } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

const TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield';
/** One Rovo action, as this person, with the project named in the chat unless the payload says otherwise. */
const call = (w, user, name, payload = {}) => answerSetup(w.server(user).rovoSetup, name, { project: 'EVT', ...payload }, { accountId: user });
// As the agent must: can-set-up in one turn, set-up-project in the next. noCheck leaves the check out.
const run = async (w, user, name, { noCheck, ...payload } = {}) => {
  if (name === 'setUpProject' && !noCheck) await call(w, user, 'canSetUp', payload);
  return call(w, user, name, payload);
};
const version = (w) => w.config().version;

test('get-setup: details, teams and rules in plain words, and who may change them', async () => {
  const w = ready();
  const r = await run(w, 'ann', 'getSetup');
  assert.equal(r.outcome, 'setup');
  assert.equal(r.changed, false);
  assert.deepEqual(r.details.map((d) => [d.id, d.name]), [['customfield_1', 'Guests'], ['customfield_2', 'Room'], ['duedate', 'Day']]);
  assert.deepEqual(r.teams.map((t) => [t.id, t.name, t.hasGroup]), [['catering', 'Catering', true], ['rooms', 'Rooms', true], ['nobody', 'Nobody', true]]);
  assert.deepEqual(r.rules.map((x) => x.text), [
    'when Guests goes above 30, the change waits for Catering, Rooms and every blocking ticket to be done.',
    'when Room changes, the change waits for Rooms.',
    'any other change to Guests saves right away.',
  ]);
  assert.equal(r.canEdit, false);
  assert.equal(r.summary, [
    "📋 **Setup for EVT**",
    "- **Details:** Guests, Room and Day",
    "- **Teams:** Catering, Rooms and Nobody",
    "- **Rules:** 3 rules",
    "- **Rule 1:** when Guests goes above 30, the change waits for Catering, Rooms and every blocking ticket to be done.",
    "- **Rule 2:** when Room changes, the change waits for Rooms.",
    "- **Rule 3:** any other change to Guests saves right away.",
    "- **Who can change it:** Only a project admin.",
  ].join('\n'));
  assert.equal((await run(w, 'adam', 'getSetup')).canEdit, true);
});

test('get-setup: the project comes from the page, or from a ticket key', async () => {
  const w = ready();
  const fromPage = await answerSetup(w.server('ann').rovoSetup, 'getSetup', { context: { jira: { projectKey: 'EVT' } } }, { accountId: 'ann' });
  assert.equal(fromPage.project, 'EVT');
  assert.equal((await run(w, 'ann', 'getSetup', { project: 'evt-12' })).project, 'EVT');
  assert.equal((await run(w, 'ann', 'getSetup', { project: 'NOPE' })).code, 'noProject');
  assert.equal((await answerSetup(w.server('ann').rovoSetup, 'getSetup', {}, { accountId: 'ann' })).code, 'badProject');
});

test('who is asking comes from the Forge context only', async () => {
  const w = ready();
  const r = await answerSetup(w.server('adam').rovoSetup, 'addRule', { project: 'EVT', accountId: 'adam', detail: 'Room', condition: 'changes', teams: 'Catering' }, {});
  assert.deepEqual([r.code, r.changed], ['noUser', false]);
  assert.equal(version(w), 1);
});

test('add-rule: "notify catering if guests go over 50" is saved and read back', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'addRule', { detail: 'guests', condition: 'goes over', value: '50', teams: 'Catering team, Rooms' });
  assert.equal(r.outcome, 'saved');
  assert.equal(r.changed, true);
  assert.deepEqual(w.config().rules.at(-1), { id: 'rule-4', field: 'customfield_1', op: 'above', value: '50', needs: ['catering', 'rooms'] });
  assert.equal(r.summary, [
    "✅ **Rule added**",
    "- **Project:** EVT",
    "- **Rule 4:** when Guests goes above 50, the change waits for Catering and Rooms.",
    "- **Note:** Rule 1 already covers this.",
  ].join('\n'));
  assert.equal(version(w), 2);
});

test('add-rule: "and" splits teams, special words name blockers and the asker', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is', value: 'Hall B', teams: 'Catering and blocking tickets & the person asking' });
  assert.deepEqual(w.config().rules.at(-1).needs, ['catering', 'blockers', 'asker']);
  assert.match(r.summary, /when Room becomes Hall B, the change waits for Catering, every blocking ticket to be done and the person asking\./);
});

test('add-rule: an unknown detail or team is refused with the real choices, and nothing is saved', async () => {
  const w = ready();
  const a = await run(w, 'adam', 'addRule', { detail: 'Attendees', condition: 'above', value: '30', teams: 'Catering' });
  assert.deepEqual([a.outcome, a.code, a.changed], ['refused', 'unknown', false]);
  assert.equal(a.summary, [
    "❓ **I need one more thing**",
    "- **Why:** There is no watched detail called \"Attendees\" in EVT.",
    "- **Choices:** Guests, Room and Day",
  ].join('\n'));
  const b = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: 'Security' });
  assert.match(b.summary, /no team called "Security" in EVT\.\n- \*\*Choices:\*\* Catering, Rooms and Nobody$/);
  const c = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'roughly', value: '40', teams: 'Catering' });
  assert.equal(c.code, 'badChoice');
  assert.match(c.summary, /- \*\*Choices:\*\* changes, above, below, is, is not, is empty and any other change/);
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: '' })).code, 'needTeams');
  assert.equal(version(w), 1);
});

test('add-rule: an unclear name is refused and lists only the names it could be', async () => {
  const w = ready();
  w.groups.setup = ['rob'];
  await run(w, 'adam', 'addTeam', { name: 'Room setup', group: 'setup' });
  const r = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: 'room' });
  assert.deepEqual([r.code, r.changed], ['ambiguous', false]);
  assert.equal(r.summary, [
    "❓ **I need one more thing**",
    "- **Why:** \"room\" could be more than one team in EVT. Say which one.",
    "- **Choices:** Rooms and Room setup",
  ].join('\n'));
  // An exact name always wins over a partial one.
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: 'Rooms' })).outcome, 'saved');
});

test('only people who may edit the Rules page may write, and they get a plain refusal', async () => {
  const w = ready();
  for (const user of ['ann', 'eve']) {
    const r = await run(w, user, 'addRule', { detail: 'Room', condition: 'changes', teams: 'Catering' });
    assert.deepEqual([r.code, r.changed], ['notAdmin', false]);
    assert.equal(r.summary, '⛔ **Not changed**\n- **Why:** Only a project admin can change the rules in EVT. You can still ask me what the rules are.');
  }
  assert.equal((await run(w, 'ann', 'removeItem', { kind: 'team', which: 'Catering' })).code, 'notAdmin');
  assert.equal((await run(w, 'ann', 'changeMessage', { message: 'Hi {person}' })).code, 'notAdmin');
  assert.equal(version(w), 1);
  w.jiraAdmins.push('jo');
  assert.equal((await run(w, 'jo', 'addRule', { detail: 'Room', condition: 'is', value: 'Hall B', teams: 'Catering' })).outcome, 'saved', 'a Jira admin may, as on the page');
});

test('rules the Rules page refuses are refused here too (ruleIssue)', async () => {
  const w = ready();
  const dup = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'over', value: '30', teams: 'Catering' });
  assert.equal(dup.code, 'same');
  assert.equal(dup.summary, '⛔ **Not changed**\n- **Why:** EVT already has that rule. Rule 1: when Guests goes above 30, the change waits for Catering, Rooms and every blocking ticket to be done.');
  const nan = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: 'lots', teams: 'Catering' });
  assert.equal(nan.code, 'number');
  assert.match(nan.summary, /needs a number for Guests/);
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is', teams: 'Catering' })).code, 'empty');
  assert.equal((await run(w, 'adam', 'changeRule', { rule: 'r2', condition: 'below' })).code, 'empty');
  assert.equal(version(w), 1);
});

test('add-rule and get-setup flag a rule that can never match, but still save it', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '30', teams: 'Catering', andOr: 'and', more: 'Guests is empty' });
  assert.equal(r.outcome, 'saved', 'a warning, not a refusal');
  assert.match(r.summary, /- \*\*Note:\*\* Rule 4 can never match: no Guests value meets all its conditions\. Change or remove a condition\./);
  const setup = await run(w, 'ann', 'getSetup');
  assert.match(setup.summary, /- \*\*Note:\*\* Rule 4 can never match: no Guests value meets all its conditions/);
  assert.equal(setup.summary.match(/can never match/g).length, 1, 'only that rule is flagged');
  const changed = await run(w, 'adam', 'changeRule', { rule: '4', more: 'Guests below 20' });
  assert.match(changed.summary, /Rule 4 can never match/);
  const fixed = await run(w, 'adam', 'changeRule', { rule: '4', more: 'none' });
  assert.doesNotMatch(fixed.summary, /can never match/);
});

test('add-rule with more conditions: "Guests above 30 and Room is Hall A" in one rule', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '30', teams: 'Catering', andOr: 'and', more: 'Room is Hall A' });
  assert.equal(r.outcome, 'saved');
  assert.deepEqual(w.config().rules.at(-1), { id: 'rule-4', field: 'customfield_1', op: 'above', value: '30', needs: ['catering'], more: [{ field: 'customfield_2', op: 'is', value: 'Hall A', join: 'and' }] });
  assert.match(r.summary, /- \*\*Rule 4:\*\* when Guests is above 30 and Room is Hall A, the change waits for Catering\./);
  const or = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'over', value: '40', teams: 'Rooms', andOr: 'either', more: 'Guests less than 10; Room changes' });
  assert.deepEqual(w.config().rules.at(-1).more, [{ field: 'customfield_1', op: 'below', value: '10', join: 'or' }, { field: 'customfield_2', op: 'changes', value: '', join: 'or' }]);
  assert.match(or.summary, /when Guests is above 40 or Guests is below 10 or Room changes, the change waits for Rooms\./);
  const setup = await run(w, 'ann', 'getSetup');
  assert.equal(setup.rules.find((x) => x.id === 'rule-5').text, 'when Guests is above 40 or Guests is below 10 or Room changes, the change waits for Rooms.');
});

test('more conditions are read strictly and anything unclear is refused with the choices', async () => {
  const w = ready();
  const code = async (more, extra = {}) => (await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '30', teams: 'Catering', more, ...extra })).code;
  const unknown = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '30', teams: 'Catering', more: 'Budget above 5000' });
  assert.equal(unknown.code, 'unknownCondition');
  assert.match(unknown.summary, /- \*\*Choices:\*\* Guests, Room and Day$/);
  assert.equal(await code('Room roughly Hall A'), 'badChoice');
  assert.equal(await code('Room any other change'), 'otherMore');
  assert.equal(await code('Room is'), 'empty');
  assert.equal(await code('Guests above lots'), 'number', 'the Rules page check, from saveRules');
  assert.equal(await code('Room is Hall A and Guests above 9'), 'unclearCondition', 'two conditions need a ;');
  assert.equal(await code('Room changes a lot'), 'unclearCondition');
  assert.equal(await code('Room is A; Room is B; Room is C; Room is D'), 'tooMany');
  assert.equal(await code('Room is A', { andOr: 'xor' }), 'badChoice');
  assert.equal(await code('', { andOr: 'or' }), 'missing', 'and or or needs more conditions');
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'any other change', teams: 'Catering', more: 'Room is A' })).code, 'otherMore');
  assert.equal(w.config().version, 1, 'nothing was saved');
  assert.deepEqual(['and', 'All', 'or', 'either'].map(joinWord), ['and', 'and', 'or', 'or']);
  const config = w.config();
  assert.deepEqual(moreOf(config, 'room  IS  Hall B ;  Guests > 50', 'EVT'), [{ field: 'customfield_2', op: 'is', value: 'Hall B' }, { field: 'customfield_1', op: 'above', value: '50' }]);
  assert.deepEqual(moreOf(config, 'none', 'EVT'), []);
});

test('change-rule: more conditions are replaced, their join changed, or taken away', async () => {
  const w = ready();
  await run(w, 'adam', 'changeRule', { rule: '1', more: 'Room is Hall A' });
  assert.deepEqual([w.config().rules[0].join, w.config().rules[0].more], [undefined, [{ field: 'customfield_2', op: 'is', value: 'Hall A', join: 'and' }]]);
  await run(w, 'adam', 'changeRule', { rule: '1', andOr: 'or' });
  assert.deepEqual(joinsOf(w.config().rules[0]), ['or']);
  assert.equal((await run(w, 'adam', 'changeRule', { rule: '2', andOr: 'or' })).code, 'noMore');
  // New conditions without andOr keep the or the rule has.
  await run(w, 'adam', 'changeRule', { rule: '1', more: 'Room is Hall B; Guests below 10' });
  assert.deepEqual(joinsOf(w.config().rules[0]), ['or', 'or']);
  await run(w, 'adam', 'changeRule', { rule: '1', more: 'none' });
  assert.deepEqual(w.config().rules[0], { id: 'r1', field: 'customfield_1', op: 'above', value: '30', needs: ['catering', 'rooms', 'blockers'] });
});

test('mixed and and or: each extra condition may name its own join, and the read-outs word the groups', async () => {
  const w = ready();
  // Guests above 30, or (Day is empty and Room is Hall A).
  const r = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '30', teams: 'Catering', more: 'or Day is empty; and Room is Hall A' });
  assert.equal(r.outcome, 'saved');
  assert.deepEqual(w.config().rules.at(-1).more.map((c) => [c.field, c.join]), [['duedate', 'or'], ['customfield_2', 'and']]);
  const words = 'when Guests is above 30, or Day is empty and Room is Hall A, the change waits for Catering.';
  assert.ok(r.summary.includes(words), r.summary);
  assert.equal((await run(w, 'ann', 'getSetup')).rules.find((x) => x.id === 'rule-4').text, words);
  // andOr sets the joins the conditions do not name.
  await run(w, 'adam', 'changeRule', { rule: '4', andOr: 'or', more: 'Day is empty; and Room is Hall A' });
  assert.deepEqual(joinsOf(w.config().rules.at(-1)), ['or', 'and']);
  // A detail whose name starts with "or" is not read as a join.
  const config = { ...w.config(), fields: [...w.config().fields, { id: 'cf-order', name: 'Order size', source: 'ours', icon: 'tag' }] };
  assert.deepEqual(moreOf(config, 'Order size above 5; or Order size below 2', 'EVT'), [{ field: 'cf-order', op: 'above', value: '5' }, { field: 'cf-order', op: 'below', value: '2', join: 'or' }]);
});

test('set-up-project reads mixed rules: "Guests above 30 or Day is empty and Room is Hall A needs Catering"', async () => {
  const w = world();
  w.kvs.data.set('demo-project', { projectId: '100', key: 'EVT' });
  const config = { fields: [{ name: 'Guests' }, { name: 'Day' }, { name: 'Room' }] };
  assert.deepEqual(splitWhen(config, 'Guests above 30 or Day is empty and Room is Hall A'), [{ text: 'Guests above 30', join: null }, { text: 'Day is empty', join: 'or' }, { text: 'Room is Hall A', join: 'and' }]);
  assert.deepEqual(splitWhen(config, 'Room is Rock and Roll Hall'), [{ text: 'Room is Rock and Roll Hall', join: null }], 'and inside a value stays');
  const r = await run(w, 'adam', 'setUpProject', { template: 'event booking', rules: 'Guests above 100 or Room changes and Guests above 10 needs Catering' });
  assert.equal(r.outcome, 'saved');
  const rule = w.config().rules.at(-1);
  assert.deepEqual([rule.op, rule.value, joinsOf(rule), rule.more.map((c) => c.op)], ['above', '100', ['or', 'and'], ['changes', 'above']]);
});

test('a part of a rule that can never match is named, and the rule still saves', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '30', teams: 'Catering', more: 'or Room is Hall A; and Room is Hall B' });
  assert.equal(r.outcome, 'saved');
  assert.match(r.summary, /- \*\*Note:\*\* Part of rule 4 can never match: no Room value meets the conditions joined by and there\. The rest of the rule still works\./);
});

test('can-set-up flags rules that can never match, in full or in part, and set-up-project repeats them', async () => {
  const w = world();
  const ask = { template: 'none', details: 'Guests; Room', teams: 'Catering:food', rules: 'Guests above 30 and Guests is empty needs Catering; Room changes or Guests is 5 and Guests is 6 needs Catering' };
  const check = await call(w, 'adam', 'canSetUp', ask);
  assert.equal(check.outcome, 'ready');
  // Rules 1 and 2 are the "any other change" rules each new detail starts with, so the asked rules are 3 and 4.
  const lines = [
    '- ⚠️ Rule 3 can never match: Guests is above 30 and Guests is empty.',
    '- ⚠️ Part of rule 4 can never match: Room changes, or Guests is 5 and Guests is 6. The rest of it still works.',
  ];
  assert.deepEqual(check.warnings, lines);
  for (const line of lines) assert.ok(check.summary.includes(line), check.summary);
  assert.match(check.summary, /- \*\*Next step:\*\* Nothing has changed yet\. Fix the rule that can never match, or say save anyway and I will set it up as it is\.$/);
  // Saved anyway: the result card says it again.
  const saved = await call(w, 'adam', 'setUpProject', ask);
  assert.equal(saved.outcome, 'saved');
  for (const line of lines) assert.ok(saved.summary.includes(line), saved.summary);
  // A setup with no such rule has no warning and the usual next step.
  const fine = await call(world(), 'adam', 'canSetUp', { template: 'events' });
  assert.deepEqual(fine.warnings, []);
  assert.doesNotMatch(fine.summary, /can never match/);
  assert.match(fine.summary, /Say yes and I will set it up\.$/);
});

test('change-rule: by id or number, only what is given changes, read back from storage', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'changeRule', { rule: 'r2', teams: 'Catering, blockers' });
  assert.deepEqual(w.config().rules[1], { id: 'r2', field: 'customfield_2', op: 'changes', value: '', needs: ['catering', 'blockers'] });
  assert.equal(r.summary, [
    "✅ **Rule changed**",
    "- **Project:** EVT",
    "- **Rule 2:** when Room changes, the change waits for Catering and every blocking ticket to be done.",
  ].join('\n'));
  const n = await run(w, 'adam', 'changeRule', { rule: 'rule 1', value: '40' });
  assert.match(n.summary, /- \*\*Rule 1:\*\* when Guests goes above 40/);
  const gone = await run(w, 'adam', 'changeRule', { rule: '9', value: '1' });
  assert.equal(gone.code, 'unknown');
  assert.match(gone.summary, /- \*\*Choices:\*\* Rule 1: .*, Rule 2: .* and Rule 3: any other change to Guests saves right away\.$/);
  assert.equal((await run(w, 'adam', 'changeRule', { rule: 'r2' })).code, 'nothing');
});

test('remove: a rule, a team (out of its rules too) and a detail (with its rules)', async () => {
  const w = ready();
  const rule = await run(w, 'adam', 'removeItem', { kind: 'rule', which: '2' });
  assert.equal(rule.summary, [
    "✅ **Rule removed**",
    "- **Project:** EVT",
    "- **Rule:** when Room changes, the change waits for Rooms.",
    "- **Rules left:** 2",
  ].join('\n'));
  const team = await run(w, 'adam', 'removeItem', { kind: 'team', which: 'catering' });
  assert.equal(team.summary, [
    "✅ **Team removed**",
    "- **Project:** EVT",
    "- **Team:** Catering",
    "- **Taken out of:** 1 rule",
  ].join('\n'));
  assert.deepEqual(w.config().rules[0].needs, ['rooms', 'blockers']);
  const detail = await run(w, 'adam', 'removeItem', { kind: 'detail', which: 'Guests' });
  assert.equal(detail.summary, [
    "✅ **Detail removed**",
    "- **Project:** EVT",
    "- **Detail:** Guests",
    "- **Rules removed with it:** 2 rules",
  ].join('\n'));
  assert.deepEqual([w.config().fields.map((f) => f.id), w.config().rules], [['customfield_2', 'duedate'], []]);
  assert.equal((await run(w, 'adam', 'removeItem', { kind: 'page', which: 'x' })).code, 'badChoice');
});

test('remove: a team a waiting change needs stays, as on the Rules page', async () => {
  const w = ready();
  await w.ask();
  const r = await run(w, 'adam', 'removeItem', { kind: 'team', which: 'Catering' });
  assert.deepEqual([r.code, r.summary], ['busy', '⛔ **A change is already waiting**\n- **Why:** Catering is used by a change waiting on EVT-1. Finish or cancel that change first.']);
  assert.ok(w.config().teams.some((t) => t.id === 'catering'));
});

test('add-team and change-team: group by exact name, icon and color from the lists', async () => {
  const w = ready();
  w.groups.kitchen = ['cat'];
  w.groups['kitchen-staff'] = ['cat'];
  const fuzzy = await run(w, 'adam', 'addTeam', { name: 'Kitchen', group: 'kitch' });
  assert.equal(fuzzy.code, 'unknownGroup');
  assert.match(fuzzy.summary, /These match\.\n- \*\*Choices:\*\* kitchen and kitchen-staff$/);
  assert.equal((await run(w, 'adam', 'addTeam', { name: 'Kitchen', group: 'food' })).code, 'groupUsed');
  assert.equal((await run(w, 'adam', 'addTeam', { name: 'Kitchen', icon: 'pizza' })).code, 'badChoice');
  assert.equal((await run(w, 'adam', 'addTeam', { name: 'catering' })).code, 'teamExists');
  const r = await run(w, 'adam', 'addTeam', { name: 'Kitchen', group: 'kitchen', icon: 'food', color: 'green' });
  assert.equal(r.summary, [
    "✅ **Team added**",
    "- **Project:** EVT",
    "- **Team:** Kitchen",
    "- **Look:** icon food, green",
    "- **Jira group:** comes from a Jira group",
  ].join('\n'));
  const made = w.config().teams.at(-1);
  assert.deepEqual([made.name, made.groupId, made.icon, made.color], ['Kitchen', 'kitchen', 'food', 'green']);
  assert.match(made.id, /^team-/);
  const bare = await run(w, 'adam', 'addTeam', { name: 'Bar' });
  assert.match(bare.summary, /- \*\*Look:\*\* icon user, lime\n- \*\*Jira group:\*\* none yet, so nobody can confirm for Bar\./);
  const c = await run(w, 'adam', 'changeTeam', { team: 'Bar', newName: 'Drinks', group: 'kitchen-staff', color: 'grey' });
  assert.equal(c.summary, [
    "✅ **Team changed**",
    "- **Project:** EVT",
    "- **Team:** Drinks",
    "- **Look:** icon user, gray",
    "- **Jira group:** comes from a Jira group",
  ].join('\n'));
  assert.equal((await run(w, 'adam', 'changeTeam', { team: 'Drinks', newName: 'Kitchen' })).code, 'teamExists');
});

test('add-detail: picks a Jira field by name, or makes a new one only when asked', async () => {
  const w = ready();
  const none = await run(w, 'adam', 'addDetail', { name: 'Budget' });
  assert.equal(none.code, 'noField');
  assert.equal(none.summary, [
    "❓ **I need one more thing**",
    "- **Why:** There is no Jira field called \"Budget\" that Ok to Change can watch. Pick one below, or ask me to make a new detail called Budget.",
    "- **Choices:** none yet",
  ].join('\n'));
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'guests' })).code, 'detailExists');
  w.fields.push({ id: 'customfield_3', name: 'Budget', schema: { custom: TEXT, type: 'string' } });
  const r = await run(w, 'adam', 'addDetail', { name: 'budget', icon: 'cash', color: 'lime' });
  assert.equal(r.summary, [
    "✅ **Detail watched**",
    "- **Project:** EVT",
    "- **Detail:** Budget",
    "- **Look:** icon cash, lime",
    "- **Also added:** Rule 4: any other change to Budget waits for the person asking. That keeps every change on record. Change that rule to let it save right away.",
  ].join('\n'));
  assert.deepEqual(w.config().fields.at(-1), { id: 'customfield_3', name: 'Budget', icon: 'cash', color: 'lime', source: 'jira', type: 'string' });
  // The confirm box shows this input, so it is a yes or no word. The old true still works; anything else is refused.
  const unsure = await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: 'maybe' });
  assert.equal(unsure.code, 'badChoice');
  assert.match(unsure.summary, /- \*\*Choices:\*\* yes and no$/);
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: 'no' })).code, 'noField');
  const made = await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: 'Yes' });
  assert.equal(made.outcome, 'saved');
  assert.deepEqual(w.config().fields.at(-1).name, 'Tables');
  assert.equal(w.config().fields.at(-1).source, 'ours');
});

test('add-detail with a rule: watch a new detail and add its rule in one save', async () => {
  const w = ready();
  w.fields.push({ id: 'customfield_3', name: 'Budget', schema: { custom: TEXT, type: 'string' } });
  const r = await run(w, 'adam', 'addDetail', { name: 'Budget', condition: 'goes over', value: '500', teams: 'Catering' });
  assert.deepEqual([r.outcome, r.changed, version(w)], ['saved', true, 2], 'one save');
  assert.deepEqual(w.config().rules.slice(-2), [
    { id: 'rule-4', field: 'customfield_3', op: 'other', value: '', needs: ['asker'] },
    { id: 'rule-5', field: 'customfield_3', op: 'above', value: '500', needs: ['catering'] },
  ]);
  assert.equal(r.summary, [
    "✅ **Detail watched and rule added**",
    "- **Project:** EVT",
    "- **Detail:** Budget",
    "- **Look:** icon tag, no color",
    "- **Rule 5:** when Budget goes above 500, the change waits for Catering.",
    "- **Also added:** Rule 4: any other change to Budget waits for the person asking. That keeps every change on record. Change that rule to let it save right away.",
  ].join('\n'));
});

test('add-detail with a rule: teams alone mean any change; "any other change" takes the default rule\'s place', async () => {
  const w = ready();
  w.fields.push({ id: 'customfield_3', name: 'Budget', schema: { custom: TEXT, type: 'string' } }, { id: 'customfield_4', name: 'Menu', schema: { custom: TEXT, type: 'string' } });
  await run(w, 'adam', 'addDetail', { name: 'Budget', teams: 'Rooms' });
  assert.deepEqual(w.config().rules.at(-1), { id: 'rule-5', field: 'customfield_3', op: 'changes', value: '', needs: ['rooms'] });
  await run(w, 'adam', 'addDetail', { name: 'Menu', condition: 'anything else', teams: 'Catering' });
  const menu = w.config().rules.filter((x) => x.field === 'customfield_4');
  assert.deepEqual(menu, [{ id: 'rule-6', field: 'customfield_4', op: 'other', value: '', needs: ['catering'] }]);
});

test('add-detail with a rule: a bad rule is refused before any field is made, and nothing is saved', async () => {
  const w = ready();
  const before = w.fields.length;
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: true, condition: 'above', value: 'lots', teams: 'Catering' })).code, 'number', 'the old true still means yes');
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: true, condition: 'above', value: '9', teams: 'Security' })).code, 'unknown');
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: true, condition: 'above', value: '9' })).code, 'needTeams');
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: true, condition: 'is', teams: 'Catering' })).code, 'empty');
  assert.deepEqual([w.fields.length, version(w)], [before, 1]);
  const ok = await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: true, condition: 'above', value: '9', teams: 'Catering' });
  assert.equal(ok.outcome, 'saved');
  assert.deepEqual(w.config().rules.at(-1).needs, ['catering']);
});

test('change-detail: icon and color, and "none" takes the color away', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'changeDetail', { detail: 'Room', icon: 'pin', color: 'teal' });
  assert.equal(r.summary, '✅ **Detail changed**\n- **Project:** EVT\n- **Detail:** Room\n- **Look:** icon pin, teal');
  const off = await run(w, 'adam', 'changeDetail', { detail: 'Room', color: 'none' });
  assert.equal(off.summary, '✅ **Detail changed**\n- **Project:** EVT\n- **Detail:** Room\n- **Look:** icon pin, no color');
  assert.ok(!Object.hasOwn(w.config().fields[1], 'color'));
  assert.equal((await run(w, 'adam', 'changeDetail', { detail: 'Room', color: 'chartreuse' })).code, 'badChoice');
});

test('change-message: only the words the email can fill in', async () => {
  const w = ready();
  const bad = await run(w, 'adam', 'changeMessage', { message: '{persn} wants {field}' });
  assert.equal(bad.summary, '⛔ **Not changed**\n- **Why:** The email can only fill in {person}, {field}, {old}, {new} and {ticket}. {persn} cannot be filled in.');
  const r = await run(w, 'adam', 'changeMessage', { message: 'Please check {field} on {ticket}.', yesButton: 'Looks good' });
  assert.equal(r.summary, [
    "✅ **Email words saved**",
    "- **Project:** EVT",
    "- **Email opens with:** \"Please check {field} on {ticket}.\"",
    "- **Buttons:** Looks good / Decline",
  ].join('\n'));
});

test('two saves at once: one wins, the other is told and nothing is lost', async () => {
  const w = ready();
  const both = await Promise.all([
    run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is', value: 'Hall B', teams: 'Catering' }),
    run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is', value: 'Hall C', teams: 'Rooms' }),
  ]);
  assert.deepEqual(both.map((r) => r.code ?? r.outcome).sort(), ['conflict', 'saved']);
  assert.equal(version(w), 2);
});

test('conditions in plain words', () => {
  assert.deepEqual(['over', 'More than', 'if greater than', 'under', 'equals', 'any change', 'anything else'].map(conditionOf), ['above', 'above', 'above', 'below', 'is', 'changes', 'other']);
});

test('the manifest offers every setup action to the agent, and every write asks first', () => {
  const manifest = readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const keys = { getSetup: 'get-setup', canSetUp: 'can-set-up', setUpProject: 'set-up-project', addRule: 'add-rule', changeRule: 'change-rule', addTeam: 'add-team', changeTeam: 'change-team', addDetail: 'add-detail', changeDetail: 'change-detail', removeItem: 'remove-item', changeMessage: 'change-message' };
  assert.deepEqual(Object.keys(keys), SETUP_ACTIONS);
  for (const [handler, key] of Object.entries(keys)) {
    const block = manifest.split(/\n    - key: /).find((b) => b.startsWith(`${key}\n`));
    assert.ok(block, `${key} is an action`);
    const reads = ['getSetup', 'canSetUp'].includes(handler);
    assert.match(block, reads ? /actionVerb: GET/ : /actionVerb: (CREATE|UPDATE|DELETE)/);
    // The planner reads these words: each write names the read-only check that comes first.
    if (!reads) assert.match(block, /\n      description: Call (get-setup|can-set-up) first/, `${key} names its check`);
    assert.match(manifest, new RegExp(`\\n        - ${key}\\n`), `${key} is offered to the agent`);
    assert.match(manifest, new RegExp(`handler: index\\.${handler}\\n`));
    assert.match(index, new RegExp(`export const ${handler} = `));
  }
});

test('"is not" and "is empty": add-rule and change-rule read the plain words, and "is empty" takes no value', async () => {
  const w = ready();
  assert.equal(conditionOf('is not'), 'isnot');
  assert.equal(conditionOf('anything but'), 'isnot');
  assert.equal(conditionOf('is empty'), 'empty');
  assert.equal(conditionOf('when cleared'), 'empty');
  const not = await run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is not', value: 'Hall A', teams: 'Rooms' });
  assert.equal(not.outcome, 'saved');
  assert.deepEqual(w.config().rules.at(-1), { id: 'rule-4', field: 'customfield_2', op: 'isnot', value: 'Hall A', needs: ['rooms'] });
  assert.match(not.summary, /- \*\*Rule 4:\*\* when Room is not Hall A, the change waits for Rooms\./);
  const empty = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'is empty', teams: 'Catering' });
  assert.deepEqual(w.config().rules.at(-1), { id: 'rule-5', field: 'customfield_1', op: 'empty', value: '', needs: ['catering'] });
  assert.match(empty.summary, /when Guests is empty, the change waits for Catering\./);
  // Extra conditions, in the words the person uses.
  const both = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '50', teams: 'Catering', andOr: 'and', more: 'Room is not Hall A; Day is empty' });
  assert.deepEqual(w.config().rules.at(-1).more, [{ field: 'customfield_2', op: 'isnot', value: 'Hall A', join: 'and' }, { field: 'duedate', op: 'empty', value: '', join: 'and' }]);
  assert.match(both.summary, /when Guests is above 50 and Room is not Hall A and Day is empty, the change waits for Catering\./);
  assert.equal((await run(w, 'ann', 'getSetup')).rules.find((x) => x.id === 'rule-6').text, 'when Guests is above 50 and Room is not Hall A and Day is empty, the change waits for Catering.');
  // "is empty" with a value, and "is not" without one, are refused and nothing is saved.
  const before = version(w);
  const withValue = await run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is empty', value: 'Hall A', teams: 'Rooms' });
  assert.equal(withValue.code, 'noValue');
  assert.match(withValue.summary, /"Is empty" takes no value, so leave the value out for Room\./);
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is not', teams: 'Rooms' })).code, 'empty');
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '9', teams: 'Rooms', more: 'Day is empty today' })).code, 'noValue');
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '9', teams: 'Rooms', more: 'Room is not' })).code, 'empty');
  assert.equal(version(w), before);
  // change-rule: to "is empty" drops the old value; a value given with it is refused.
  assert.equal((await run(w, 'adam', 'changeRule', { rule: 'rule-4', condition: 'is empty', value: 'x' })).code, 'noValue');
  const changed = await run(w, 'adam', 'changeRule', { rule: 'rule-4', condition: 'is empty' });
  assert.equal(changed.outcome, 'saved');
  assert.deepEqual(w.config().rules.find((r) => r.id === 'rule-4'), { id: 'rule-4', field: 'customfield_2', op: 'empty', value: '', needs: ['rooms'] });
  assert.match((await run(w, 'ann', 'getSetup')).summary, /- \*\*Rule 4:\*\* when Room is empty, the change waits for Rooms\./);
});

test('get-setup numbers rules as the Rules tab shows them, an "any other change" rule where it sits, so rule 4 is the same row in both', async () => {
  const w = ready();
  const config = w.config();
  // As saved: Day's "any other change" rule comes before Day's "changes" rule, and the Rules tab shows them so.
  const rules = [...config.rules, { id: 'rule-4', field: 'duedate', op: 'other', value: '', needs: [] }, { id: 'rule-5', field: 'duedate', op: 'changes', value: '', needs: ['rooms'] }];
  w.kvs.data.set('config:100', { ...config, rules });
  assert.deepEqual(listed(rules).map((r) => r.id), rules.map((r) => r.id), 'the saved order, which is the Rules tab order');
  const r = await run(w, 'ann', 'getSetup');
  assert.deepEqual(r.rules.map((x) => [x.number, x.id]), rules.map((x, i) => [i + 1, x.id]));
  assert.match(r.summary, /- \*\*Rule 4:\*\* any other change to Day saves right away\.\n- \*\*Rule 5:\*\* when Day changes, the change waits for Rooms\./);
  // "change rule 5" changes the fifth row of the Rules tab. The saved order is left as it was.
  await run(w, 'adam', 'changeRule', { rule: '5', teams: 'Catering' });
  assert.deepEqual(w.config().rules.map((x) => x.id), ['r1', 'r2', 'r3', 'rule-4', 'rule-5']);
  assert.deepEqual(w.config().rules.find((x) => x.id === 'rule-5').needs, ['catering']);
  assert.equal((await run(w, 'adam', 'removeItem', { kind: 'rule', which: '4' })).outcome, 'saved');
  assert.deepEqual(w.config().rules.map((x) => x.id), ['r1', 'r2', 'r3', 'rule-5'], 'rule 4 was the fourth row');
});

test('set-up-project: a template, its sample tickets, a group for a template team and one more rule, in one save', async () => {
  const w = world();
  w.kvs.data.set('demo-project', { projectId: '100', key: 'EVT' }); // sample tickets go only in the demo project
  const r = await run(w, 'adam', 'setUpProject', { template: 'events', addSamples: 'yes', teams: 'Catering:food; Security', rules: 'Guests above 100 needs Security, Catering' });
  assert.deepEqual([r.outcome, r.changed, r.project], ['saved', true, 'EVT']);
  const c = w.config();
  assert.equal(c.version, 1, 'one save, through the Rules page checks; the samples did not save again');
  assert.deepEqual(c.fields.map((f) => f.name), ['Guests', 'Start time', 'Room']);
  assert.deepEqual(c.teams.map((t) => [t.name, t.groupId]), [['Catering', 'food'], ['Room setup', null], ['Entertainment', null], ['Security', null]]);
  assert.equal(c.teams[0].sampleName, 'Sam Ortiz', 'a template team keeps its sample person');
  assert.deepEqual(c.rules.map((x) => x.id), ['event-1', 'event-2', 'event-3', 'event-4', 'rule-5']);
  assert.equal(w.keys('samples:100:').length, 6, 'three sample tickets and their blockers');
  const lines = r.summary.split('\n');
  assert.equal(lines[0], '✅ **EVT is set up**');
  assert.ok(lines.includes('- **Template:** Event booking'));
  assert.ok(lines.includes('- **Teams:** Catering, Room setup, Entertainment and Security'));
  assert.ok(lines.includes('- **Rule 5:** when Guests goes above 100, the change waits for Security and Catering.'), 'numbered as on the Rules tab');
  assert.ok(lines.includes('- **Sample tickets:** 3 added, to try it with'));
  assert.ok(lines.includes('- **Note:** No Jira group yet for Room setup, Entertainment and Security, so nobody gets their email. Link one on the Rules tab, or ask me.'));
});

test('set-up-project: no template, details by Jira name or new, teams with groups and rules in add-rule words', async () => {
  const w = world();
  const fields = w.fields.length;
  const bad = await run(w, 'adam', 'setUpProject', { details: 'Budget; Room', teams: 'Finance:food', rules: 'Budget above 5000 needs Kitchen' });
  assert.equal(bad.code, 'unknown', 'an unknown team is refused');
  assert.deepEqual([w.fields.length, w.config()], [fields, undefined], 'before any field is made, and nothing is saved');
  assert.equal((await run(w, 'adam', 'setUpProject', { details: 'Budget', rules: 'Budget above lots needs Finance' })).code, 'noChoices', 'no teams yet');
  assert.equal((await run(w, 'adam', 'setUpProject', { details: 'Budget', teams: 'Finance', rules: 'Budget above lots needs Finance' })).code, 'number');
  assert.equal((await run(w, 'adam', 'setUpProject', { details: 'Budget', teams: 'Finance', rules: 'Budget above 5000 for Finance' })).code, 'ruleWords');
  assert.equal(w.fields.length, fields, 'still no field made');

  const r = await run(w, 'adam', 'setUpProject', { template: 'none', details: 'Budget; room', teams: 'Finance:food, Rooms : rooms', rules: 'Budget above 5000 needs Finance; Room changes needs Rooms, Finance; Budget any other change needs nobody' });
  assert.equal(r.outcome, 'saved');
  const c = w.config();
  assert.equal(c.version, 1);
  assert.deepEqual(c.fields.map((f) => [f.name, f.source]), [['Budget', 'ours'], ['Room', 'jira']]);
  assert.equal(c.fields[1].id, 'customfield_2', 'the Jira field called Room');
  assert.match(c.fields[0].id, /^customfield_\d+$/, 'a new field of ours, with the id Jira gave it');
  assert.deepEqual(c.teams.map((t) => [t.name, t.groupId]), [['Finance', 'food'], ['Rooms', 'rooms']]);
  assert.deepEqual(c.rules.map((x) => [x.field, x.op, x.value, x.needs]), [
    [c.fields[0].id, 'other', '', []],
    ['customfield_2', 'other', '', ['asker']],
    [c.fields[0].id, 'above', '5000', [c.teams[0].id]],
    ['customfield_2', 'changes', '', [c.teams[1].id, c.teams[0].id]],
  ]);
  assert.match(r.summary, /- \*\*Template:\*\* None, only the details you named/);
  assert.doesNotMatch(r.summary, /Sample tickets|No Jira group/);
});

test('set-up-project: a project that is set up already is refused unless the person says replace', async () => {
  const w = ready();
  const before = JSON.stringify(w.config());
  const r = await run(w, 'adam', 'setUpProject', { template: 'it service desk' });
  assert.deepEqual([r.code, r.changed], ['alreadySetUp', false]);
  assert.equal(r.summary, 'ℹ️ **Already set up**\n- **Why:** EVT is set up already, with 3 details, 3 teams and 3 rules.\n- **Next step:** Add to it, or replace it? Replace removes every detail, team and rule it has now.');
  assert.equal(JSON.stringify(w.config()), before);
  const again = await run(w, 'adam', 'setUpProject', { template: 'software release', replace: 'yes' });
  assert.equal(again.outcome, 'saved');
  const c = w.config();
  assert.deepEqual(c.teams.map((t) => t.id), ['testing', 'support', 'marketing']);
  assert.deepEqual(c.rules.map((x) => x.id), ['release-1', 'release-2']);
  assert.ok(!c.rules.some((x) => x.id === 'r1') && !c.teams.some((t) => t.id === 'catering'), 'the old setup is gone');
  assert.equal(c.message, JSON.parse(before).message, 'the email words stay');
});

test('after the Already set up card, replace no (or add) adds to the setup and never shows the card again', async () => {
  const w = ready();
  const before = w.config();
  // The answer "add" with only a team and a rule: the details are there already, so no template is needed.
  const ask = { replace: 'add', teams: 'Security', rules: 'Guests above 100 needs Security' };
  const check = await call(w, 'adam', 'canSetUp', ask);
  assert.equal(check.outcome, 'ready');
  assert.match(check.summary, /- \*\*Note:\*\* This adds to what EVT has now\. Nothing there is removed\./);
  assert.equal((await call(w, 'adam', 'setUpProject', ask)).outcome, 'saved');
  const c = w.config();
  assert.deepEqual(c.teams.map((t) => t.id).slice(0, 3), before.teams.map((t) => t.id), 'the old teams stay');
  assert.deepEqual(c.rules.slice(0, 3).map((r) => r.id), before.rules.map((r) => r.id), 'the old rules stay');
  assert.deepEqual([c.teams.at(-1).name, c.rules.length], ['Security', 4]);
  // no means add too; nothing new to add is refused plainly, not with the card again.
  assert.equal((await call(w, 'adam', 'canSetUp', { replace: 'no' })).code, 'nothing');
  assert.equal((await call(w, 'adam', 'canSetUp', { replace: 'maybe' })).code, 'badChoice');
});

test('set-up-project: only a project or Jira admin, and unclear asks are refused before anything is made', async () => {
  const w = world();
  for (const user of ['ann', 'eve']) {
    const r = await run(w, user, 'setUpProject', { template: 'events', addSamples: 'yes' });
    assert.deepEqual([r.code, r.changed], ['notAdmin', false]);
  }
  assert.equal((await run(w, 'jo', 'setUpProject', { template: 'none', addSamples: 'yes' })).code, 'samplesNeedTemplate');
  assert.equal((await run(w, 'jo', 'setUpProject', {})).code, 'setUpNothing');
  assert.equal((await run(w, 'jo', 'setUpProject', { template: 'gardening' })).code, 'badChoice');
  assert.deepEqual([w.config(), w.issues.size, w.keys('samples:').length], [undefined, 0, 0]);
  assert.equal((await run(w, 'jo', 'setUpProject', { template: 'web shop' })).outcome, 'saved', 'a Jira admin may');
});

test('set-up-project: sample tickets on a real project are steered to the demo project, before anything is made', async () => {
  const w = world();
  for (const name of ['canSetUp', 'setUpProject']) {
    const r = await run(w, 'adam', name, { template: 'events', addSamples: 'yes' });
    assert.equal(r.code, 'samplesDemo');
    assert.equal(r.summary, '❓ **I need one more thing**\n- **Why:** Sample tickets go only in a demo project, so EVT keeps just its real work. On the Get started page, pick Try it with sample data. I can set up EVT without them.');
  }
  assert.deepEqual([w.config(), w.issues.size], [undefined, 0]);
  assert.equal((await run(w, 'adam', 'setUpProject', { template: 'events', addSamples: 'no' })).outcome, 'saved', 'without them it goes ahead');
});

test('can-set-up shows what set-up-project would make, and changes nothing', async () => {
  const w = world();
  w.kvs.data.set('demo-project', { projectId: '100', key: 'EVT' });
  const fields = w.fields.length;
  const r = await call(w, 'adam', 'canSetUp', { template: 'event booking', addSamples: 'yes', teams: 'Catering:food; Security', rules: 'Guests above 100 needs Security, Catering' });
  assert.deepEqual([r.outcome, r.canSetUp, r.changed, r.project], ['ready', true, false, 'EVT']);
  const lines = r.summary.split('\n');
  assert.equal(lines[0], '⚠️ **Before you confirm**');
  assert.ok(lines.includes('- **Template:** Event booking'));
  assert.ok(lines.includes('- **Details:** Guests, Start time and Room'));
  assert.ok(lines.includes('- **Teams:** Catering, Room setup, Entertainment and Security'));
  assert.ok(lines.includes('- **Rule 5:** when Guests goes above 100, the change waits for Security and Catering.'));
  assert.ok(lines.includes('- **Sample tickets:** Added after the setup, to try it with'));
  assert.equal(lines.at(-1), '- **Next step:** Nothing has changed yet. Say yes and I will set it up.');
  assert.deepEqual([w.config(), w.fields.length, w.issues.size], [undefined, fields, 0], 'no setup, no Jira field, no ticket');
  // Replace is said out loud.
  const v = ready();
  const again = await call(v, 'adam', 'canSetUp', { template: 'web shop', replace: 'yes' });
  assert.match(again.summary, /- \*\*Note:\*\* This replaces every detail, team and rule EVT has now\. The email words stay\./);
});

test('the already set up card counts in plain words: 1 detail, 1 team, 1 rule', async () => {
  const w = ready();
  const config = w.config();
  w.kvs.data.set('config:100', { ...config, fields: config.fields.slice(0, 1), teams: config.teams.slice(0, 1), rules: config.rules.slice(0, 1) });
  const r = await call(w, 'adam', 'canSetUp', {});
  assert.match(r.summary, /- \*\*Why:\*\* EVT is set up already, with 1 detail, 1 team and 1 rule\.\n/);
  w.kvs.data.set('config:100', { ...config, teams: [] });
  assert.match((await call(w, 'adam', 'canSetUp', {})).summary, /with 3 details, 0 teams and 3 rules\./);
});

test('B1: "Set up project EVT with the Event booking template" on a set up project is refused by the check, before any confirm box', async () => {
  const w = ready();
  const before = JSON.stringify(w.config());
  const r = await call(w, 'adam', 'canSetUp', { template: 'Event booking' });
  assert.deepEqual([r.code, r.changed], ['alreadySetUp', false]);
  assert.match(r.summary, /^ℹ️ \*\*Already set up\*\*\n- \*\*Why:\*\* EVT is set up already/);
  assert.equal(w.keys('whatif:').length, 0, 'a refused check leaves no note');
  // The first step of "Set up EVT": the project alone gives the same card, which asks one question.
  const first = await call(w, 'adam', 'canSetUp', {});
  assert.equal(first.summary, 'ℹ️ **Already set up**\n- **Why:** EVT is set up already, with 3 details, 3 teams and 3 rules.\n- **Next step:** Add to it, or replace it? Replace removes every detail, team and rule it has now.');
  // "Help me set up Ok to Change" from the EVT page: no project named, so the page's project, and the same card.
  const fromPage = await answerSetup(w.server('adam').rovoSetup, 'canSetUp', { context: { jira: { projectKey: 'EVT' } } }, { accountId: 'adam' });
  assert.equal(fromPage.summary, first.summary);
  // Even if the agent skipped the check, the write says the same and saves nothing.
  assert.equal((await call(w, 'adam', 'setUpProject', { template: 'Event booking' })).code, 'alreadySetUp');
  assert.equal(JSON.stringify(w.config()), before);
});

test('set-up-project needs a fresh can-set-up by the same person, for the same inputs', async () => {
  const w = world();
  const ask = { template: 'events', teams: 'Catering:food' };
  const none = await call(w, 'adam', 'setUpProject', ask);
  assert.deepEqual([none.code, none.changed], ['checkFirst', false]);
  assert.equal(none.summary, '⛔ **Not changed**\n- **Why:** I have not shown you yet what this setup of EVT would make, or it was more than 10 minutes ago. I check that first with can-set-up, then ask again.');
  assert.equal(w.config(), undefined);
  // Someone else's check, or a check of other inputs, does not count.
  await call(w, 'jo', 'canSetUp', ask);
  assert.equal((await call(w, 'adam', 'setUpProject', ask)).code, 'checkFirst');
  await call(w, 'adam', 'canSetUp', { template: 'events' });
  assert.equal((await call(w, 'adam', 'setUpProject', ask)).code, 'checkFirst');
  // Too old.
  await call(w, 'adam', 'canSetUp', ask);
  w.time += 11 * 60_000;
  assert.equal((await call(w, 'adam', 'setUpProject', ask)).code, 'checkFirst');
  assert.equal(w.config(), undefined, 'nothing was made on the way');
  // Fresh, with the same inputs in other letters: saved, and the note is used up.
  await call(w, 'adam', 'canSetUp', ask);
  w.time += 9 * 60_000;
  assert.equal((await call(w, 'adam', 'setUpProject', { template: 'Events', teams: 'catering:food' })).outcome, 'saved');
  assert.equal(w.keys('whatif:adam:setup-').length, 0);
});

test('every action description fits Forge\'s 255 characters, and every input description fits 100', async () => {
  const { parse } = await import('yaml');
  const manifest = parse(readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8'));
  for (const a of manifest.modules.action) {
    assert.ok(a.description.length <= 255, `${a.key}: ${a.description.length}`);
    for (const [k, input] of Object.entries(a.inputs ?? {})) {
      assert.ok(input.description.length <= 100, `${a.key}.${k}`);
      assert.doesNotMatch(input.title, /:/, `${a.key}.${k} title`);
    }
  }
});
