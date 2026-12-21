// Rules engine. Pure functions: no Jira calls, no clock, no storage.
// rule   = { field, op, value, needs: [teamId | BLOCKERS | ASKER] }
// op 'other' = any change no other rule of that detail matched. With no 'other' rule, the person asking must confirm.
// An 'other' rule that needs nobody lets those changes save at once.
// change = { by, from: {field: old}, to: {field: new}, needs: {id: [reason]}, answers: {teamId: accountId} }

export const BLOCKERS = 'blockers';
export const ASKER = 'asker';
export const OPS = ['changes', 'above', 'below', 'is', 'other'];

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const number = (v) => (/^-?\d+(\.\d+)?$/.test(text(v)) ? Number(text(v)) : NaN);
const same = (a, b) => {
  const x = number(a);
  const y = number(b);
  return Number.isNaN(x) || Number.isNaN(y) ? text(a).toLowerCase() === text(b).toLowerCase() : x === y;
};
const isLimit = (op) => op === 'above' || op === 'below';
const noValue = (op) => op === 'changes' || op === 'other';

/** Only the fields that really differ, as [{ field, from, to }]. */
export function diff(now, next) {
  return Object.keys(next)
    .filter((f) => text(now[f]) !== text(next[f]))
    .map((f) => ({ field: f, from: text(now[f]), to: text(next[f]) }));
}

/** Problems with the typed values, as [{ field, code }]. */
export function problems(rules, now, next) {
  return diff(now, next).flatMap(({ field, to }) => {
    if (!to) return [{ field, code: 'empty' }];
    const limited = rules.some((r) => r.field === field && isLimit(r.op));
    return limited && Number.isNaN(number(to)) ? [{ field, code: 'number' }] : [];
  });
}

function matches(rule, to) {
  if (noValue(rule.op)) return true;
  if (rule.op === 'is') return same(to, rule.value);
  const value = number(to);
  const limit = number(rule.value);
  // A limit that cannot be read must never let a change slip through.
  if (Number.isNaN(value) || Number.isNaN(limit)) return true;
  return rule.op === 'above' ? value > limit : value < limit;
}

/** Who must act before this change can be saved: { id: [{ field, op, value }] }. Empty means save now. */
export function check(rules, now, next, hasBlockers) {
  const needs = {};
  for (const { field, to } of diff(now, next)) {
    const own = rules.filter((r) => r.field === field);
    // A rule with nobody in it does nothing, as the Rules page says. Only 'other' with nobody lets a change through.
    const hit = own.filter((r) => r.op !== 'other' && r.needs.length && matches(r, to));
    const other = own.filter((r) => r.op === 'other');
    const used = hit.length ? hit : other.length ? other : [{ field, op: 'other', value: '', needs: [ASKER] }];
    for (const rule of used) {
      for (const id of rule.needs) {
        if (id === BLOCKERS && !hasBlockers) continue;
        const reasons = (needs[id] ??= []);
        if (!reasons.some((r) => r.field === field && r.op === rule.op && same(r.value, rule.value))) {
          reasons.push({ field, op: rule.op, value: noValue(rule.op) ? '' : text(rule.value) });
        }
      }
    }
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

/** A problem with one rule row, for the Rules page: { level, code, other? } or null. */
export function ruleIssue(rules, i) {
  const rule = rules[i];
  const twin = rules.findIndex((r) => r.field === rule.field && r.op === rule.op && (noValue(rule.op) || same(r.value, rule.value)));
  if (twin < i) return { level: 'error', code: 'duplicate', other: twin };
  if (rule.op === 'other') return null; // nobody here means: save at once
  if (rule.op !== 'changes' && !text(rule.value)) return { level: 'error', code: 'value' };
  if (isLimit(rule.op) && Number.isNaN(number(rule.value))) return { level: 'error', code: 'number' };
  if (!rule.needs.length) return { level: 'warning', code: 'nobody' };
  if (rule.op === 'changes') return null;
  const other = rules.findIndex((r, j) => j !== i && r.field === rule.field && rule.needs.every((n) => r.needs.includes(n))
    && (r.op === 'changes'
      || (r.op === rule.op && rule.op === 'above' && number(r.value) < number(rule.value))
      || (r.op === rule.op && rule.op === 'below' && number(r.value) > number(rule.value))));
  return other >= 0 ? { level: 'warning', code: 'covered', other } : null;
}
