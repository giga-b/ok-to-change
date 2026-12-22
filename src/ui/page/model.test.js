import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from './model.js';
import { actAsLabel } from '../shared/people.js';

const config = () => ({
  version: 3,
  fields: [
    { id: 'customfield_1', name: 'Guests', icon: 'user', source: 'ours' },
    { id: 'duedate', name: 'Due date', icon: 'cal', source: 'jira' },
  ],
  teams: [
    { id: 'a', name: 'Catering', groupId: 'g1', icon: 'food', color: 'orange' },
    { id: 'b', name: 'Room', groupId: 'g2', icon: 'chair', color: 'teal' },
  ],
  rules: [
    { id: 'r1', field: 'customfield_1', op: 'above', value: '30', needs: ['a', 'blockers'] },
    { id: 'r2', field: 'duedate', op: 'changes', value: '', needs: ['b'] },
  ],
  message: 'Hi {person}',
  buttons: { yes: 'Confirm', no: 'Decline' },
});

const row = (state, canAnswer, leftIds) => ({ issue: { key: 'X-1' }, state, canAnswer, left: leftIds.map((id) => ({ id, label: id })), changes: [] });

test('overview: filters and counts use only open teams the person may answer', () => {
  const rows = [row('waiting', ['a'], ['a']), row('waiting', ['a'], ['b']), row('declined', ['a'], ['a']), row('waiting', [], ['a'])];
  assert.deepEqual(m.overviewCounts(rows), { all: 4, mine: 1 });
  assert.equal(m.filterOverview(rows, 'mine').length, 1);
  assert.equal(m.filterOverview(rows, 'all').length, 4);
  assert.deepEqual(m.answerTeams(rows[0]), ['a']);
  assert.deepEqual(m.answerTeams(rows[2]), []);
});

test('overview: empty card only without samples and rows', () => {
  assert.equal(m.showEmptyCard({ rows: [], hasSamples: false }), true);
  assert.equal(m.showEmptyCard({ rows: [], hasSamples: true }), false);
  assert.equal(m.showEmptyCard({ rows: [row('waiting', [], ['a'])], hasSamples: false }), false);
});

test('tips: next skips the ticket screen and seen screens', () => {
  assert.equal(m.nextTip('overview', []), 'rules');
  assert.equal(m.nextTip('overview', ['rules']), 'history');
  assert.equal(m.nextTip('rules', ['history']), 'overview');
  assert.equal(m.nextTip('history', ['overview', 'rules']), null);
});

test('rules: edit helpers do not change the original', () => {
  const c = config();
  const added = m.addRule(c);
  assert.equal(c.rules.length, 2);
  assert.equal(added.rules.length, 3);
  assert.equal(added.rules[2].field, 'customfield_1');
  assert.equal(added.rules[2].id, 'rule-3');
  const changed = m.setRule(c, 0, { op: 'changes' });
  assert.equal(changed.rules[0].value, '');
  assert.equal(c.rules[0].value, '30');
  assert.deepEqual(m.addNeed(c, 1, 'a').rules[1].needs, ['b', 'a']);
  assert.deepEqual(m.addNeed(c, 1, 'b').rules[1].needs, ['b']);
  assert.deepEqual(m.removeNeed(c, 0, 'a').rules[0].needs, ['blockers']);
  assert.equal(m.removeRule(c, 0).rules.length, 1);
});

test('rules: Add menu offers teams and blockers not yet chosen', () => {
  assert.deepEqual(m.needChoices(config(), 0), ['b', 'asker']);
  assert.deepEqual(m.needChoices(config(), 1), ['a', 'asker', 'blockers']);
});

test('rules: problems come from the engine', () => {
  const c = m.addRule(config());
  const p = m.ruleProblems(c);
  assert.equal(p[0], null);
  assert.equal(p[2].code, 'nobody');
  assert.equal(m.hasErrors(c), false);
  const bad = m.setRule(c, 2, { op: 'above', value: '' });
  assert.equal(m.ruleProblems(bad)[2].code, 'value');
  assert.equal(m.hasErrors(bad), true);
  const dup = m.addRule(m.addRule(config()));
  assert.equal(m.ruleProblems(dup)[3].code, 'duplicate');
});

