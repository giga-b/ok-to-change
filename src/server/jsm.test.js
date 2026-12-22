// Jira Service Management: a service project, the IT service desk template, and Priority as a watched detail.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { logSide } from './jira.js';
import { createRovoActions } from './rovo.js';
import { answerSetup } from './rovo-setup.js';
import { TEMPLATES } from './setup.js';
import { world } from './testkit.js';

test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
const mainId = (w) => w.keys('sample:').map((k) => [k.slice(7), w.kvs.data.get(k)]).find(([, s]) => s.main)[0];

/** A company-managed service project as Jira describes it: no Task, and a Change type listed first. */
function service({ teamManaged = false } = {}) {
  const w = world();
  w.jiraAdmins.push('adam');
  w.project = {
    ...w.project, projectTypeKey: 'service_desk', simplified: teamManaged,
    issueTypes: [{ id: '20', name: 'Change', subtask: false }, { id: '21', name: 'Service request', subtask: false }, { id: '22', name: 'Sub-task', subtask: true }],
  };
  w.fields.push({ id: 'priority', name: 'Priority', schema: { system: 'priority', type: 'priority' } });
  w.made = [];
  w.intercept = (who, method, path, body) => {
    if (method === 'POST' && path === '/rest/api/3/issue') w.made.push(body.fields.issuetype.id);
  };
  return w;
}

test('itsm template: Priority, Due date and Affected users, three teams, three rules', () => {
  const t = TEMPLATES.itsm;
  assert.deepEqual(t.fields.map((f) => [f.key, f.kind]), [['priority', 'priority'], ['due', 'duedate'], ['users', 'ours']]);
  assert.deepEqual(t.teams.map((x) => x.id), ['service-desk', 'network', 'change-board']);
  assert.deepEqual(t.rules.map((r) => [r.field, r.op, r.value, r.needs]), [
    ['priority', 'changes', '', ['change-board']], ['users', 'above', '50', ['network', 'change-board']], ['due', 'changes', '', ['service-desk']],
  ]);
});

test('a service project takes the IT service desk samples, and is told about the portal', async () => {
  const w = service();
  const added = await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  assert.deepEqual(added, { added: 3, notes: ['service-portal'] });
  // Six tickets, all as a plain request type, never as Change.
  assert.deepEqual([w.made.length, [...new Set(w.made)]], [6, ['21']]);
  const config = w.config();
  assert.deepEqual(config.fields.map((f) => [f.name, f.type, f.source]), [['Priority', 'priority', 'jira'], ['Due date', 'date', 'jira'], ['Affected users', 'string', 'ours']]);
  assert.deepEqual(config.fields.slice(0, 2).map((f) => f.id), ['priority', 'duedate']);
  assert.deepEqual(config.teams.map((x) => x.name), ['Service desk', 'Network', 'Change board']);
  assert.equal(config.rules.length, 3);
  // Jira was sent priorities by name, and the ticket reads back the name.
  const main = mainId(w);
  assert.deepEqual(w.issues.get(main).fields.priority, { name: 'High' });
  const view = await w.ok('ann', 'getTicket', {}, main);
  assert.equal(view.values.priority, 'High');
  // The VPN ticket waits: 120 affected users is above 50.
  const { rows } = await w.ok('ann', 'getOverview', {}, null);
  assert.deepEqual(rows.map((r) => [r.state, r.left.map((l) => l.label)]), [['waiting', ['Network', 'Change board']]]);
  assert.equal(w.synced.length, 1);
});

test('a Priority change waits for the Change board, then Jira gets the new name', async () => {
  const w = service();
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const main = mainId(w);
  const asked = await w.ok('ann', 'propose', { next: { priority: 'Highest' } }, main);
  assert.deepEqual(asked.waiting.left, ['change-board']);
  assert.deepEqual(w.issues.get(main).fields.priority, { name: 'High' });
  const done = await w.ok('ann', 'answer', { teamId: 'change-board', yes: true, as: 'change-board' }, main);
  assert.equal(done.saved.kind, 'confirmed');
  assert.deepEqual(w.issues.get(main).fields.priority, { name: 'Highest' });
});

