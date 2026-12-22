import assert from 'node:assert/strict';
import test from 'node:test';
import { checklistRows, doneCount, doneLine, firstOpen, ownRules, stepsDone, walkRows, withDetails, withRule, withTeam } from './model.js';

const empty = { version: 0, fields: [], teams: [], rules: [], message: '', buttons: { yes: 'Confirm', no: 'Decline' } };
const guests = { id: 'customfield_1', name: 'Guests', source: 'jira' };
const day = { id: 'duedate', name: 'Due date', source: 'jira' };

test('steps: what is saved here ticks at once; only the server knows about a try', () => {
  assert.deepEqual(stepsDone(null, { project: true, try: true }), { project: true, details: false, teams: false, rules: false, try: true });
  let c = withDetails(empty, [guests]);
  assert.deepEqual(stepsDone(c, { try: false }), { project: true, details: true, teams: false, rules: false, try: false });
  assert.equal(ownRules(c).length, 0, 'the "any other change" rule a detail starts with is not one of yours');
  c = withTeam(c, { name: 'Catering', groupId: 'g1' }, 'team-1');
  c = withRule(c, { field: guests.id, op: 'above', value: ' 30 ', team: 'team-1' });
  const done = stepsDone(c, { try: true });
  assert.equal(doneCount(done), 5);
  assert.deepEqual(c.rules.at(-1), { id: 'rule-2', field: guests.id, op: 'above', value: '30', needs: ['team-1'] });
  assert.equal(stepsDone({ ...c, teams: [...c.teams, { id: 't2', name: 'Rooms', groupId: null }] }).teams, false, 'every team needs a group');
});

test('walk: the first step not done opens; done ones fold to a line; a picked project counts as step 1', () => {
  assert.equal(firstOpen({}), 0);
  assert.equal(firstOpen({}, true), 1);
  assert.equal(firstOpen({ project: true, details: true, teams: false }), 2);
  assert.equal(firstOpen({ project: true, details: true, teams: true, rules: true, try: true }), 4);
  assert.deepEqual(walkRows({ details: true }, 2, true).map((r) => r.state), ['done', 'done', 'open', 'todo', 'todo']);
  assert.deepEqual(walkRows({}, 0, true).map((r) => r.state), ['open', 'todo', 'todo', 'todo', 'todo']);
  assert.deepEqual(checklistRows({ project: true }, true).map((r) => r.state), ['done', 'working', 'todo', 'todo', 'todo']);
  assert.deepEqual(checklistRows({ project: true }, false).map((r) => r.state), ['done', 'todo', 'todo', 'todo', 'todo']);
});

test('details: exactly the picked ones, each new one with its standard rule; teams and rules refuse what is missing or taken', () => {
  const two = withDetails(empty, [guests, day]);
  assert.deepEqual([two.fields.map((f) => f.id), two.rules.length], [[guests.id, day.id], 2]);
  const one = withDetails(two, [day]);
  assert.deepEqual([one.fields.map((f) => f.id), one.rules.map((r) => r.field)], [[day.id], [day.id]]);
  assert.equal(withTeam(empty, { name: ' ', groupId: 'g1' }, 'x'), null);
  assert.equal(withTeam(empty, { name: 'Catering' }, 'x'), null);
  const t = withTeam(empty, { name: 'Catering', groupId: 'g1' }, 'x');
  assert.equal(withTeam(t, { name: 'catering', groupId: 'g2' }, 'y'), null, 'a name in use');
  assert.equal(withTeam(t, { name: 'Food', groupId: 'g1' }, 'y'), null, 'a group in use');
  assert.equal(withRule(empty, { field: guests.id, op: 'above', value: '30' }), null, 'a rule needs a team');
  assert.equal(withRule(empty, { field: guests.id, op: 'changes', value: 'x', team: 'x' }).rules[0].value, '', 'changes takes no value');
  const counts = (n, kind) => `${n} ${kind}s`;
  assert.deepEqual(['project', 'details', 'teams', 'rules', 'try'].map((k) => doneLine(k, t, { label: 'Events (EVT)' }, counts)), ['Events (EVT)', '', 'Catering', '0 rules', '']);
});