test('rules: used fields are split by owner', () => {
  assert.deepEqual(m.usedFields(config()), { ours: ['Guests'], jira: ['Due date'] });
  assert.equal(m.fieldName(config(), 'duedate'), 'Due date');
  assert.equal(m.fieldName(config(), 'nope'), 'nope');
});

test('teams: add picks a free color and ignores a group already there', () => {
  const c = config();
  const next = m.addTeam(c, { id: 'z', groupId: 'g9', name: 'Legal' });
  assert.equal(next.teams.length, 3);
  assert.equal(next.teams[2].color, 'blue');
  assert.equal(next.teams[2].icon, 'user');
  assert.equal(m.addTeam(c, { id: 'q', groupId: 'g1', name: 'Again' }).teams.length, 2);
  assert.equal(m.setTeam(c, 'a', { icon: 'cash', color: 'red' }).teams[0].icon, 'cash');
});

test('teams: remove is blocked while busy, warned while used', () => {
  const c = config();
  assert.equal(m.removeBlock(c, { a: 'X-1' }, 'a'), 'busy');
  assert.equal(m.removeBlock(c, {}, 'a'), 'used');
  assert.equal(m.removeBlock(m.removeTeam(c, {}, 'b'), {}, 'b'), null);
  assert.equal(m.teamUse(c, 'a'), 1);
  assert.equal(m.removeTeam(c, { a: 'X-1' }, 'a').teams.length, 2);
  const gone = m.removeTeam(c, {}, 'a');
  assert.equal(gone.teams.length, 1);
  assert.deepEqual(gone.rules[0].needs, ['blockers']);
  assert.deepEqual(m.groupChoices(c, [{ groupId: 'g1', name: 'x' }, { groupId: 'g3', name: 'y' }]), [{ groupId: 'g3', name: 'y' }]);
});

test('message and buttons', () => {
  assert.equal(m.fillMessage('{person} to {new} {oops}', { person: 'Ann', new: '5' }), 'Ann to 5 {oops}');
  const c = m.setButton(config(), 'yes', '   ');
  assert.equal(m.buttonText(c, 'yes', 'Confirm'), 'Confirm');
  assert.equal(m.buttonText(m.setButton(config(), 'no', 'Not ok'), 'no', 'Decline'), 'Not ok');
  const clean = m.cleanConfig(m.setMessage(m.setButton(c, 'no', ' Stop '), ' '), { yes: 'Confirm', no: 'Decline' });
  assert.deepEqual(clean.buttons, { yes: 'Confirm', no: 'Stop' });
  assert.equal(clean.message, m.DEFAULT_MESSAGE);
  assert.equal(m.sameConfig(config(), config()), true);
});

const hrow = (id, status, by, answered, note = '') => ({
  id,
  at: 't',
  issue: { key: 'EVT-' + id, url: '#' },
  change: { field: 'Guests', from: '25', to: '36' },
  status,
  by,
  answered,
  note,
  steps: [],
});
const ann = { accountId: 'u1', name: 'Ann' };
const bob = { accountId: null, name: 'Bob' };
const rows = [hrow(1, 'waiting', ann, []), hrow(2, 'declined', bob, [ann], 'too late'), hrow(3, 'saved', ann, [])];

test('history: filters combine', () => {
  assert.equal(m.filterHistory(rows, m.EMPTY_FILTERS).length, 3);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, status: 'saved' }).length, 1);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, by: 'u1' }).length, 2);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, by: 'Bob' }).length, 1);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, answered: 'u1' })[0].id, 2);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, q: 'TOO LATE' })[0].id, 2);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, q: 'evt-3' })[0].id, 3);
  assert.equal(m.filterHistory(rows, { ...m.EMPTY_FILTERS, q: 'zzz' }).length, 0);
  assert.equal(m.filterHistory(rows, { q: '', status: 'declined', by: 'u1', answered: '' }).length, 0);
});