test('screens that cannot be changed in a service project are a note, not a crash', async () => {
  const w = service();
  const plain = w.intercept;
  w.intercept = (who, method, path, body) => (path.startsWith('/rest/api/3/issuetypescreenscheme/project') ? reply(404, {}) : plain(who, method, path, body));
  assert.deepEqual((await w.ok('adam', 'addSamples', { template: 'itsm' }, null)).notes, ['screens-failed', 'service-portal']);
  const { config } = await w.ok('adam', 'getRules', {}, null);
  await w.ok('adam', 'saveRules', { config }, null);
  assert.equal(w.synced.length, 2);
  assert.deepEqual((await w.ok('adam', 'addField', { name: 'Site' }, null)).notes, ['screens-failed', 'service-portal']);
});

test('a team-managed service project works the same, with both notes', async () => {
  const w = service({ teamManaged: true });
  assert.deepEqual((await w.ok('adam', 'addSamples', { template: 'itsm' }, null)).notes, ['team-managed-screens', 'service-portal']);
});

test('a Priority edit in Jira is read by name, not by its id', async () => {
  assert.equal(logSide({ fieldId: 'priority', from: '3', fromString: 'Medium', to: '2', toString: 'High' }, 'from'), 'Medium');
  assert.equal(logSide({ fieldId: 'priority', from: '3', fromString: 'Medium', to: '2', toString: 'High' }, 'to'), 'High');
  assert.equal(logSide({ fieldId: 'duedate', from: '2026-01-12', fromString: '12/Jan/26', to: null, toString: null }, 'from'), '2026-01-12');
  assert.equal(logSide({ fieldId: 'duedate', from: null, fromString: null }, 'to'), null);

  const w = service();
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const main = mainId(w);
  w.issues.get(main).fields.priority = { name: 'Highest' };
  await w.server().ticketChanged({
    issue: { id: main, fields: { project: { id: '100' } } }, atlassianId: 'eve',
    changelog: { id: '901', items: [{ fieldId: 'priority', from: '2', fromString: 'High', to: '1', toString: 'Highest' }] },
  });
  const view = await w.ok('ann', 'getTicket', {}, main);
  assert.deepEqual(view.outside.changes.map((c) => [c.field, c.from, c.to]), [['priority', 'High', 'Highest']]);
});

test('sample tickets start with their Priority and Due date, so Jira shows no first change', async () => {
  const w = service();
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const main = mainId(w);
  assert.deepEqual(w.created.find((c) => c.id === main).fields.sort(), ['duedate', 'priority']);
  assert.equal(w.writes.some((x) => 'priority' in x || 'duedate' in x), false);
  // Blockers are made plain.
  assert.equal(w.created.filter((c) => c.fields.length).length, 3);
});

test('a create screen without Priority: the ticket is made plain, then its values are set', async () => {
  const w = service();
  w.createRefuses = ['priority'];
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const main = mainId(w);
  assert.deepEqual(w.created.find((c) => c.id === main).fields, []);
  assert.deepEqual(w.issues.get(main).fields.priority, { name: 'High' });
});

test('Priority is picked from the project list, and a typo is refused', async () => {
  const w = service();
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const main = mainId(w);
  assert.deepEqual((await w.ok('ann', 'getTicket', {}, main)).choices, { priority: ['Highest', 'High', 'Medium', 'Low', 'Lowest'] });
  assert.equal(await w.code('ann', 'propose', { next: { priority: 'Hight' } }, main), 'choice');
  assert.equal(await w.code('ann', 'preview', { next: { priority: 'Hight' } }, main), 'choice');
  const asked = await w.ok('ann', 'propose', { next: { priority: 'highest' } }, main);
  assert.deepEqual(asked.waiting.changes, [{ field: 'priority', from: 'High', to: 'Highest' }]);
  // Without a list from Jira, typing still works.
  w.priorities = [];
  assert.deepEqual((await w.ok('ann', 'getTicket', {}, main)).choices, {});
});

test('the page learns the project type', async () => {
  const w = service();
  assert.deepEqual(await w.ok('ann', 'projectInfo', {}, null), { type: 'service_desk' });
  const plain = world();
  assert.deepEqual(await plain.ok('ann', 'projectInfo', {}, null), { type: '' });
});

