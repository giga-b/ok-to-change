// Plain functions for the project page. No React, no Jira. Tested in model.test.js.
import { ruleIssue, conditionsOf, conditionWords, joinOf, joinsOf, OPS, MORE_OPS, MAX_MORE, BLOCKERS, ASKER } from '../../engine/engine.js';
import { COLORS, ICON_NAMES } from '../shared/icons.js';

export { OPS, MORE_OPS, MAX_MORE, BLOCKERS, ASKER, conditionsOf, joinOf, joinsOf };

export { COLORS, ICON_NAMES as ICONS };

/** Icons in the look picker. A detail never gets 'link': Forge's checker reads icon: 'link' as a web address. */
export const lookIcons = (kind) => (kind === 'detail' ? ICON_NAMES.filter((icon) => icon !== 'link') : ICON_NAMES);
/** Only a detail may have no color. A team always has one. */
export const lookNone = (kind) => kind === 'detail';

// Order of the tip cards. The ticket screen cannot be reached from the page.
export const TIP_ORDER = ['overview', 'ticket', 'rules', 'history'];
export const TIP_SKIP = ['ticket'];

/** The only { } words the email can fill in. */
export const MESSAGE_WORDS = ['person', 'field', 'old', 'new', 'ticket'];

/** { } words in the opening line that cannot be filled in, such as a typo. */
export const unknownWords = (message) => [...new Set([...String(message ?? '').matchAll(/\{(\w*)\}/g)].map((x) => x[1]).filter((w) => !MESSAGE_WORDS.includes(w)))];

/** Adds a { } word at the end of the opening line. */
export const addWord = (config, word) => setMessage(config, `${String(config.message ?? '').replace(/\s+$/, '')} {${word}}`.trim());

export const DEFAULT_MESSAGE = '{person} wants to change {field} from {old} to {new} on {ticket}.';

const lower = (v) => String(v ?? '').toLowerCase();
const personKey = (p) => (p ? p.accountId || p.name || '' : '');

// ---------- Overview ----------

/** Rows this person may answer right now. */
export function answerTeams(row) {
  if (row.state !== 'waiting') return [];
  const open = new Set(row.left.map((l) => l.id));
  return row.canAnswer.filter((id) => open.has(id));
}

export function overviewCounts(rows) {
  return { all: rows.length, mine: rows.filter((r) => answerTeams(r).length > 0).length };
}

export function filterOverview(rows, filter) {
  return filter === 'mine' ? rows.filter((r) => answerTeams(r).length > 0) : rows;
}

/** The "Nothing here yet" card: no samples and nothing waiting or declined. */
export function showEmptyCard({ rows, hasSamples }) {
  return !hasSamples && rows.length === 0;
}

export function teamOf(teams, id) {
  return (teams || []).find((x) => x.id === id) || null;
}

// ---------- Tips ----------

/** The next screen whose tip has not been seen, skipping the ticket screen. Null when none. */
export function nextTip(current, hidden, available = TIP_ORDER) {
  return available.find((s) => s !== current && !TIP_SKIP.includes(s) && !hidden.includes(s)) || null;
}

// ---------- Rules ----------

const clone = (config) => JSON.parse(JSON.stringify(config));
const edit = (config, fn) => {
  const next = clone(config);
  fn(next);
  return next;
};

export const opLabelKey = (op) => `page.rules.op.${op}`;
/** Does a condition with this op have a value of its own? "changes", "is empty" and "any other change" do not. */
export const takesValue = (op) => op !== 'changes' && op !== 'other' && op !== 'empty';

export function addRule(config) {
  const field = config.fields[0];
  if (!field) return config;
  return edit(config, (c) => c.rules.push({ id: newRuleId(c.rules), field: field.id, op: 'changes', value: '', needs: [] }));
}

// A rule id only has to be unique inside this config.
export function newRuleId(rules) {
  const used = new Set(rules.map((r) => r.id));
  let n = rules.length + 1;
  while (used.has(`rule-${n}`)) n += 1;
  return `rule-${n}`;
}

