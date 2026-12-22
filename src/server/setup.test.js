import assert from 'node:assert/strict';
import test from 'node:test';
import { COLORS, ICONS, nextDate } from './setup.js';
import { COLORS as UI_COLORS, ICON_NAMES } from '../ui/shared/icons.js';
import { CONFIG, ready, world } from './testkit.js';

const page = (w, user, name, payload = {}) => w.call(user, name, payload, null);
const rules = (over = {}) => ({ ...JSON.parse(JSON.stringify(CONFIG)), ...over });
test.beforeEach(({ mock }) => mock.method(console, 'error', () => {}));

test('dates in a template are always ahead', () => {
  assert.equal(nextDate(1, 12, Date.parse('2026-12-21')), '2027-01-12');
  assert.equal(nextDate(12, 21, Date.parse('2026-12-21')), '2026-12-21');
});

test('saveRules: admins only, one version up, and the screen script is told', async () => {
  const w = ready();
  assert.equal((await page(w, 'ann', 'saveRules', { config: rules() })).error.code, 'not-admin');
  const { data } = await page(w, 'adam', 'saveRules', { config: rules({ message: 'Hi {person}' }) });
  assert.deepEqual([data.config.version, data.config.message], [2, 'Hi {person}']);
  assert.deepEqual(w.synced, [{ project: '100', fields: ['customfield_1', 'customfield_2', 'duedate'] }]);
  assert.equal((await page(w, 'ann', 'getRules')).data.canEdit, false);
  assert.equal((await page(w, 'adam', 'getRules')).data.config.version, 2);
  assert.equal((await page(w, 'jo', 'getRules')).data.canEdit, true, 'a Jira admin may manage any project');
});

test('saveRules: two admins at once, one gets a conflict', async () => {
  const w = ready();
  const both = await Promise.all([page(w, 'adam', 'saveRules', { config: rules() }), page(w, 'adam', 'saveRules', { config: rules() })]);
  assert.deepEqual(both.map((r) => r.error?.code ?? 'ok').sort(), ['conflict', 'ok']);
  assert.equal(w.config().version, 2);
});

test('a save that stopped half way is finished by the next read', async () => {
  const w = ready();
  w.kvs.data.set('config-version:100:2', { config: rules({ version: 2, message: 'New' }), claimId: 'x' });
  assert.equal((await page(w, 'adam', 'getRules')).data.config.message, 'New');
  assert.equal(w.config().version, 2);
});

test('saveRules does not trust the screen', async () => {
  const w = ready();
  const code = async (over) => (await page(w, 'adam', 'saveRules', { config: rules(over) })).error?.code ?? 'ok';
  assert.equal((await page(w, 'adam', 'saveRules', {})).error.code, 'not-found');
  assert.equal(await code({ teams: 'x' }), 'not-found');
  assert.equal(await code({ teams: [...CONFIG.teams, { id: 'constructor', name: 'x' }] }), 'not-found');
  assert.equal(await code({ teams: [...CONFIG.teams, { id: 'blockers', name: 'x' }] }), 'not-found');
  assert.equal(await code({ teams: [...CONFIG.teams, { id: 'asker', name: 'x' }] }), 'not-found');
  assert.equal(await code({ teams: [...CONFIG.teams, CONFIG.teams[0]] }), 'not-found');
  assert.equal(await code({ fields: [...CONFIG.fields, { id: 'description', name: 'x' }] }), 'not-found');
  assert.equal(await code({ rules: [{ ...CONFIG.rules[0], needs: ['ghost'] }] }), 'not-found');
  assert.equal(await code({ rules: [CONFIG.rules[0], { ...CONFIG.rules[0], id: 'r9' }] }), 'same');
  assert.equal(await code({ rules: [{ ...CONFIG.rules[0], value: '' }] }), 'empty');
  assert.equal(await code({ rules: [{ ...CONFIG.rules[0], value: 'many' }] }), 'number');
  assert.equal(w.config().version, 1);
  // Source and type come from Jira.
  const fields = CONFIG.fields.map((f) => ({ ...f, source: 'jira', type: 'number' }));
  await page(w, 'adam', 'saveRules', { config: rules({ fields }) });
  assert.deepEqual(w.config().fields.map((f) => [f.source, f.type]), [['ours', 'string'], ['jira', 'string'], ['jira', 'date']]);
});