test('history: choices, kinds and clear', () => {
  const c = m.historyChoices(rows);
  assert.deepEqual(c.statuses, ['waiting', 'declined', 'saved']);
  assert.deepEqual(c.by, [{ value: 'u1', label: 'Ann' }, { value: 'Bob', label: 'Bob' }]);
  assert.deepEqual(c.answered, [{ value: 'u1', label: 'Ann' }]);
  assert.equal(m.hasFilters(m.EMPTY_FILTERS), false);
  assert.equal(m.hasFilters({ ...m.EMPTY_FILTERS, q: 'a' }), true);
  assert.equal(m.statusKind('declined'), 'bad');
  assert.equal(m.statusKind('waiting'), 'wait');
  assert.equal(m.statusKind('putback'), 'idle');
  assert.equal(m.statusKind('saved'), 'done');
  assert.equal(m.nobodyKey('waiting'), 'waiting');
  assert.equal(m.nobodyKey('saved'), 'saved');
  assert.equal(m.nobodyKey('declined'), 'other');
  assert.equal(m.hasSteps({ steps: [1] }), false);
  assert.equal(m.hasSteps({ steps: [1, 2] }), true);
});

test('errors', () => {
  assert.equal(m.errorOf({ ok: true, data: 1 }), null);
  assert.deepEqual(m.errorOf({ ok: false, error: { code: 'conflict' } }), { code: 'conflict', params: {} });
  assert.equal(m.errorOf({ ok: false }).code, 'jira-failed');
});

test('act-as label', () => {
  assert.equal(actAsLabel({ as: 'a', name: 'Sam', label: 'Catering' }), 'Sam (Catering)');
  assert.equal(actAsLabel({ as: '', name: 'Dana' }), 'Dana');
  assert.equal(actAsLabel({ as: '', name: 'Dana', label: 'asks' }), 'Dana asks');
  assert.equal(actAsLabel({ as: 'x', name: 'Mobile Dev lead', label: 'Mobile Dev' }), 'Mobile Dev lead');
});

test('when text', () => {
  const now = new Date(2026, 11, 21, 15, 0);
  assert.match(m.whenText(new Date(2026, 11, 21, 9, 5).toISOString(), 'Today', now, 'en-US'), /^Today 9:05/);
  assert.match(m.whenText(new Date(2026, 11, 19, 11, 20).toISOString(), 'Today', now, 'en-US'), /^Dec 19 11:20/);
  assert.equal(m.whenText('not a date', 'Today', now), 'not a date');
  assert.equal(m.whenText(null, 'Today', now), '');
});

test('details: add once with an "any other change" rule, offer only what is missing, remove with its rules, pick an icon', () => {
  const start = { fields: [{ id: 'a', name: 'Guests', source: 'ours', icon: 'user' }], rules: [{ id: 'r', field: 'a', op: 'changes', value: '', needs: [] }], teams: [] };
  const two = m.addField(start, { id: 'b', name: 'Room', source: 'jira', type: 'string' });
  assert.deepEqual(two.fields[1], { id: 'b', name: 'Room', source: 'jira', icon: 'tag' });
  assert.equal(m.addField(two, { id: 'b', name: 'Room', source: 'jira' }), two);
  assert.deepEqual(m.fieldChoices(two, [{ id: 'a' }, { id: 'c' }]), [{ id: 'c' }]);
  assert.deepEqual(two.rules[1], { id: 'rule-2', field: 'b', op: 'other', value: '', needs: ['asker'] });
  assert.equal(m.fieldUse(two, 'a'), 1);
  assert.deepEqual(m.removeField(two, 'b'), start);
  assert.deepEqual(m.removeField(two, 'a').rules.map((r) => r.field), ['b']);
  assert.equal(m.setField(two, 'b', { icon: 'cash' }).fields[1].icon, 'cash');
  const red = m.setField(two, 'b', { color: 'red' });
  assert.deepEqual([red.fields[1].color, two.fields[1].color], ['red', undefined], 'a new config, the old one untouched');
  assert.equal(m.setField(red, 'b', { color: null }).fields[1].color, null, 'no color again');
});

test('message: only known words, and Insert a word adds one at the end', () => {
  assert.deepEqual(m.unknownWords('{person} moved {tickets} and {ticket} {}'), ['tickets', '']);
  assert.deepEqual(m.unknownWords(m.DEFAULT_MESSAGE), []);
  assert.equal(m.addWord({ message: 'Hi ' }, 'person').message, 'Hi {person}');
  assert.equal(m.hasErrors({ rules: [], message: 'Hi {name}' }), true);
});

test('the look picker: teams get every icon and always a color; details get no link icon and may have no color', () => {
  assert.deepEqual(m.lookIcons('team'), m.ICONS);
  assert.ok(m.ICONS.includes('link') && !m.lookIcons('detail').includes('link'));
  assert.equal(m.lookIcons('detail').length, m.ICONS.length - 1);
  assert.deepEqual([m.lookNone('team'), m.lookNone('detail')], [false, true]);
});