const plainRule = (rule) => {
  const { more, join, ...rest } = rule;
  return rest;
};

export function setRule(config, index, patch) {
  return edit(config, (c) => {
    let rule = { ...c.rules[index], ...patch };
    if (!takesValue(rule.op)) rule.value = '';
    // "Any other change" stands alone, so its extra conditions go.
    if (rule.op === 'other') rule = plainRule(rule);
    c.rules[index] = rule;
  });
}

/** May this rule get another condition? Not an "any other change" rule, and at most MAX_MORE extra ones. */
export const canAddCondition = (rule) => rule.op !== 'other' && (rule.more ?? []).length < MAX_MORE;

/** The rule with the join written on each extra condition and none on the rule, as saved now. Reads old rules too. */
const ownJoins = (rule) => {
  const joins = joinsOf(rule);
  const { join, ...rest } = rule;
  return rest.more?.length ? { ...rest, more: rest.more.map((c, j) => ({ ...c, join: joins[j] })) } : rest;
};

/**
 * Adds a condition line under a rule, linked by join ('and' or 'or'), on another detail when there is one.
 * It starts as "changes", so it has no error.
 */
export function addCondition(config, index, join = 'and') {
  const rule = config.rules[index];
  if (!rule || !canAddCondition(rule)) return config;
  const field = config.fields.find((f) => f.id !== rule.field) ?? config.fields.find((f) => f.id === rule.field);
  if (!field) return config;
  return edit(config, (c) => {
    const r = ownJoins(c.rules[index]);
    r.more = [...(r.more ?? []), { field: field.id, op: 'changes', value: '', join: join === 'or' ? 'or' : 'and' }];
    c.rules[index] = r;
  });
}

/** Changes one extra condition (at = 0 is the first extra line). */
export function setCondition(config, index, at, patch) {
  return edit(config, (c) => {
    const cond = { ...c.rules[index].more[at], ...patch };
    if (!takesValue(cond.op)) cond.value = '';
    c.rules[index].more[at] = cond;
  });
}

/** Takes one extra condition away. With none left, the rule is a plain one again. */
export function removeCondition(config, index, at) {
  return edit(config, (c) => {
    // The joins go on each line first, so the lines left keep theirs.
    const r = ownJoins(c.rules[index]);
    const more = (r.more ?? []).filter((_, j) => j !== at);
    c.rules[index] = more.length ? { ...r, more } : plainRule(r);
  });
}

/** The join before extra condition at (0 is the first extra line), or before every one when at is left out. */
export function setJoin(config, index, join, at) {
  return edit(config, (c) => {
    if (!c.rules[index].more?.length) return;
    const r = ownJoins(c.rules[index]);
    r.more = r.more.map((cond, j) => (at === undefined || j === at ? { ...cond, join: join === 'or' ? 'or' : 'and' } : cond));
    c.rules[index] = r;
  });
}

/** Does any condition of this rule look at this detail? */
export const ruleUses = (rule, fieldId) => conditionsOf(rule).some((x) => x.field === fieldId);

export function removeRule(config, index) {
  return edit(config, (c) => c.rules.splice(index, 1));
}

export function addNeed(config, index, id) {
  return edit(config, (c) => {
    if (id && !c.rules[index].needs.includes(id)) c.rules[index].needs.push(id);
  });
}

export function removeNeed(config, index, id) {
  return edit(config, (c) => {
    c.rules[index].needs = c.rules[index].needs.filter((n) => n !== id);
  });
}

/** Choices for the Add menu of one rule: teams plus blocking tickets, minus what is already there. */
export function needChoices(config, index) {
  const have = config.rules[index].needs;
  return [...config.teams.map((t) => t.id), ASKER, BLOCKERS].filter((id) => !have.includes(id));
}

/** Engine problem for each rule: { level, code, other? } or null. */
export function ruleProblems(config) {
  return config.rules.map((_, i) => ruleIssue(config.rules, i));
}