test('Rovo: a Priority not on the list is refused with the names to pick from, and case does not matter', async () => {
  const w = service();
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const key = w.issues.get(mainId(w)).key;
  const server = w.server('ann');
  const whatIf = (value) => createRovoActions({ getTicketView: server.getTicketView, getOverview: server.getOverview, noteWhatIf: server.noteWhatIf })
    .whatIf({ issueKey: key, field: 'Priority', value }, { accountId: 'ann' });
  const typo = await whatIf('Hight');
  assert.deepEqual([typo.code, typo.canAsk], ['choice', false]);
  assert.equal(typo.summary, '❓ **I need one more thing**\n- **Why:** Pick Priority from the list.\n- **Choices:** Highest, High, Medium, Low and Lowest');
  const ok = await whatIf('highest');
  assert.equal(ok.canAsk, true);
  assert.match(ok.summary, /Priority High → Highest/);
  const asked = await answerSetup(server.rovoTicket, 'proposeChange', { ticket: key, detail: 'Priority', value: 'highest', reason: 'testing' }, { accountId: 'ann' }, 'ticket.error.failed');
  assert.equal(asked.changed, true);
  // The panel check refuses a name that slips past the what-if, with the same list.
  assert.equal((await answerSetup(server.rovoTicket, 'cancelChange', { ticket: key }, { accountId: 'ann' })).outcome, 'cancelled');
  w.kvs.data.set(`whatif:ann:${mainId(w)}`, { field: 'priority', value: 'Hight', at: w.time });
  const refused = await answerSetup(server.rovoTicket, 'proposeChange', { ticket: key, detail: 'Priority', value: 'Hight' }, { accountId: 'ann' }, 'ticket.error.failed');
  assert.deepEqual([refused.code, refused.changed], ['choice', false]);
  assert.match(refused.summary, /- \*\*Why:\*\* Pick Priority from the list for .+\.\n- \*\*Choices:\*\* Highest, High, Medium, Low and Lowest/);
});

test('Rovo: "Change Priority on ITH-2 to High" works with a system Priority field, by the names propose-change uses', async () => {
  const w = service();
  await w.ok('adam', 'addSamples', { template: 'itsm' }, null);
  const issueId = mainId(w);
  const key = w.issues.get(issueId).key;
  w.issues.get(issueId).fields.priority = { name: 'Medium' };
  const server = w.server('ann');
  const whatIf = (payload) => createRovoActions({ getTicketView: server.getTicketView, getOverview: server.getOverview, noteWhatIf: server.noteWhatIf })
    .whatIf(payload, { accountId: 'ann' });
  assert.equal(w.config().fields[0].id, 'priority', 'the Jira system field, by its id');
  // ticket and detail, as propose-change names them; issueKey and field, the old names; and a name in quotes.
  for (const payload of [{ ticket: key, detail: 'Priority', value: 'High' }, { issueKey: key, field: 'priority', value: 'high' }, { ticket: key, detail: '"Priority"', value: 'High' }]) {
    const r = await whatIf(payload);
    assert.equal(r.canAsk, true, JSON.stringify(payload));
    assert.match(r.summary, /Priority Medium → High/);
  }
  // The what-if note lets propose-change go ahead, with the same names.
  const asked = await answerSetup(server.rovoTicket, 'proposeChange', { ticket: key, detail: 'Priority', value: 'High', reason: 'testing' }, { accountId: 'ann' }, 'ticket.error.failed');
  assert.equal(asked.changed, true);
  // No detail at all: a question with the choices, not "does not watch".
  const none = await whatIf({ ticket: key, value: 'High' });
  assert.deepEqual([none.code, none.summary], ['whichField', '❓ **I need one more thing**\n- **Why:** Which watched detail do you mean?\n- **Choices:** Priority, Due date and Affected users']);
});

test('what-if-change takes the same input names as propose-change', () => {
  const manifest = readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8');
  const inputs = (key) => manifest.split(/\n    - key: /).find((b) => b.startsWith(`${key}\n`)).match(/\n {8}(\w+):\n {10}title:/g).map((m) => m.trim().split(':')[0]);
  assert.deepEqual(inputs('what-if-change'), ['ticket', 'detail', 'value']);
  assert.deepEqual(inputs('propose-change').slice(0, 3), ['ticket', 'detail', 'value']);
});
