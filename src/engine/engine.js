// Rules engine. Pure functions: no Jira calls, no clock, no storage.
// rule   = { field, op, value, needs: [teamId | BLOCKERS | ASKER], more?: [{ field, op, value, join? }], join?: 'and' | 'or' }
//   field, op and value are the first condition, so a rule saved before 'more' existed reads the same.
//   more holds up to MAX_MORE extra conditions. Each one's join links it to the condition before it. An extra
//   condition with no join of its own takes the rule's join, as rules saved before per-condition joins did
//   ('and' when that is missing too). And binds tighter than or: "A or B and C" means A, or both B and C. So the
//   conditions split into and-groups at each 'or', and the rule's condition holds when any group holds in full.
//   A condition on a detail this change touches reads its new value. One on an untouched detail reads its value now.
//   A rule counts for a change only when its whole condition holds and it looks at a detail the change touches.
// op 'isnot' = the value is anything but value, matched as 'is' matches. op 'empty' = the value is blank; it takes no value.
// op 'other' = any change no other rule of that detail matched. With no 'other' rule, the person asking must confirm.
// An 'other' rule that needs nobody lets those changes save at once. It never has more conditions.
// change = { by, from: {field: old}, to: {field: new}, needs: {id: [reason]}, answers: {teamId: accountId} }

export const BLOCKERS = 'blockers';
export const ASKER = 'asker';
export const OPS = ['changes', 'above', 'below', 'is', 'isnot', 'empty', 'other'];
/** Ops an extra condition may use. 'other' only makes sense on its own. */
export const MORE_OPS = ['changes', 'above', 'below', 'is', 'isnot', 'empty'];
export const JOINS = ['and', 'or'];
export const MAX_MORE = 3;

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const number = (v) => (/^-?\d+(\.\d+)?$/.test(text(v)) ? Number(text(v)) : NaN);
const same = (a, b) => {
  const x = number(a);
  const y = number(b);
  return Number.isNaN(x) || Number.isNaN(y) ? text(a).toLowerCase() === text(b).toLowerCase() : x === y;
};
const isLimit = (op) => op === 'above' || op === 'below';
/** Ops with no value of their own. 'empty' looks at the value, but has nothing to compare it with. */
const noValue = (op) => op === 'changes' || op === 'other' || op === 'empty';
/** Ops that compare text, so they also hold on a detail that is empty or not a number. */
function compares(op, value, wanted) {
  if (op === 'is') return same(value, wanted);
  if (op === 'isnot') return !same(value, wanted);
  return text(value) === ''; // empty
}
const isCompare = (op) => op === 'is' || op === 'isnot' || op === 'empty';

/** Only the fields that really differ, as [{ field, from, to }]. */
export function diff(now, next) {
  return Object.keys(next)
    .filter((f) => text(now[f]) !== text(next[f]))
    .map((f) => ({ field: f, from: text(now[f]), to: text(next[f]) }));
}

/** Every condition of a rule, the first one included: [{ field, op, value }]. */
export function conditionsOf(rule) {
  const first = { field: rule.field, op: rule.op, value: rule.value };
  return rule.op === 'other' || !Array.isArray(rule.more) ? [first] : [first, ...rule.more.slice(0, MAX_MORE)];
}
export const joinOf = (rule) => (rule.join === 'or' ? 'or' : 'and');
/** The join before each extra condition: ['and' | 'or'], one per extra one. Works on a rule or on a reason. */
export const joinsOf = (rule) => conditionsOf(rule).slice(1).map((c) => (c.join === 'or' || (c.join === undefined && joinOf(rule) === 'or') ? 'or' : 'and'));
/** The conditions in and-groups, split at each 'or': [[cond]]. The condition holds when any group holds in full. */
export function groupsOf(rule) {
  const joins = joinsOf(rule);
  const groups = [[]];
  conditionsOf(rule).forEach((c, i) => {
    if (i && joins[i - 1] === 'or') groups.push([]);
    groups.at(-1).push(c);
  });
  return groups;
}
/**
 * A rule or reason in words. one(cond) words one condition. And joins inside a group; or joins the groups, after a
 * comma when a group has more than one condition: "Guests above 30, or Start time below 12 and Room is X".
 */