export const hasErrors = (config) => ruleProblems(config).some((p) => p && p.level === 'error') || unknownWords(config.message).length > 0;

export function fieldName(config, id) {
  const f = config.fields.find((x) => x.id === id);
  return f ? f.name : id;
}

/**
 * "Guests is above 30", or "Guests is above 30, or Start time is below 12 and Room is Hall A", for the notes.
 * joinText('and') gives the word. And binds tighter than or, so a comma sets the groups apart when they mix.
 */
export function ruleSummary(config, rule, opText, joinText = (j) => j) {
  const one = (c) => [fieldName(config, c.field), opText(c.op), takesValue(c.op) ? c.value : ''].filter((x) => x !== '' && x != null).join(' ');
  return conditionWords(rule, one, joinText('and'), joinText('or'));
}

/** Watched fields that are in use, split by who owns them. */
export function usedFields(config) {
  const used = config.fields.filter((f) => config.rules.some((r) => ruleUses(r, f.id)));
  return { ours: used.filter((f) => f.source === 'ours').map((f) => f.name), jira: used.filter((f) => f.source === 'jira').map((f) => f.name) };
}

export function addTeam(config, { id, groupId, name }) {
  if (config.teams.some((t) => t.groupId && t.groupId === groupId)) return config;
  const used = config.teams.map((t) => t.color);
  const color = COLORS.find((c) => !used.includes(c)) || COLORS[config.teams.length % COLORS.length];
  return edit(config, (c) => c.teams.push({ id, name, groupId, icon: 'user', color }));
}

/** Gives a team a Jira group, or none (null). A group another team already has is refused, as in addTeam. The team keeps its name. */
export function setTeamGroup(config, id, groupId) {
  if (groupId && config.teams.some((t) => t.id !== id && t.groupId === groupId)) return config;
  return setTeam(config, id, { groupId: groupId || null });
}

export function setTeam(config, id, patch) {
  return edit(config, (c) => {
    const team = c.teams.find((t) => t.id === id);
    if (team) Object.assign(team, patch);
  });
}

export function teamUse(config, id) {
  return config.rules.filter((r) => r.needs.includes(id)).length;
}

/** Why a team cannot go yet: 'busy' (a change waits for it), 'used' (rules use it), or null. */
export function removeBlock(config, busyTeams, id) {
  if (busyTeams && busyTeams[id]) return 'busy';
  return teamUse(config, id) ? 'used' : null;
}

/** Removes a team and takes it out of every rule. Refuses while a change waits for it. */
export function removeTeam(config, busyTeams, id) {
  if (busyTeams && busyTeams[id]) return config;
  return edit(config, (c) => {
    c.teams = c.teams.filter((t) => t.id !== id);
    for (const r of c.rules) r.needs = r.needs.filter((n) => n !== id);
  });
}

/** Details that can still be added: what Jira offers, minus what is already watched. */
export function fieldChoices(config, available) {
  return available.filter((f) => !config.fields.some((x) => x.id === f.id));
}

/** Adds a detail with one rule, so it is plain to see that its changes wait until the person asking confirms. */
export function addField(config, { id, name, source, icon = 'tag' }) {
  if (config.fields.some((f) => f.id === id)) return config;
  return edit(config, (c) => {
    c.fields.push({ id, name, source, icon });
    c.rules.push({ id: newRuleId(c.rules), field: id, op: 'other', value: '', needs: [ASKER] });
  });
}

export function setField(config, id, patch) {
  return edit(config, (c) => {
    const field = c.fields.find((f) => f.id === id);
    if (field) Object.assign(field, patch);
  });
}

/** How many rules use this detail, in any of their conditions. */
export const fieldUse = (config, id) => config.rules.filter((r) => ruleUses(r, id)).length;

/**
 * Takes a detail off the ticket panel, with every rule that looks at it. A rule that only had it as an extra
 * condition goes too, because without that condition it would hold far more often than its owner meant.
 */