test('teams: an existing team gets a group, keeps its name, and never takes a group another team has', () => {
  const c = config();
  const [a, b] = c.teams;
  const free = m.setTeamGroup(c, a.id, 'g9');
  assert.deepEqual([free.teams[0].groupId, free.teams[0].name, c.teams[0].groupId], ['g9', a.name, a.groupId]);
  assert.equal(m.setTeamGroup(c, a.id, b.groupId), c, 'a group another team has is refused');
  assert.equal(m.setTeamGroup(c, a.id, a.groupId).teams[0].groupId, a.groupId, 'its own group is fine');
  assert.equal(m.setTeamGroup(c, a.id, null).teams[0].groupId, null);
  assert.equal(m.setTeamGroup(c, a.id, '').teams[0].groupId, null);
});

test('rules: a condition line is added on another detail, changed, joined and taken away again', () => {
  let c = m.addCondition(config(), 0);
  assert.deepEqual(c.rules[0], { id: 'r1', field: 'customfield_1', op: 'above', value: '30', needs: ['a', 'blockers'], more: [{ field: 'duedate', op: 'changes', value: '', join: 'and' }] });
  assert.equal(m.ruleProblems(c)[0], null, 'a new line has no error, so saving goes on');
  c = m.setCondition(c, 0, 0, { op: 'is', value: '2027-01-05' });
  c = m.setJoin(c, 0, 'or');
  assert.equal(m.ruleSummary(c, c.rules[0], (op) => ({ above: 'is above', is: 'is' })[op], (j) => j.toUpperCase()), 'Guests is above 30 OR Due date is 2027-01-05');
  c = m.setCondition(c, 0, 0, { op: 'changes' });
  assert.equal(c.rules[0].more[0].value, '', '"changes" has no value');
  c = m.removeCondition(c, 0, 0);
  assert.deepEqual(c.rules[0], config().rules[0], 'with no line left it is a plain rule again');
});

test('rules: at most 3 extra lines; "any other change" has none; a detail goes with every rule that looks at it', () => {
  let c = config();
  for (let i = 0; i < 5; i += 1) c = m.addCondition(c, 0);
  assert.equal(c.rules[0].more.length, m.MAX_MORE);
  assert.equal(m.canAddCondition(c.rules[0]), false);
  const other = m.setRule(c, 0, { op: 'other' });
  assert.deepEqual([other.rules[0].more, other.rules[0].join, m.canAddCondition(other.rules[0])], [undefined, undefined, false]);
  c = m.addCondition(config(), 0);
  assert.equal(m.fieldUse(c, 'duedate'), 2, 'its own rule and the extra line');
  assert.deepEqual(m.usedFields(c).jira, ['Due date']);
  assert.deepEqual(m.removeField(c, 'duedate').rules, []);
  assert.equal(m.setJoin(config(), 0, 'or').rules[0].join, undefined, 'no join without more');
});

test('rules: "+ or" adds an or line, a join flips on one line only, and old rule-level joins move onto the lines', () => {
  let c = m.addCondition(config(), 0, 'or');
  c = m.addCondition(c, 0, 'and');
  assert.deepEqual(m.joinsOf(c.rules[0]), ['or', 'and']);
  c = m.setJoin(c, 0, 'and', 0);
  assert.deepEqual(m.joinsOf(c.rules[0]), ['and', 'and'], 'only the first line flipped');
  c = m.setJoin(c, 0, 'or', 1);
  const op = (o) => ({ above: 'is above', changes: 'changes' })[o];
  c = m.setCondition(c, 0, 1, { field: 'customfield_1', op: 'changes' });
  assert.equal(m.ruleSummary(c, c.rules[0], op), 'Guests is above 30 and Due date changes, or Guests changes');
  // An old rule: join on the rule. Taking a line away keeps the others' or.
  const old = { ...config(), rules: [{ ...config().rules[0], join: 'or', more: [{ field: 'duedate', op: 'changes', value: '' }, { field: 'customfield_1', op: 'below', value: '5' }] }] };
  const less = m.removeCondition(old, 0, 0);
  assert.deepEqual([less.rules[0].join, m.joinsOf(less.rules[0])], [undefined, ['or']]);
  const more = m.addCondition(old, 0, 'and');
  assert.deepEqual([more.rules[0].join, m.joinsOf(more.rules[0])], [undefined, ['or', 'or', 'and']]);
});

