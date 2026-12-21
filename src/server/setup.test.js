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
