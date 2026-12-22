// Every decision the ticket panel makes, as plain functions. The screens only draw what these return.
// Words are never built here. Functions return a key (and params) for t(), or { text } for text that came from Jira.
import { ASKER, BLOCKERS, check, conditionsOf, diff, groupsOf, joinsOf, problems, remaining } from '../../engine/engine.js';

const EMPTY = { key: 'shared.empty' };

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());
const asNumber = (v) => (/^-?\d+(\.\d+)?$/.test(clean(v)) ? Number(clean(v)) : NaN);

export const fieldName = (fields, id) => fields.find((f) => f.id === id)?.name ?? id;
export const teamOf = (teams, id) => teams.find((x) => x.id === id) ?? null;
export const openBlockers = (view) => view.blockers.filter((b) => !b.done);

/** Text key for teams that got no email, by why: no-group, mail-off or other. */
export const mailNoteKey = (reason, count) => `ticket.waiting.mail.${{ 'no-group': count === 1 ? 'noGroupOne' : 'noGroupMany', 'mail-off': 'mailOff' }[reason] ?? 'other'}`;

// ---- the form --------------------------------------------------------------------------------------------------

/** Only the details that really differ: { fieldId: value }. This is what the server is sent. */
export function nextValues(view, draft) {
  return Object.fromEntries(diff(view.values, draft).map((c) => [c.field, c.to]));
}

/** Why the draft cannot be sent yet: { code, params? } or null. */
export function draftProblem(view, draft) {
  if (!diff(view.values, draft).length) return { code: 'same' };
  const [first] = problems(view.config.rules, view.values, draft);
  return first ? { code: first.code, params: { field: fieldName(view.config.fields, first.field) } } : null;
}

/** Text key for the main button: it follows the values. save, ask or saveWhenUnblocked. */
export function buttonKey(view, draft) {
  if (draftProblem(view, draft)) return 'save';
  const ids = Object.keys(check(view.config.rules, view.values, draft, openBlockers(view).length > 0));
  if (!ids.length) return 'save';
  if (ids.every((id) => id === BLOCKERS)) return 'saveWhenUnblocked';
  return ids.every((id) => id === BLOCKERS || id === ASKER) ? 'hold' : 'ask';
}

/**
 * The small line under a field: what is allowed without asking. { key, params }.
 * Limits come from rules with one condition. A rule that also looks at other details adds "unless ...",
 * because whether it counts depends on those details too.
 */
export function fieldHint(rules, fieldId) {
  const base = plainHint(rules.filter((r) => conditionsOf(r).length === 1), fieldId);
  const joined = rules.some((r) => r.needs.length && conditionsOf(r).length > 1 && conditionsOf(r).some((c) => c.field === fieldId));
  if (!joined || base.key === 'ticket.hint.any') return base;
  return { key: 'ticket.hint.withMore', params: { hint: base } };
}

function plainHint(rules, fieldId) {
  const free = rules.some((r) => r.field === fieldId && r.op === 'other' && !r.needs.length);
  const own = rules.filter((r) => r.field === fieldId && r.needs.length && r.op !== 'other');
  const limits = (op) => own.filter((r) => r.op === op).map((r) => asNumber(r.value)).filter((n) => !Number.isNaN(n));
  const high = limits('above');
  const low = limits('below');
  const hi = high.length ? Math.min(...high) : null;
  const lo = low.length ? Math.max(...low) : null;
  const exact = own.find((r) => r.op === 'is');
  // Without an "any other change" rule that needs nobody, the rest waits for the person asking.
  const held = free ? '' : 'Held';
  if (own.some((r) => r.op === 'changes')) return { key: 'ticket.hint.any' };
  // "Is not" counts for almost every value, so it says so before any limit.
  const not = own.find((r) => r.op === 'isnot');
  if (not) return { key: `ticket.hint.isnot${held}`, params: { value: clean(not.value) } };
  if (hi !== null && lo !== null) return { key: `ticket.hint.between${held}`, params: { low: lo, high: hi } };
  if (hi !== null) return { key: `ticket.hint.upTo${held}`, params: { high: hi } };
  if (lo !== null) return { key: `ticket.hint.from${held}`, params: { low: lo } };
  if (exact) return { key: `ticket.hint.is${held}`, params: { value: clean(exact.value) } };
  if (own.some((r) => r.op === 'empty')) return { key: `ticket.hint.empty${held}` };
  return { key: free ? 'ticket.hint.none' : 'ticket.hint.held' };
}