test('"is not" and "is empty" are in the pickers, and "is empty" keeps no value', () => {
  assert.deepEqual(m.OPS, ['changes', 'above', 'below', 'is', 'isnot', 'empty', 'other']);
  assert.ok(m.MORE_OPS.includes('isnot') && m.MORE_OPS.includes('empty') && !m.MORE_OPS.includes('other'));
  assert.deepEqual(['changes', 'above', 'isnot', 'empty', 'other'].map(m.takesValue), [false, true, true, false, false]);
  const c = config();
  const empty = m.setRule(c, 0, { op: 'empty' });
  assert.deepEqual(empty.rules[0], { id: 'r1', field: 'customfield_1', op: 'empty', value: '', needs: ['a', 'blockers'] });
  assert.equal(m.ruleProblems(empty)[0], null);
  // A value typed into the box anyway is an error the page shows.
  assert.equal(m.ruleProblems({ ...empty, rules: [{ ...empty.rules[0], value: 'x' }, empty.rules[1]] })[0].code, 'noValue');
  const not = m.setRule(c, 0, { op: 'isnot' });
  assert.equal(not.rules[0].value, '30', '"is not" keeps the value');
  const withMore = m.setCondition(m.addCondition(c, 0), 0, 0, { op: 'empty', value: 'x' });
  assert.equal(withMore.rules[0].more[0].value, '');
  const words = { above: 'is above', isnot: 'is not', empty: 'is empty' };
  assert.equal(m.ruleSummary(withMore, withMore.rules[0], (op) => words[op]), 'Guests is above 30 and Due date is empty');
  assert.equal(m.ruleSummary(not, { ...not.rules[0], value: 'x' }, (op) => words[op]), 'Guests is not x');
});

