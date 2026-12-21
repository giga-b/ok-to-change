import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SETUP_ACTIONS, answerSetup, conditionOf } from './rovo-setup.js';
import { ready } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

const TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield';
/** One Rovo action, as this person, with the project named in the chat unless the payload says otherwise. */
const run = (w, user, name, payload = {}) => answerSetup(w.server(user).rovoSetup, name, { project: 'EVT', ...payload }, { accountId: user });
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
  assert.match(r.summary, /^In EVT, the watched details are Guests, Room and Day\. The teams are Catering, Rooms and Nobody\. There are 3 rules\./);
  assert.match(r.summary, /Only a project admin can change these\.$/);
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
  assert.equal(r.summary, 'Saved in EVT. Rule 4: when Guests goes above 50, the change waits for Catering and Rooms. Note: Rule 1 already covers this.');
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
  assert.equal(a.summary, 'There is no watched detail called "Attendees" in EVT. Choices: Guests, Room and Day. Nothing was changed.');
  const b = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: 'Security' });
  assert.match(b.summary, /no team called "Security" in EVT\. Choices: Catering, Rooms and Nobody\./);
  const c = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'roughly', value: '40', teams: 'Catering' });
  assert.equal(c.code, 'badChoice');
  assert.match(c.summary, /Choices: changes, above, below, is and any other change/);
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: '' })).code, 'needTeams');
  assert.equal(version(w), 1);
});

test('add-rule: an unclear name is refused and lists only the names it could be', async () => {
  const w = ready();
  w.groups.setup = ['rob'];
  await run(w, 'adam', 'addTeam', { name: 'Room setup', group: 'setup' });
  const r = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: 'room' });
  assert.deepEqual([r.code, r.changed], ['ambiguous', false]);
  assert.equal(r.summary, '"room" could be more than one team in EVT: Rooms and Room setup. Say which one. Nothing was changed.');
  // An exact name always wins over a partial one.
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: '40', teams: 'Rooms' })).outcome, 'saved');
});

test('only people who may edit the Rules page may write, and they get a plain refusal', async () => {
  const w = ready();
  for (const user of ['ann', 'eve']) {
    const r = await run(w, user, 'addRule', { detail: 'Room', condition: 'changes', teams: 'Catering' });
    assert.deepEqual([r.code, r.changed], ['notAdmin', false]);
    assert.equal(r.summary, 'Only a project admin can change the rules in EVT. Nothing was changed. You can still ask me what the rules are.');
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
  assert.equal(dup.summary, 'EVT already has that rule. Rule 1: when Guests goes above 30, the change waits for Catering, Rooms and every blocking ticket to be done. Nothing was changed.');
  const nan = await run(w, 'adam', 'addRule', { detail: 'Guests', condition: 'above', value: 'lots', teams: 'Catering' });
  assert.equal(nan.code, 'number');
  assert.match(nan.summary, /needs a number for Guests/);
  assert.equal((await run(w, 'adam', 'addRule', { detail: 'Room', condition: 'is', teams: 'Catering' })).code, 'empty');
  assert.equal((await run(w, 'adam', 'changeRule', { rule: 'r2', condition: 'below' })).code, 'empty');
  assert.equal(version(w), 1);
});

test('change-rule: by id or number, only what is given changes, read back from storage', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'changeRule', { rule: 'r2', teams: 'Catering, blockers' });
  assert.deepEqual(w.config().rules[1], { id: 'r2', field: 'customfield_2', op: 'changes', value: '', needs: ['catering', 'blockers'] });
  assert.equal(r.summary, 'Saved in EVT. Now Rule 2: when Room changes, the change waits for Catering and every blocking ticket to be done.');
  const n = await run(w, 'adam', 'changeRule', { rule: 'rule 1', value: '40' });
  assert.match(n.summary, /Rule 1: when Guests goes above 40/);
  const gone = await run(w, 'adam', 'changeRule', { rule: '9', value: '1' });
  assert.equal(gone.code, 'unknown');
  assert.match(gone.summary, /Choices: Rule 1: .*, Rule 2: .* and Rule 3: any other change to Guests saves right away\./);
  assert.equal((await run(w, 'adam', 'changeRule', { rule: 'r2' })).code, 'nothing');
});

test('remove: a rule, a team (out of its rules too) and a detail (with its rules)', async () => {
  const w = ready();
  const rule = await run(w, 'adam', 'removeItem', { kind: 'rule', which: '2' });
  assert.equal(rule.summary, 'Saved in EVT. This rule is gone: when Room changes, the change waits for Rooms. Rules left: 2.');
  const team = await run(w, 'adam', 'removeItem', { kind: 'team', which: 'catering' });
  assert.equal(team.summary, 'Saved in EVT. Team Catering is gone. It was taken out of 1 rule.');
  assert.deepEqual(w.config().rules[0].needs, ['rooms', 'blockers']);
  const detail = await run(w, 'adam', 'removeItem', { kind: 'detail', which: 'Guests' });
  assert.equal(detail.summary, 'Saved in EVT. Guests is no longer watched. Its 2 rules were removed too.');
  assert.deepEqual([w.config().fields.map((f) => f.id), w.config().rules], [['customfield_2', 'duedate'], []]);
  assert.equal((await run(w, 'adam', 'removeItem', { kind: 'page', which: 'x' })).code, 'badChoice');
});

test('remove: a team a waiting change needs stays, as on the Rules page', async () => {
  const w = ready();
  await w.ask();
  const r = await run(w, 'adam', 'removeItem', { kind: 'team', which: 'Catering' });
  assert.deepEqual([r.code, r.summary], ['busy', 'Catering is used by a change waiting on EVT-1. Finish or cancel that change first. Nothing was changed.']);
  assert.ok(w.config().teams.some((t) => t.id === 'catering'));
});