test('a team or field that a waiting change needs cannot be removed', async () => {
  const w = ready();
  await w.ask();
  const noTeam = rules({ teams: CONFIG.teams.slice(1), rules: [CONFIG.rules[1]] });
  assert.deepEqual((await page(w, 'adam', 'saveRules', { config: noTeam })).error, { code: 'busy', params: { name: 'Catering', ticket: 'EVT-1' } });
  const noField = rules({ fields: CONFIG.fields.slice(1), rules: [CONFIG.rules[1]] });
  assert.equal((await page(w, 'adam', 'saveRules', { config: noField })).error.params.name, 'Guests');
  assert.deepEqual((await page(w, 'adam', 'getRules')).data.busyTeams, { catering: 'EVT-1', rooms: 'EVT-1' });
});

test('addField: made, put on the screen, and accepted by saveRules', async () => {
  const w = ready();
  w.jiraAdmins.push('adam');
  assert.equal((await page(w, 'ann', 'addField', { name: 'Budget' })).error.code, 'not-admin');
  assert.equal((await page(w, 'adam', 'addField', { name: '  ' })).error.code, 'empty');
  assert.equal((await page(w, 'adam', 'addField', {})).error.code, 'empty');
  const { data } = await page(w, 'adam', 'addField', { name: ' Budget ' });
  assert.deepEqual([data.field.name, data.field.source, data.notes], ['Budget', 'ours', []]);
  assert.ok(w.screenFields.some((f) => f.id === data.field.id));
  assert.equal(w.config().version, 1);
  assert.equal((await page(w, 'adam', 'addField', { name: 'Budget' })).data.field.id, data.field.id, 'the same name gives the same field');
  w.offScreen.push(data.field.id); // GET /field does not list it yet
  const saved = await page(w, 'adam', 'saveRules', { config: rules({ fields: [...CONFIG.fields, { ...data.field, source: 'jira' }] }) });
  assert.equal(saved.data.config.fields.at(-1).source, 'ours');
});

test('addField in a team-managed project works and says what a person must do', async () => {
  const w = ready();
  w.project.simplified = true;
  assert.deepEqual((await page(w, 'adam', 'addField', { name: 'Budget' })).data.notes, ['team-managed-screens']);
  assert.equal(w.screenFields.length, 1);
});

test('a project without rules has an empty config, and groups are for admins', async () => {
  const w = world();
  const { data } = await page(w, 'ann', 'getRules');
  assert.deepEqual([data.config.version, data.config.rules, data.busyTeams], [0, [], {}]);
  assert.equal((await page(w, 'ann', 'findGroups', { query: 'fo' })).error.code, 'not-admin');
  assert.equal((await page(w, 'adam', 'findGroups', { query: 'fo' })).ok, true);
  assert.ok(!(await page(w, 'ann', 'listFields')).data.some?.((f) => f.id === 'description'));
});

test('a detail may have a color from the team list; none keeps the old look; anything else is refused', async () => {
  const w = ready();
  const save = (fields) => page(w, 'adam', 'saveRules', { config: rules({ version: w.config().version, fields }) });
  const withColor = (color) => CONFIG.fields.map((f, i) => (i === 1 ? { ...f, color } : f));
  assert.equal((await save(withColor('teal'))).ok, true);
  assert.deepEqual(w.config().fields.map((f) => f.color), [undefined, 'teal', undefined]);
  assert.equal((await save(withColor('chartreuse'))).error.code, 'not-found');
  assert.equal((await save(withColor({ x: 1 }))).error.code, 'not-found');
  assert.equal(w.config().fields[1].color, 'teal', 'a refused save changes nothing');
  await save(withColor(null));
  assert.ok(!Object.hasOwn(w.config().fields[1], 'color'), 'no color is stored as none');
  // A config saved before colors existed still loads and saves as it was.
  const old = await page(w, 'adam', 'getRules');
  assert.ok(old.data.config.fields.every((f) => !Object.hasOwn(f, 'color')));
  assert.equal((await save(CONFIG.fields)).ok, true);
});