test('rules page: the condition block, its boxes and the header add up, so every picker sits under its column', async () => {
  const { readFileSync } = await import('node:fs');
  const ui = readFileSync(new URL('./rules.jsx', import.meta.url), 'utf8');
  const px = (name) => Number(new RegExp(`${name}: \\{ w: '(\\d+)px' \\}`).exec(ui)[1]);
  const [detail, op, value] = ['detail', 'op', 'value'].map(px);
  const slot = Number(/const X_SLOT = '(\d+)px'/.exec(ui)[1]);
  const block = Number(/const BLOCK = '(\d+)px'/.exec(ui)[1]);
  const gap = 16; // GAP, space.200
  const pad = 16; // the box's paddingInline, space.200
  assert.equal(block, pad + detail + gap + op + gap + value + gap + slot + pad);
  // Header: a 0px column, then Detail, Check, Value, then a 40px column, then Must confirm first.
  assert.match(ui, /\{ w: '0px', label: '' \}/);
  const tail = Number(/\{ w: '(\d+)px', label: '' \},\n  \{ \.\.\.COLS\.needs/.exec(ui)[1]);
  assert.equal(0 + gap, pad, 'Detail starts where the box padding ends');
  assert.equal(0 + gap + detail + gap + op + gap + value + gap + tail + gap, block + gap, 'Must confirm first starts where it does in a row');
  assert.match(ui, /<Box xcss=\{boxed\} backgroundColor=\{plain \? undefined : 'color\.background\.neutral'\} paddingInline="space\.200"/);
  assert.match(ui, /<Cell w=\{BLOCK\}>\{conditionBlock\(rule, i, issue\)\}<\/Cell>/);
});

test('the three tables fit Jira at 1100px (about 780px of content): Rules and Overview without scrolling', async () => {
  const { readFileSync } = await import('node:fs');
  const src = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
  const px = (s) => Number(s.replace('px', ''));
  // Rules: Add and Remove have their own column (the owner's choice), so at 1100px the table scrolls a little.
  // 16 + 576 + 16 + 140 + 16 + 156 + 16 = 936.
  const rules = src('rules.jsx');
  assert.match(rules, /const TABLE_MIN = '936px'/);
  assert.equal(16 + px(/const BLOCK = '(\d+px)'/.exec(rules)[1]) + 16 + 140 + 16 + px(/const ACT_W = '(\d+px)'/.exec(rules)[1]) + 16, 936);
  assert.match(rules, /<Table min=\{TABLE_MIN\}>/);
  assert.match(rules, /below=\{ruleLinks\(rule, i, choices\)\}/);
  // Overview: the floors, five 12px gaps and the padding come to 706, under its 720 floor.
  const overview = src('overview.jsx');
  const mins = [...overview.slice(overview.indexOf('const COLS'), overview.indexOf('};')).matchAll(/min: '(\d+)px'/g)].map((x) => Number(x[1]));
  assert.equal(mins.length, 6);
  assert.ok(mins.reduce((a, b) => a + b) + 5 * 12 + 32 <= 720 && 720 <= 780);
  assert.ok(mins[2] >= 136, 'Waiting for fits Entertainment and its icon');
  // History: a 10-character key fits, and the floor stays 932.
  const history = src('history.jsx');
  assert.ok(px(/ticket: \{ w: '(\d+px)' \}/.exec(history)[1]) >= 96);
  const fixed = [...history.matchAll(/: \{ w: '(\d+)px'/g)].map((x) => Number(x[1]));
  const floors = [...history.slice(history.indexOf('const COLS'), history.indexOf('};')).matchAll(/min: '(\d+)px'/g)].map((x) => Number(x[1]));
  assert.equal([...fixed, ...floors].reduce((a, b) => a + b) + 7 * 12 + 32, 932);
});

test('short text boxes are capped and the add-detail sections have icons', async () => {
  const { readFileSync } = await import('node:fs');
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const details = src('./details.jsx');
  assert.match(details, /const shortInput = xcss\(\{ width: '240px' \}\)/);
  assert.match(details, /<Box xcss=\{shortInput\}><Textfield isCompact key=\{formKey\}/);
  assert.match(details, /<Icon glyph="shield"[^>]*\/>\s*<Text weight="bold">\{t\('page\.rules\.details\.newTitle'\)\}/);
  assert.match(details, /<Icon glyph="eye-open"[^>]*\/>\s*<Text weight="bold">\{t\('page\.rules\.details\.jiraTitle'\)\}/);
  const rules = src('./rules.jsx');
  assert.equal(rules.match(/<Box xcss=\{shortInput\}><Textfield key=\{`[yn]-/g).length, 2);
  const walk = src('../start/walk.jsx');
  assert.match(walk, /<Box xcss=\{shortInput\}><Textfield key=\{`team-\$\{nameRev\}`\} id="start-team"/);
  assert.match(walk, /<Box xcss=\{shortInput\}><Picked id="start-group"[^>]*placeholder=\{t\('start\.walk\.groupPick'\)\}/);
  assert.match(walk, /<Box xcss=\{shortPick\}><Picked id="start-project"/);
});

test('Remove samples is only for admins, and the record check can be closed', async () => {
  const { readFileSync } = await import('node:fs');
  const src = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const overview = src('./overview.jsx');
  assert.match(overview, /\{canRemoveSamples \? <ActionButton kind="quiet" onPress=\{\(\) => setAskRemove\(true\)\}>/);
  assert.match(overview, /\{askRemove && canRemoveSamples \? \(/);
  const history = src('./history.jsx');
  assert.match(history, /onClose=\{i === 0 \? \(\) => setCheck\(null\) : undefined\}/);
  assert.match(history, /<ErrorNote code=\{check\.error\.code\}[^\n]*\n\s*<CloseButton label=\{t\('page\.history\.check\.close'\)\} onPress=\{\(\) => setCheck\(null\)\}/);
  assert.match(history, /<Stack space="space\.100">\s*\{checkLines\(/);
});

test('History says the record is sealed, and a waiting row says when it will be', async () => {
  const { readFileSync } = await import('node:fs');
  const history = readFileSync(new URL('./history.jsx', import.meta.url), 'utf8');
  assert.match(history, /\{t\('page\.history\.check\.hint'\)\}/);
  assert.match(history, /\{!link && row\.status === 'waiting' \? <Text size="small" color="color\.text\.subtlest">\{t\('page\.history\.check\.notYet'\)\}/);
  const tip = readFileSync(new URL('./tip.jsx', import.meta.url), 'utf8');
  assert.match(tip, /\['step1', 'step2', 'step3'\]\.filter\(\(s\) => has\(/);
});