export function conditionWords(rule, one, and = 'and', or = 'or') {
  const groups = groupsOf(rule);
  const mixed = groups.length > 1 && groups.some((g) => g.length > 1);
  return groups.map((g) => g.map(one).join(` ${and} `)).join(mixed ? `, ${or} ` : ` ${or} `);
}
const hasMore = (rule) => conditionsOf(rule).length > 1;

/** Problems with the typed values, as [{ field, code }]. */
export function problems(rules, now, next) {
  return diff(now, next).flatMap(({ field, to }) => {
    // Clearing a detail is refused, unless one of its rules says what an empty value needs.
    if (!to) return rules.some((r) => conditionsOf(r).some((c) => c.field === field && c.op === 'empty')) ? [] : [{ field, code: 'empty' }];
    const limited = rules.some((r) => conditionsOf(r).some((c) => c.field === field && isLimit(c.op)));
    return limited && Number.isNaN(number(to)) ? [{ field, code: 'number' }] : [];
  });
}

function matches(rule, to) {
  if (isCompare(rule.op)) return compares(rule.op, to, rule.value);
  if (noValue(rule.op)) return true;
  const value = number(to);
  const limit = number(rule.value);
  // A limit that cannot be read must never let a change slip through.
  if (Number.isNaN(value) || Number.isNaN(limit)) return true;
  return rule.op === 'above' ? value > limit : value < limit;
}

/**
 * Does one condition hold? touched = the details this change touches, values = the ticket as it would be.
 * On a touched detail it reads the new value, as before. On an untouched one it reads the value now:
 * "changes" is false there, and a value that is empty or not a number does not count as above or below.
 */
function holds(cond, touched, values) {
  if (touched.has(cond.field)) return matches(cond, values[cond.field]);
  if (cond.op === 'changes') return false;
  if (isCompare(cond.op)) return compares(cond.op, values[cond.field], cond.value);
  const value = number(values[cond.field]);
  const limit = number(cond.value);
  if (Number.isNaN(value) || Number.isNaN(limit)) return false;
  return cond.op === 'above' ? value > limit : value < limit;
}

/** Does the rule count for this change? Its whole condition holds, and it looks at a detail the change touches. */
function fires(rule, touched, values) {
  if (!conditionsOf(rule).some((c) => touched.has(c.field))) return false;
  return groupsOf(rule).some((group) => group.every((c) => holds(c, touched, values)));
}

/** The reason a rule gives: its first condition, and for a rule with more, those with the join before each one. */
function reasonOf(rule) {
  const cond = (c) => ({ field: c.field, op: c.op, value: noValue(c.op) ? '' : text(c.value) });
  const [first, ...more] = conditionsOf(rule).map(cond);
  const joins = joinsOf(rule);
  return more.length ? { ...first, more: more.map((c, i) => ({ ...c, join: joins[i] })) } : first;
}
// Old reasons kept the join on the reason, new ones on each extra condition. joinsOf reads both the same way.
const reasonKey = (r) => JSON.stringify([r.field, r.op, r.value.toLowerCase(), (r.more ?? []).map((c, i) => [joinsOf(r)[i], c.field, c.op, c.value.toLowerCase()])]);