test('the server and the screens offer the same icons and colors, and new icons are accepted', async () => {
  assert.deepEqual([ICONS, COLORS], [ICON_NAMES, UI_COLORS]);
  const w = ready();
  const fields = CONFIG.fields.map((f, i) => ({ ...f, icon: ['plus', 'pin', 'chart'][i] }));
  await page(w, 'adam', 'saveRules', { config: rules({ fields }) });
  assert.deepEqual(w.config().fields.map((f) => f.icon), ['plus', 'pin', 'chart']);
});

test('saveRules: extra conditions are kept, cleaned and checked', async () => {
  const w = ready();
  const code = async (over) => (await page(w, 'adam', 'saveRules', { config: rules(over) })).error?.code ?? 'ok';
  const r1 = CONFIG.rules[0];
  const room = { field: 'customfield_2', op: 'is', value: 'Hall B' };
  assert.equal(await code({ rules: [{ ...r1, more: [{ ...room, field: 'description' }] }] }), 'not-found', 'only watched details');
  assert.equal(await code({ rules: [{ ...r1, more: [{ ...room, op: 'other' }] }] }), 'not-found', 'no "any other change" in more');
  assert.equal(await code({ rules: [{ ...r1, more: [room, room, room, room] }] }), 'not-found', 'at most 3');
  assert.equal(await code({ rules: [{ ...r1, more: [room], join: 'xor' }] }), 'not-found');
  assert.equal(await code({ rules: [{ ...r1, more: 'x' }] }), 'not-found');
  assert.equal(await code({ rules: [{ ...CONFIG.rules[2], more: [room] }] }), 'not-found', 'an "any other change" rule stands alone');
  assert.equal(await code({ rules: [{ ...r1, more: [{ ...room, value: '' }] }] }), 'empty');
  assert.equal(await code({ rules: [{ ...r1, more: [{ field: 'customfield_1', op: 'below', value: 'few' }] }] }), 'number');
  assert.equal(await code({ rules: [{ ...r1, more: [{ field: 'customfield_1', op: 'above', value: '30' }] }] }), 'same', 'the same condition twice');
  assert.equal(await code({ rules: [{ ...r1, more: [{ ...room, join: 'xor' }] }] }), 'not-found', 'a join on a condition is and or or');
  assert.equal(w.config().version, 1);
  assert.equal(await code({ rules: [{ ...r1, more: [{ ...room, value: '  Hall B ', extra: 'x' }], join: 'or' }, ...CONFIG.rules.slice(1)] }), 'ok');
  // The rule's old join is written on each extra condition, and the rule keeps none.
  assert.deepEqual(w.config().rules[0], { ...r1, more: [{ ...room, join: 'or' }] });
  // An empty list is the same as none, so an old rule keeps its old shape.
  assert.equal(await code({ rules: [{ ...r1, more: [] }, ...CONFIG.rules.slice(1)], version: 2 }), 'ok');
  assert.deepEqual(w.config().rules[0], r1);
});

test('a rule with an untouched detail reads its value on the ticket now', async () => {
  const w = ready();
  const r1 = { ...CONFIG.rules[0], more: [{ field: 'customfield_2', op: 'is', value: 'Hall B' }] };
  await page(w, 'adam', 'saveRules', { config: rules({ rules: [r1, ...CONFIG.rules.slice(1)] }) });
  // The room is Garden Room, so "Guests above 30 and Room is Hall B" does not hold, and Guests saves right away.
  await w.ask('36');
  assert.equal(w.guests(), '36');
  w.issues.get('1').fields.customfield_2 = 'Hall B';
  const held = await w.ask('40');
  assert.ok(held.waiting.needs.catering, 'now it holds, so Catering is asked');
  assert.equal(w.guests(), '36');
});