/** A change worth trying first, from the rules: { field, value } (field is a name) or null. */
export function tryIdea(config, values) {
  for (const rule of config.rules.filter((r) => conditionsOf(r).length === 1)) {
    const f = config.fields.find((x) => x.id === rule.field);
    const limit = asNumber(rule.value);
    if (!f || !rule.needs.length) continue;
    if (rule.op === 'above' && !Number.isNaN(limit)) return { field: f.name, value: String(limit + 1) };
    if (rule.op === 'below' && !Number.isNaN(limit)) return { field: f.name, value: String(limit - 1) };
    if (rule.op === 'is' && clean(rule.value) && clean(values[f.id]) !== clean(rule.value)) return { field: f.name, value: clean(rule.value) };
  }
  return null;
}

/** The three sentences of the ticket tip. */
export function tipSteps(view) {
  if (view.waiting) return [{ key: 'ticket.tip.pick' }, { key: 'ticket.tip.answer' }];
  const idea = tryIdea(view.config, view.values);
  return [
    idea ? { key: 'ticket.tip.try', params: idea } : { key: 'ticket.tip.tryAny' },
    { key: 'ticket.tip.ask' },
    { key: 'ticket.tip.finish' },
  ];
}

// ---- reasons ---------------------------------------------------------------------------------------------------

/**
 * One reason from the engine, ready for t(): "Guests would be above 30".
 * A rule with more conditions reads "Guests is above 30 and Room is Hall A". And binds tighter than or, so when the
 * groups mix, a comma sets them apart: "Guests is above 30, or Start is below 12 and Room is Hall A".
 */
export function reasonLine(reason, fields) {
  const params = { field: fieldName(fields, reason.field), value: reason.value };
  if (!reason.more?.length) return { key: `ticket.reason.${reason.op}`, params };
  const cond = (c) => ({ key: `ticket.cond.${c.op}`, params: { field: fieldName(fields, c.field), value: c.value } });
  const joined = (items, key) => items.reduce((left, right) => ({ key, params: { left, right } }));
  const groups = groupsOf(reason);
  const mixed = groups.length > 1 && groups.some((g) => g.length > 1);
  return joined(groups.map((g) => joined(g.map(cond), 'ticket.cond.and')), mixed ? 'ticket.cond.orGroups' : 'ticket.cond.or');
}

/**
 * Who must act, grouped by why. Teams that share the same reasons share one "Because ..." heading.
 * Returns [{ ids, reasons: [{ key, params }] }] in the order first seen. skip lists ids to leave out.
 */
export function groupNeeds(needs, fields, skip = []) {
  const groups = new Map();
  for (const id of Object.keys(needs)) {
    if (skip.includes(id)) continue;
    const why = needs[id].map((r) => JSON.stringify([r.field, r.op, r.value, joinsOf(r), (r.more ?? []).map((c) => [c.field, c.op, c.value])])).join('&');
    if (!groups.has(why)) groups.set(why, { ids: [], reasons: needs[id].map((r) => reasonLine(r, fields)) });
    groups.get(why).ids.push(id);
  }
  return [...groups.values()];
}