/** Who must act before this change can be saved: { id: [{ field, op, value, join?, more? }] }. Empty means save now. */
export function check(rules, now, next, hasBlockers) {
  const needs = {};
  const add = (rule) => {
    const reason = reasonOf(rule);
    for (const id of rule.needs) {
      if (id === BLOCKERS && !hasBlockers) continue;
      const reasons = (needs[id] ??= []);
      if (!reasons.some((r) => reasonKey(r) === reasonKey(reason))) reasons.push(reason);
    }
  };
  const changed = diff(now, next);
  const touched = new Set(changed.map((c) => c.field));
  const values = { ...now, ...next };
  // A rule with nobody in it does nothing, as the Rules page says. Only 'other' with nobody lets a change through.
  const hit = rules.filter((r) => r.op !== 'other' && r.needs.length && fires(r, touched, values));
  hit.forEach(add);
  // A touched detail that no hit rule looks at falls to its 'other' rule, or to the person asking.
  for (const { field } of changed) {
    if (hit.some((r) => conditionsOf(r).some((c) => c.field === field))) continue;
    const other = rules.filter((r) => r.field === field && r.op === 'other');
    for (const rule of other.length ? other : [{ field, op: 'other', value: '', needs: [ASKER] }]) add(rule);
  }
  return needs;
}

/** Start a change. Returns { kind: 'invalid' | 'same' | 'save' | 'wait', ... }. */
export function propose({ rules, now, next, by, reason = '', hasBlockers = false }) {
  const changes = diff(now, next);
  if (!changes.length) return { kind: 'same' };
  const bad = problems(rules, now, next);
  if (bad.length) return { kind: 'invalid', problems: bad };
  const needs = check(rules, now, next, hasBlockers);
  const from = Object.fromEntries(changes.map((c) => [c.field, c.from]));
  const to = Object.fromEntries(changes.map((c) => [c.field, c.to]));
  if (!Object.keys(needs).length) return { kind: 'save', from, to };
  return { kind: 'wait', change: { by, reason: text(reason), from, to, needs, answers: {} } };
}

/** May this person answer for this team? Returns null when allowed, or a code. */
export function mayAnswer(change, teamId, person, members, { sample = false } = {}) {
  if (teamId === BLOCKERS || !change.needs[teamId]) return 'not-needed';
  if (change.answers[teamId]) return 'already';
  // Only the person who asked confirms a change no rule covers, so it is on record who let it through.
  if (teamId === ASKER) return sample || person === change.by ? null : 'not-asker';
  if (!sample && person === change.by) return 'own-change';
  if (!sample && !members.includes(person)) return 'not-member';
  return null;
}

export function confirm(change, teamId, person, members, options) {
  const error = mayAnswer(change, teamId, person, members, options);
  return error ? { error } : { change: { ...change, answers: { ...change.answers, [teamId]: person } } };
}

export function decline(change, teamId, person, members, reason, options) {
  // The person asking confirms or cancels. A "no" from them is a cancel, not a decline.
  if (teamId === ASKER) return { error: 'not-needed' };
  const error = mayAnswer(change, teamId, person, members, options);
  if (error) return { error };
  return text(reason) ? { declined: { teamId, person, reason: text(reason) } } : { error: 'reason' };
}

/** What is still open. openBlockers = keys of blocking tickets that are not done, read live. */
export function remaining(change, openBlockers) {
  return Object.keys(change.needs).filter((id) => (id === BLOCKERS ? openBlockers.length > 0 : !change.answers[id]));
}

/**
 * Last look before saving. Always call it with values, rules and blockers read just now.
 * stale: someone changed the value meanwhile. wait: something is open. save: go ahead.
 */
export function settle({ change, rules, now, openBlockers, hasBlockers = openBlockers.length > 0 }) {
  if (Object.keys(change.from).some((f) => text(now[f]) !== change.from[f])) return { kind: 'stale' };
  const fresh = check(rules, now, { ...now, ...change.to }, hasBlockers);
  // Rules may have been added while waiting. Needs are only ever added, never quietly dropped.
  const updated = { ...change, needs: { ...change.needs, ...fresh } };
  const left = remaining(updated, openBlockers);
  return left.length ? { kind: 'wait', change: updated, left } : { kind: 'save', change: updated };
}