export function removeField(config, id) {
  return edit(config, (c) => {
    c.fields = c.fields.filter((f) => f.id !== id);
    c.rules = c.rules.filter((r) => !ruleUses(r, id));
  });
}

export function groupChoices(config, groups) {
  return groups.filter((g) => !config.teams.some((t) => t.groupId === g.groupId));
}

export function setMessage(config, message) {
  return edit(config, (c) => {
    c.message = message;
  });
}

export function setButton(config, which, text) {
  return edit(config, (c) => {
    c.buttons[which] = text;
  });
}

/** What a button says on screen: the typed words, or the default when empty. */
export function buttonText(config, which, fallback) {
  const typed = String((config.buttons || {})[which] ?? '').trim();
  return typed || fallback;
}

/** Fills { } words. Unknown words stay as they are so a typo is visible. */
export function fillMessage(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (all, key) => (key in values ? values[key] : all));
}

/** Config as it goes to the server: trimmed buttons, empty ones back to the defaults. */
export function cleanConfig(config, defaults) {
  return edit(config, (c) => {
    c.buttons = { yes: buttonText(config, 'yes', defaults.yes), no: buttonText(config, 'no', defaults.no) };
    c.message = String(c.message || '').trim() || DEFAULT_MESSAGE;
  });
}

/** The same rules and wording? Used to skip a save when nothing changed. */
export const sameConfig = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- History ----------

export const STATUS_KINDS = { saved: 'done', changed: 'done', waiting: 'wait', declined: 'bad', outside: 'bad', cancelled: 'idle', putback: 'idle' };
export const statusKind = (status) => STATUS_KINDS[status] || 'idle';

export const EMPTY_FILTERS = { q: '', status: '', by: '', answered: '' };
export const hasFilters = (f) => Boolean(f.q || f.status || f.by || f.answered);

const rowText = (row) =>
  [row.issue.key, row.change.field, row.change.from, row.change.to, row.status, row.note, personKey(row.by), row.by && row.by.name, ...row.answered.map((p) => p.name)]
    .join(' ')
    .toLowerCase();

export function filterHistory(rows, f) {
  const q = lower(f.q).trim();
  return rows.filter(
    (r) => (!f.status || r.status === f.status)
      && (!f.by || personKey(r.by) === f.by)
      && (!f.answered || r.answered.some((p) => personKey(p) === f.answered))
      && (!q || rowText(r).includes(q)),
  );
}

const uniquePeople = (people) => {
  const seen = new Map();
  for (const p of people) if (p && personKey(p) && !seen.has(personKey(p))) seen.set(personKey(p), p.name);
  return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
};

/** Choices for the three filter menus, built from the rows we have. */
export function historyChoices(rows) {
  return {
    statuses: [...new Set(rows.map((r) => r.status))],
    by: uniquePeople(rows.map((r) => r.by)),
    answered: uniquePeople(rows.flatMap((r) => r.answered)),
  };
}

/** Which "nobody" word to show in Answered by. */
export function nobodyKey(status) {
  return status === 'waiting' ? 'waiting' : status === 'saved' ? 'saved' : 'other';
}

export const hasSteps = (row) => row.steps.length > 1;

// ---------- Errors ----------

/** Reads { ok, error } style replies. Returns { code, params } or null. */
export function errorOf(reply) {
  if (!reply || reply.ok !== false) return null;
  return { code: (reply.error && reply.error.code) || 'jira-failed', params: (reply.error && reply.error.params) || {} };
}

// ---------- Dates ----------

/** "Today 6:05 AM" for today, "Dec 19 11:20 AM" otherwise. Unreadable dates are shown as they came. */
export function whenText(at, todayWord, now = new Date(), locale) {
  const d = new Date(at);
  if (at == null || at === '' || Number.isNaN(d.getTime())) return String(at ?? '');
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const today = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return today ? `${todayWord} ${time}` : `${d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${time}`;
}