/** One who-must-act row: a team, or the blocking tickets. */
export function whoRow(id, view, answers = {}) {
  if (id === BLOCKERS) return { id, blockers: true, label: blockerLabel(view.blockers), sub: { key: 'ticket.blockers.sub' } };
  if (id === ASKER) {
    const who = answers[id]?.name || view.waiting?.by?.name || view.asker?.name || '';
    return { id, blockers: false, team: { id, name: '', icon: 'user', color: 'gray' }, label: { key: 'ticket.asker.label' }, sub: who ? { text: who } : null };
  }
  const team = teamOf(view.config.teams, id);
  // A sample person's name only on a sample ticket. On a real one, only the person who answered.
  const who = answers[id]?.name || (view.sample ? team?.sampleName : '') || '';
  return { id, blockers: false, team: team ?? { id, name: id, icon: 'user', color: 'gray' }, label: { text: team?.name ?? id }, sub: who ? { text: who } : null };
}

export function blockerLabel(blockers) {
  const list = blockers.some((b) => !b.done) ? blockers.filter((b) => !b.done) : blockers;
  if (list.length === 1) return { text: `${list[0].key} ${list[0].summary}` };
  return { key: 'ticket.blockers.many', params: { n: list.length } };
}

// ---- preview ---------------------------------------------------------------------------------------------------

/** Everything the "What would happen?" box shows. data is the server reply to preview. */
export function previewModel(view, data) {
  const ids = Object.keys(data.needs);
  const n = ids.length;
  return {
    n,
    tone: n ? 'wait' : 'good',
    title: n ? { key: n > 1 ? 'ticket.preview.mustMany' : 'ticket.preview.mustOne', params: { n } } : { key: 'ticket.preview.now' },
    note: n ? { key: n > 1 ? 'ticket.preview.waitsMany' : 'ticket.preview.waitsOne', params: { n } } : null,
    groups: groupNeeds(data.needs, view.config.fields),
    unaffected: (n ? data.notNeeded : []).map((id) => teamOf(view.config.teams, id)).filter(Boolean),
    showMail: ids.some((id) => id !== BLOCKERS && id !== ASKER),
    status: (id) => (id === BLOCKERS ? { kind: 'wait', key: 'ticket.preview.mustBeDone' } : id === ASKER ? { kind: 'wait', key: 'ticket.preview.youConfirm' } : { kind: 'wait', key: 'ticket.preview.mustConfirm' }),
  };
}

// ---- waiting ---------------------------------------------------------------------------------------------------

/** How long ago, as a key and a count. at is a date string or milliseconds. */
export function ago(at, now = Date.now()) {
  const then = typeof at === 'number' ? at : Date.parse(at);
  if (Number.isNaN(then)) return { key: 'ticket.ago.now' };
  const minutes = Math.floor((now - then) / 60000);
  if (minutes < 1) return { key: 'ticket.ago.now' };
  if (minutes < 60) return { key: minutes === 1 ? 'ticket.ago.minute' : 'ticket.ago.minutes', params: { n: minutes } };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: hours === 1 ? 'ticket.ago.hour' : 'ticket.ago.hours', params: { n: hours } };
  const days = Math.floor(hours / 24);
  return { key: days === 1 ? 'ticket.ago.day' : 'ticket.ago.days', params: { n: days } };
}

/** What is still open on a waiting change. Uses the server's list, or works it out with the engine. */
export function leftOf(view) {
  const w = view.waiting;
  return w.left ?? remaining({ needs: w.needs, answers: w.answers ?? {} }, openBlockers(view).map((b) => b.key));
}