const sameCond = (a, b) => a.field === b.field && a.op === b.op && (noValue(a.op) || same(a.value, b.value));
const sameSet = (x, y, eq) => x.length === y.length && x.every((c) => y.some((d) => eq(c, d))) && y.every((d) => x.some((c) => eq(c, d)));
/** Two rules with the same and-groups, in any order, each with the same conditions in any order. */
function sameConditions(a, b) {
  return sameSet(groupsOf(a), groupsOf(b), (g, h) => sameSet(g, h, sameCond));
}

/** Two conditions on one detail that no value can meet together, such as "above 30" and "is empty". */
function clash(a, b) {
  const [x, y] = [a, b].sort((p, q) => OPS.indexOf(p.op) - OPS.indexOf(q.op)); // above, below, is, isnot, empty
  if (isLimit(x.op) && y.op === 'empty') return true;
  if (x.op === 'is' && y.op === 'is') return !same(x.value, y.value);
  if (x.op === 'is' && y.op === 'isnot') return same(x.value, y.value);
  if (x.op === 'is' && y.op === 'empty') return text(x.value) !== '';
  return x.op === 'above' && y.op === 'below' && number(x.value) >= number(y.value);
}

/** For each and-group, the detail it can never match on, or null. A rule can match through any group that can. */
function neverFields(rule) {
  return groupsOf(rule).map((g) => g.find((c, i) => g.slice(i + 1).some((d) => d.field === c.field && clash(c, d)))?.field ?? null);
}

/**
 * A problem with one rule row, for the Rules page: { level, code, other?, at? } or null.
 * at is the index of the condition with the problem: 0 is the first, 1 the first extra one.
 */
export function ruleIssue(rules, i) {
  const rule = rules[i];
  const twin = rules.findIndex((r) => sameConditions(r, rule));
  if (twin < i) return { level: 'error', code: 'duplicate', other: twin };
  if (rule.op === 'other') return Array.isArray(rule.more) && rule.more.length ? { level: 'error', code: 'otherMore' } : null; // nobody here means: save at once
  if (Array.isArray(rule.more) && rule.more.length > MAX_MORE) return { level: 'error', code: 'tooMany' };
  if (rule.join !== undefined && !JOINS.includes(rule.join)) return { level: 'error', code: 'join' };
  const conds = conditionsOf(rule);
  const badJoin = conds.findIndex((c, at) => at > 0 && c.join !== undefined && !JOINS.includes(c.join));
  if (badJoin > 0) return { level: 'error', code: 'join', at: badJoin };
  for (const [at, c] of conds.entries()) {
    if (at > 0 && !MORE_OPS.includes(c.op)) return { level: 'error', code: 'otherMore', at };
    if (!noValue(c.op) && !text(c.value)) return { level: 'error', code: 'value', at, field: c.field };
    if (c.op === 'empty' && text(c.value)) return { level: 'error', code: 'noValue', at, field: c.field };
    if (isLimit(c.op) && Number.isNaN(number(c.value))) return { level: 'error', code: 'number', at, field: c.field };
    if (conds.findIndex((d) => sameCond(c, d)) < at) return { level: 'error', code: 'repeat', at };
  }
  // Every group can never match: the rule never does. Only some: those parts are dead, the rule still works.
  const never = neverFields(rule);
  if (never.every(Boolean)) return { level: 'warning', code: 'never', field: never[0] };
  if (never.some(Boolean)) return { level: 'warning', code: 'neverPart', field: never.find(Boolean) };
  if (!rule.needs.length) return { level: 'warning', code: 'nobody' };
  // Coverage is only worked out for one condition. With more, a rule can count when another detail changes.
  if (rule.op === 'changes' || hasMore(rule)) return null;
  const other = rules.findIndex((r, j) => j !== i && !hasMore(r) && r.field === rule.field && rule.needs.every((n) => r.needs.includes(n))
    && (r.op === 'changes'
      || (r.op === rule.op && rule.op === 'above' && number(r.value) < number(rule.value))
      || (r.op === rule.op && rule.op === 'below' && number(r.value) > number(rule.value))));
  return other >= 0 ? { level: 'warning', code: 'covered', other } : null;
}