test('while a change waits, a rule reads an untouched detail as it is on the ticket now', async () => {
  const w = ready();
  // Guests has no rule of its own here, so a Guests change only asks the person asking.
  const r1 = { ...CONFIG.rules[0], needs: ['catering'], more: [{ field: 'customfield_2', op: 'is', value: 'Hall A' }], join: 'and' };
  await page(w, 'adam', 'saveRules', { config: rules({ rules: [r1, CONFIG.rules[1]] }) });
  w.issues.get('1').fields.customfield_2 = 'Hall B';
  const asked = await w.ask('40');
  assert.deepEqual(Object.keys(asked.waiting.needs), ['asker']);
  // The room becomes Hall A while the change waits. Now the rule holds, so Catering must be asked before it saves.
  w.issues.get('1').fields.customfield_2 = 'Hall A';
  await w.ok('ann', 'answer', { teamId: 'asker', yes: true });
  assert.equal(w.guests(), '25', 'not saved without Catering');
  assert.ok(w.kvs.data.get('waiting:1'), 'still waiting');
  assert.ok((await w.ok('cat', 'getTicket')).waiting.left.some((l) => (l.id ?? l) === 'catering'), 'Catering is now asked');
});

test('a rule added while a change waits reads an untouched detail as it is on the ticket now', async () => {
  const w = ready();
  await page(w, 'adam', 'saveRules', { config: rules({ rules: [CONFIG.rules[1]] }) });
  await w.ask('40');
  // The room stays Garden Room and the change does not touch it.
  const r9 = { id: 'r9', field: 'customfield_1', op: 'above', value: '30', needs: ['catering'], more: [{ field: 'customfield_2', op: 'is', value: 'Garden Room' }], join: 'and' };
  await page(w, 'adam', 'saveRules', { config: rules({ rules: [CONFIG.rules[1], r9], version: 2 }) });
  await w.ok('ann', 'answer', { teamId: 'asker', yes: true });
  assert.equal(w.guests(), '25', 'the new rule holds, so it waits for Catering');
  await w.ok('cat', 'answer', { teamId: 'catering', yes: true });
  assert.equal(w.guests(), '40');
});

test('saveRules: "is not" and "is empty" are kept, "is empty" with a value is refused, old rules save unchanged', async () => {
  const w = ready();
  const before = rules();
  const added = [
    { id: 'n1', field: 'customfield_2', op: 'isnot', value: 'Hall A', needs: ['rooms'] },
    { id: 'n2', field: 'customfield_1', op: 'above', value: '40', needs: ['catering'], join: 'or', more: [{ field: 'duedate', op: 'empty', value: '' }] },
  ];
  await page(w, 'adam', 'saveRules', { config: rules({ rules: [...before.rules, ...added] }) });
  // Rules with no extra conditions read back exactly. An old rule-level join moves onto each condition: same meaning.
  const { join, ...n2 } = added[1];
  assert.deepEqual(w.config().rules, [...before.rules, added[0], { ...n2, more: [{ ...n2.more[0], join: 'or' }] }]);
  const bad = await page(w, 'adam', 'saveRules', { config: rules({ version: w.config().version, rules: [...before.rules, { id: 'n3', field: 'customfield_2', op: 'empty', value: 'x', needs: ['rooms'] }] }) });
  assert.deepEqual([bad.error.code, bad.error.params.field], ['no-value', 'Room']);
  const noValue = await page(w, 'adam', 'saveRules', { config: rules({ version: w.config().version, rules: [{ id: 'n4', field: 'customfield_2', op: 'isnot', value: ' ', needs: ['rooms'] }] }) });
  assert.equal(noValue.error.code, 'empty');
});