export function waitingModel(view, now = Date.now()) {
  const w = view.waiting;
  const total = Object.keys(w.needs).length;
  const left = leftOf(view);
  const mine = left.filter((id) => id !== BLOCKERS && view.me.canAnswer.includes(id));
  return {
    total,
    done: total - left.length,
    progress: total ? (total - left.length) / total : 0,
    mine,
    title: { key: mine.length ? 'ticket.waiting.mine' : 'ticket.waiting.title' },
    keep: w.changes.map((c) => ({
      key: total > 1 ? 'ticket.waiting.keepMany' : 'ticket.waiting.keepOne',
      params: { field: fieldName(view.config.fields, c.field), from: c.from || EMPTY, to: c.to || EMPTY, n: total },
    })),
    asked: w.reason ? { key: 'ticket.waiting.said', params: { reason: w.reason } } : { key: 'ticket.waiting.asked', params: { when: ago(w.at, now) } },
    groups: groupNeeds(w.needs, view.config.fields, mine),
    isDone: (id) => !left.includes(id),
    // On the team that must answer, but asked for the change themselves.
    ownChange: left.some((id) => id !== BLOCKERS && id !== ASKER && view.me.teams.includes(id) && !view.me.canAnswer.includes(id)),
    canCancel: Boolean(view.me.isAsker),
  };
}

/** Status text for one waiting row: { kind, key }. */
export function rowStatus(id, done) {
  if (id === BLOCKERS) return done ? { kind: 'done', key: 'ticket.status.done' } : { kind: 'wait', key: 'ticket.status.notDone' };
  return done ? { kind: 'done', key: 'ticket.status.confirmed' } : { kind: 'wait', key: 'ticket.status.waiting' };
}

/** A decline needs a reason. Returns an error code or null. */
export const declineProblem = (reason) => (clean(reason) ? null : 'reason');

// ---- what to show ----------------------------------------------------------------------------------------------

/** The coloured tag in the title row. Outside beats declined beats waiting. */
export function tagOf(view) {
  if (view.outside) return { kind: 'bad', key: 'ticket.tag.outside' };
  if (view.declined && !view.waiting) return { kind: 'bad', key: 'ticket.tag.declined' };
  if (view.waiting) return { kind: 'wait', key: 'ticket.tag.waiting', params: { n: leftOf(view).length } };
  return { kind: 'idle', key: 'ticket.tag.idle' };
}

/** Which boxes show above the panel, and what the panel itself holds. as is the sample "Act as" choice. */
export function layout(view, as = '') {
  return {
    outside: Boolean(view.outside),
    declined: Boolean(view.declined) && !view.waiting,
    saved: view.saved && !view.waiting ? view.saved : null,
    body: view.waiting ? 'waiting' : view.outside ? 'choose' : view.sample && as ? 'nothing' : 'form',
  };
}

/** Buttons on the blue sample bar. */
export function sampleBar(view) {
  const open = openBlockers(view);
  return {
    finish: open.length ? open[0].key : null,
    outside: !view.waiting && !view.outside,
    canRemove: view.canRemoveSamples === true,
  };
}

/** What pressing "Sample" or "Remove samples" opens: the question for an admin, a note for anyone else. */
export const removeStep = (view) => (view.canRemoveSamples === true ? 'ask' : 'denied');

/** After these errors the screen is out of date, so read it again. */
export const needsRefresh = (code) => ['stale', 'busy', 'already', 'not-needed', 'conflict'].includes(code);

// ---- linked pages ----------------------------------------------------------------------------------------------

/** Field ids touched by a list of { field } changes, once each. */
export const changedFields = (changes) => [...new Set(changes.map((c) => c.field))];

/** Splits linked items and counts them. */
export function linkGroups(items) {
  const auto = items.filter((i) => i.auto);
  const hand = items.filter((i) => !i.auto);
  return { auto, hand, total: items.length };
}

/** The line under a link name. */
export function linkNote(item) {
  if (item.auto) return { key: 'ticket.links.autoNote' };
  if (item.quote) return { text: `"${item.quote}"` };
  return item.heading ? { text: item.heading } : null;
}

/** Summary key: unknown before it is opened, then by count. */
export function linkSummary(groups) {
  if (!groups) return 'ticket.links.summaryUnknown';
  if (!groups.total) return 'ticket.links.summaryNone';
  return groups.total === 1 ? 'ticket.links.summaryOne' : 'ticket.links.summaryMany';
}