test('add-team and change-team: group by exact name, icon and color from the lists', async () => {
  const w = ready();
  w.groups.kitchen = ['cat'];
  w.groups['kitchen-staff'] = ['cat'];
  const fuzzy = await run(w, 'adam', 'addTeam', { name: 'Kitchen', group: 'kitch' });
  assert.equal(fuzzy.code, 'unknownGroup');
  assert.match(fuzzy.summary, /Groups that match: kitchen and kitchen-staff\./);
  assert.equal((await run(w, 'adam', 'addTeam', { name: 'Kitchen', group: 'food' })).code, 'groupUsed');
  assert.equal((await run(w, 'adam', 'addTeam', { name: 'Kitchen', icon: 'pizza' })).code, 'badChoice');
  assert.equal((await run(w, 'adam', 'addTeam', { name: 'catering' })).code, 'teamExists');
  const r = await run(w, 'adam', 'addTeam', { name: 'Kitchen', group: 'kitchen', icon: 'food', color: 'green' });
  assert.equal(r.summary, 'Saved in EVT. Team Kitchen is added, with icon food and color green. Its members come from a Jira group.');
  const made = w.config().teams.at(-1);
  assert.deepEqual([made.name, made.groupId, made.icon, made.color], ['Kitchen', 'kitchen', 'food', 'green']);
  assert.match(made.id, /^team-/);
  const bare = await run(w, 'adam', 'addTeam', { name: 'Bar' });
  assert.match(bare.summary, /color lime\. It has no Jira group yet, so nobody can confirm for Bar\./);
  const c = await run(w, 'adam', 'changeTeam', { team: 'Bar', newName: 'Drinks', group: 'kitchen-staff', color: 'grey' });
  assert.equal(c.summary, 'Saved in EVT. Team Drinks now has icon user and color gray. Its members come from a Jira group.');
  assert.equal((await run(w, 'adam', 'changeTeam', { team: 'Drinks', newName: 'Kitchen' })).code, 'teamExists');
});

test('add-detail: picks a Jira field by name, or makes a new one only when asked', async () => {
  const w = ready();
  const none = await run(w, 'adam', 'addDetail', { name: 'Budget' });
  assert.equal(none.code, 'noField');
  assert.equal(none.summary, 'There is no Jira field called "Budget" that Ok to Change can watch. Fields you can pick: none yet. Or ask me to make a new detail called Budget. Nothing was changed.');
  assert.equal((await run(w, 'adam', 'addDetail', { name: 'guests' })).code, 'detailExists');
  w.fields.push({ id: 'customfield_3', name: 'Budget', schema: { custom: TEXT, type: 'string' } });
  const r = await run(w, 'adam', 'addDetail', { name: 'budget', icon: 'cash', color: 'lime' });
  assert.equal(r.summary, 'Saved in EVT. Budget is now watched, with icon cash and color lime. Rule 4: any other change to Budget waits for the person asking.');
  assert.deepEqual(w.config().fields.at(-1), { id: 'customfield_3', name: 'Budget', icon: 'cash', color: 'lime', source: 'jira', type: 'string' });
  const made = await run(w, 'adam', 'addDetail', { name: 'Tables', makeNew: true });
  assert.equal(made.outcome, 'saved');
  assert.deepEqual(w.config().fields.at(-1).name, 'Tables');
  assert.equal(w.config().fields.at(-1).source, 'ours');
});

test('change-detail: icon and color, and "none" takes the color away', async () => {
  const w = ready();
  const r = await run(w, 'adam', 'changeDetail', { detail: 'Room', icon: 'pin', color: 'teal' });
  assert.equal(r.summary, 'Saved in EVT. Room now has icon pin and color teal.');
  const off = await run(w, 'adam', 'changeDetail', { detail: 'Room', color: 'none' });
  assert.equal(off.summary, 'Saved in EVT. Room now has icon pin and no color.');
  assert.ok(!Object.hasOwn(w.config().fields[1], 'color'));
  assert.equal((await run(w, 'adam', 'changeDetail', { detail: 'Room', color: 'chartreuse' })).code, 'badChoice');
});

test('change-message: only the words the email can fill in', async () => {
  const w = ready();
  const bad = await run(w, 'adam', 'changeMessage', { message: '{persn} wants {field}' });
  assert.equal(bad.summary, 'The email can only fill in {person}, {field}, {old}, {new} and {ticket}. {persn} cannot be filled in. Nothing was changed.');
  const r = await run(w, 'adam', 'changeMessage', { message: 'Please check {field} on {ticket}.', yesButton: 'Looks good' });
  assert.equal(r.summary, 'Saved in EVT. The email now opens with: "Please check {field} on {ticket}." The buttons say Looks good and Decline.');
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
  const keys = { getSetup: 'get-setup', addRule: 'add-rule', changeRule: 'change-rule', addTeam: 'add-team', changeTeam: 'change-team', addDetail: 'add-detail', changeDetail: 'change-detail', removeItem: 'remove-item', changeMessage: 'change-message' };
  assert.deepEqual(Object.keys(keys), SETUP_ACTIONS);
  for (const [handler, key] of Object.entries(keys)) {
    const block = manifest.split(/\n    - key: /).find((b) => b.startsWith(`${key}\n`));
    assert.ok(block, `${key} is an action`);
    assert.match(block, handler === 'getSetup' ? /actionVerb: GET/ : /actionVerb: (CREATE|UPDATE|DELETE)/);
    assert.match(manifest, new RegExp(`\\n        - ${key}\\n`), `${key} is offered to the agent`);
    assert.match(manifest, new RegExp(`handler: index\\.${handler}\\n`));
    assert.match(index, new RegExp(`export const ${handler} = `));
  }
});
