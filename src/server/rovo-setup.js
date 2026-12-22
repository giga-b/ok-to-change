// Rovo actions that read and change one project's setup: details, teams, rules and the email words.
// Every change is saved with setup.saveRules, the same path as the Rules page, so the same checks and the same
// admin rule apply. Names from the chat are matched to real ids here. Unknown or unclear names are refused with
// the valid choices, so no id is ever made up. Each answer is read back from the saved config.
import { ASKER, BLOCKERS, MAX_MORE, MORE_OPS, OPS, joinsOf, ruleIssue } from '../engine/engine.js';
import * as model from '../ui/page/model.js';
import { AppError } from './jira.js';
import { accountOf, card, list, say, whenText } from './rovo.js';
import { COLORS, ICONS } from './setup.js';

const PROJECT = /^[A-Z][A-Z0-9_]*$/;
const ISSUE = /^([A-Z][A-Z0-9_]*)-\d+$/;
const MAX_CHOICES = 20;
/** How long a can-set-up card counts as seen. The same as for the what-if card. */
export const CHECK_MINUTES = 10;

export const clean = (v) => (v === null || v === undefined ? '' : String(v)).trim();
export const norm = (v) => clean(v).toLowerCase().replace(/\s+/g, ' ');
export const given = (v) => clean(v) !== '';

// Plain words a person may use for each condition. Anything else is refused.
const CONDITIONS = {
  above: ['above', 'over', 'goes over', 'goes above', 'go over', 'go above', 'is above', 'is over', 'more than', 'greater than', 'higher than', 'bigger than', 'exceeds', '>'],
  below: ['below', 'under', 'goes under', 'goes below', 'go under', 'go below', 'is below', 'is under', 'less than', 'fewer than', 'lower than', 'smaller than', '<'],
  is: ['is', 'equals', 'is equal to', 'becomes', 'set to', '='],
  isnot: ['is not', 'isnot', 'not', 'is anything but', 'anything but', 'is other than', 'is not equal to', 'not equal to', 'does not equal', 'is no longer', '!='],
  empty: ['is empty', 'empty', 'is blank', 'blank', 'is cleared', 'cleared', 'becomes empty', 'has no value'],
  changes: ['changes', 'change', 'any change', 'changed', 'is changed', 'edited'],
  other: ['other', 'any other change', 'anything else', 'not covered', 'everything else'],
};
const BLOCKER_WORDS = ['blockers', 'blocker', 'blocking tickets', 'blocking ticket', 'every blocking ticket', 'blocked'];
const ASKER_WORDS = ['asker', 'the person asking', 'person asking', 'the asker', 'requester'];
const NOBODY_WORDS = ['nobody', 'no one', 'none', 'noone'];

// Refusals that need one more answer from the person, so the reply asks instead of saying "not changed".
const QUESTIONS = ['alreadySetUp', 'samplesNeedTemplate', 'samplesDemo', 'setUpNothing', 'ruleWords', 'missing', 'unknown', 'ambiguous', 'badChoice', 'choice', 'needTeams', 'badProject', 'badTicket', 'noField', 'noChoices', 'whichTeam', 'whichMove', 'needReason', 'unknownGroup', 'emptyName', 'unknownCondition', 'unclearCondition', 'noMore'];

/**
 * A refusal with plain words. Nothing has been saved when one is thrown. A key with a dot is a full path, such as
 * ticket.error.busy. The reply is a card: a status line, the reason, and the choices when there are some.
 * shape: { status, rows } to use a card made for this case instead, or { summary } for a card made elsewhere.
 */
export class Refusal extends Error {
  constructor(key, params = {}, shape = null) {
    super(key);
    const path = key.includes('.') ? key : `setup.error.${key}`;
    const code = path.split('.').at(-1);
    const status = shape?.status ?? (QUESTIONS.includes(code) ? 'question' : code === 'busy' ? 'busy' : code === 'failed' ? 'error' : 'stopped');
    const rows = shape?.rows ?? [['why', say(path, params)], ['choices', params.choices]];
    this.result = { outcome: 'refused', code, changed: false, summary: shape?.summary ?? card(status, {}, rows) };
  }
}
export const refuse = (key, params, shape) => { throw new Refusal(key, params, shape); };
export const choices = (names) => (names.length > MAX_CHOICES ? `${list(names.slice(0, MAX_CHOICES))} ${say('setup.more', { count: names.length - MAX_CHOICES })}` : list(names));

/**
 * One item by id or name. An exact match wins. Otherwise a single partial match is used, and two or more are unclear.
 * Returns the item, or throws a refusal that lists the choices.
 */
export function pick(items, wanted, what, project, nameOf = (x) => x.name) {
  const w = norm(wanted);
  if (!w) refuse('missing', { what: say(`setup.what.${what}`) });
  if (!items.length) refuse('noChoices', { what: say(`setup.what.${what}`), project });
  const exact = items.filter((x) => norm(x.id) === w || norm(nameOf(x)) === w);
  const loose = w.length < 3 ? [] : items.filter((x) => {
    const n = norm(nameOf(x));
    return n.length >= 3 && (n.includes(w) || w.includes(n));
  });
  const found = exact.length ? exact : loose;
  if (found.length === 1) return found[0];
  const names = (found.length ? found : items).map(nameOf);
  return refuse(found.length ? 'ambiguous' : 'unknown', { what: say(`setup.what.${what}`), name: clean(wanted), project, choices: choices(names) });
}

/** A yes or no from the chat, or the old true or false. Empty is no. Anything else is refused. */
export function yesNo(wanted, what) {
  if (wanted === true || wanted === false) return wanted;
  const w = norm(wanted);
  if (['yes', 'true', 'y'].includes(w)) return true;
  if (['', 'no', 'false', 'n'].includes(w)) return false;
  return refuse('badChoice', { what: say(`setup.what.${what}`), name: clean(wanted), choices: list(['yes', 'no']) });
}

/** The answer to "Add to it, or replace it?": true replaces, false adds, null when it was not given. */
export function replaceOf(wanted) {
  if (wanted === true || wanted === false) return wanted;
  const w = norm(wanted);
  if (!w) return null;
  if (w === 'replace') return true;
  if (['add', 'add to it', 'keep'].includes(w)) return false;
  return yesNo(wanted, 'replace');
}

// A template by the words people use. The ids are the ones setup.js TEMPLATES has.
const TEMPLATE_WORDS = {
  event: ['event', 'events', 'event booking', 'event bookings', 'booking', 'bookings'],
  release: ['release', 'releases', 'software release', 'software', 'web shop', 'webshop', 'shop'],
  itsm: ['itsm', 'it service desk', 'service desk', 'it', 'it support', 'help desk', 'helpdesk'],
  none: ['', 'none', 'no', 'no template', 'nothing', 'blank', 'custom', 'my own', 'own'],
};
export function templateOf(wanted) {
  const w = norm(wanted).replace(/\s+template$/, '');
  const found = Object.keys(TEMPLATE_WORDS).find((k) => TEMPLATE_WORDS[k].includes(w));
  return found ?? refuse('badChoice', { what: say('setup.what.template'), name: clean(wanted), choices: list(Object.keys(TEMPLATE_WORDS).map((k) => say(`setup.template.${k}`))) });
}

/** A word from a fixed list, such as an icon or a color. */
function fixed(wanted, options, what) {
  const w = norm(wanted);
  if (options.includes(w)) return w;
  return refuse('badChoice', { what: say(`setup.what.${what}`), name: clean(wanted), choices: list(options) });
}

export function conditionOf(wanted) {
  const w = norm(wanted).replace(/^(when|if)\s+/, '');
  const op = Object.keys(CONDITIONS).find((k) => CONDITIONS[k].includes(w));
  return op ?? refuse('badChoice', { what: say('setup.what.condition'), name: clean(wanted), choices: list(OPS.map((o) => say(`setup.op.${o}`))) });
}

const JOIN_WORDS = { and: ['and', 'all', 'both', 'all of them', '&&'], or: ['or', 'any', 'either', 'any of them', '||'] };

/** "and" or "or" from the chat. Anything else is refused. */
export function joinWord(wanted) {
  const w = norm(wanted);
  const found = Object.keys(JOIN_WORDS).find((k) => JOIN_WORDS[k].includes(w));
  return found ?? refuse('badChoice', { what: say('setup.what.join'), name: clean(wanted), choices: list(Object.keys(JOIN_WORDS)) });
}

/**
 * Extra conditions from the chat, such as "Room is Hall A; Budget above 5000". Strict: a semicolon splits them,
 * each starts with a watched detail's exact name, then a condition word, then the value. Anything unclear is
 * refused with the choices, so nothing is guessed.
 */
export function moreOf(config, wanted, project) {
  const text = clean(wanted);
  if (NOBODY_WORDS.includes(norm(text))) return [];
  const parts = text.split(/\s*;\s*/).filter(Boolean);
  if (!parts.length) refuse('missing', { what: say('setup.what.more') });
  if (parts.length > MAX_MORE) refuse('tooMany', { count: MAX_MORE });
  return parts.map((raw) => {
    // "or Budget above 5000": its own join. A detail whose name starts with "and" or "or" is read as the detail.
    const lead = /^(and|or)\s+/i.exec(raw);
    const named = config.fields.some((f) => norm(raw) === norm(f.name) || norm(raw).startsWith(`${norm(f.name)} `));
    if (!lead || named) return conditionPart(config, raw, project);
    return { ...conditionPart(config, raw.slice(lead[0].length), project), join: lead[1].toLowerCase() };
  });
}

/**
 * "Guests above 30 or Start time below 12 and Room is Hall A" as [{ text, join }]: the first condition, then each
 * next one with the join before it. It splits only where and or or comes right before a watched detail's name.
 */
export function splitWhen(config, when) {
  const names = config.fields.map((f) => norm(f.name)).sort((a, b) => b.length - a.length);
  const parts = [];
  let rest = clean(when);
  let join = null;
  for (;;) {
    const re = /\s+(and|or)\s+/gi;
    let cut = null;
    for (let m = re.exec(rest); m && !cut; m = re.exec(rest)) {
      const after = norm(rest.slice(m.index + m[0].length));
      if (names.some((n) => after === n || after.startsWith(`${n} `))) cut = m;
    }
    if (!cut) return [...parts, { text: rest, join }];
    parts.push({ text: rest.slice(0, cut.index), join });
    join = cut[1].toLowerCase();
    rest = rest.slice(cut.index + cut[0].length);
  }
}

/**
 * One condition in plain words, such as "Guests above 30": a watched detail's exact name, a condition word, then
 * the value. allowOther: "Guests any other change" is fine too, for a rule's main condition.
 */
export function conditionPart(config, raw, project, { allowOther = false } = {}) {
  const names = [...config.fields].sort((a, b) => b.name.length - a.name.length);
  const ops = allowOther ? OPS : MORE_OPS;
  const words = ops.flatMap((op) => CONDITIONS[op].map((w) => ({ op, w }))).sort((a, b) => b.w.length - a.w.length);
  const startsWith = (s, w) => norm(s) === w || norm(s).startsWith(`${w} `) || (/^[<>=]$/.test(w) && norm(s).startsWith(w));
  const part = clean(raw).replace(/\s+/g, ' ');
  const field = names.find((f) => startsWith(part, norm(f.name)));
  if (!field) refuse('unknownCondition', { name: part, project, choices: choices(config.fields.map((f) => f.name)) });
  const rest = clean(part.slice(norm(field.name).length));
  if (!allowOther && CONDITIONS.other.some((w) => norm(rest) === w)) refuse('otherMore');
  const word = words.find(({ w }) => startsWith(rest, w));
  if (!word) refuse('badChoice', { what: say('setup.what.condition'), name: rest || part, choices: list(ops.map((o) => say(`setup.op.${o}`))) });
  const value = clean(rest.slice(word.w.length));
  if ((word.op === 'changes' || word.op === 'other') && value) refuse('unclearCondition', { name: part });
  if (word.op === 'empty' && value) refuse('noValue', { field: field.name });
  if (model.takesValue(word.op) && !value) refuse('empty', { field: field.name });
  // "Room is Hall A and Budget above 5000" in one part could mean two conditions. Ask for a semicolon instead.
  const spaced = ` ${norm(value)} `;
  if (config.fields.some((f) => ['and', 'or'].some((j) => spaced.includes(` ${j} ${norm(f.name)} `)))) refuse('unclearCondition', { name: part });
  return { field: field.id, op: word.op, value };
}

/** "Catering, Rooms and blocking tickets" as ids. Commas split; "and" splits only when the whole part is not a name. */
function teamIds(config, wanted, project) {
  const text = clean(wanted);
  if (!text) refuse('needTeams');
  if (NOBODY_WORDS.includes(norm(text))) return [];
  const one = (part) => {
    const p = norm(part);
    if (BLOCKER_WORDS.includes(p)) return BLOCKERS;
    if (ASKER_WORDS.includes(p)) return ASKER;
    return pick(config.teams, part, 'team', project).id;
  };
  const ids = [];
  for (const part of text.split(/\s*[,;]\s*/).filter(Boolean)) {
    const exact = config.teams.some((t) => norm(t.name) === norm(part)) || BLOCKER_WORDS.includes(norm(part)) || ASKER_WORDS.includes(norm(part));
    const pieces = exact ? [part] : part.split(/\s+(?:and|&)\s+/i).map((s) => s.replace(/^and\s+/i, '')).filter(Boolean);
    for (const piece of pieces) ids.push(one(piece));
  }
  return [...new Set(ids)];
}

// ---- plain words for what is saved ---------------------------------------------------------------------

const fieldName = (config, id) => config.fields.find((f) => f.id === id)?.name ?? id;
const whoName = (config, id) => {
  if (id === BLOCKERS) return say('blockersOnly');
  if (id === ASKER) return say('asker');
  return config.teams.find((t) => t.id === id)?.name ?? id;
};

export function ruleText(config, rule) {
  const field = fieldName(config, rule.field);
  const who = list(rule.needs.map((id) => whoName(config, id)));
  if (rule.op === 'other') return rule.needs.length ? say('setup.rule.otherWaits', { field, who }) : say('setup.rule.otherFree', { field });
  const when = whenText(rule, (id) => fieldName(config, id));
  return rule.needs.length ? say('setup.rule.waits', { when, who }) : say('setup.rule.nobody', { when });
}
/**
 * The rules in the order the chat lists them: as saved, the same order the Rules tab shows, so "rule 4" is the
 * same row in both places. An "any other change" rule stays where it sits.
 */
export const listed = (rules) => [...rules];
/** A rule's number as the chat lists it, from 1. change-rule and remove-item read numbers the same way. */
const numberOf = (config, rule) => listed(config.rules).indexOf(rule) + 1;
const ruleLine = (config, rule) => say('setup.rule.line', { number: numberOf(config, rule), text: ruleText(config, rule) });
/** A rule as a bullet with its number as the label: "- **Rule 4:** when ...". */
const ruleRow = (config, rule) => `- **${say('setup.rule.label', { number: numberOf(config, rule) })}:** ${ruleText(config, rule)}`;

/** "2 rules" and the like. Empty for none, so the row is left out. */
const rulesCount = (count) => (count ? say(count === 1 ? 'count.ruleOne' : 'count.rules', { count }) : '');
/** "1 detail", "3 teams": a count with its word, singular for one. kind: detail, team or rule. */
const countOf = (kind, count) => say(count === 1 ? `count.${kind}One` : `count.${kind}s`, { count });
const lookText = (icon, color) => say('setup.look', { icon, color: color || say('setup.noColor') });
const groupText = (team) => (team.groupId ? say('setup.team.hasGroup') : say('setup.team.noGroup', { name: team.name }));
const lost = (p) => card('lost', {}, [['why', say('setup.saved.lost', { project: p.key })]]);

/** A note when a saved rule is covered by another one, or can never match. Errors never reach here: saveRules refuses them. */
function ruleNote(config, rule) {
  const issue = ruleIssue(config.rules, config.rules.indexOf(rule));
  if (issue?.code === 'covered') return say('setup.warn.covered', { number: numberOf(config, config.rules[issue.other]) });
  if (issue?.code === 'never' || issue?.code === 'neverPart') return neverNote(config, rule);
  return '';
}

/** "Rule 2 can never match", or only part of it, for conditions no value can meet together. A warning only: it still saves. */
function neverNote(config, rule) {
  const issue = ruleIssue(config.rules, config.rules.indexOf(rule));
  if (issue?.code !== 'never' && issue?.code !== 'neverPart') return '';
  return say(`setup.warn.${issue.code}`, { number: numberOf(config, rule), field: fieldName(config, issue.field) });
}

/**
 * One line per rule that can never match, in full or in part, such as "- ⚠️ Rule 2 can never match: Guests is above
 * 30 and Guests is empty." can-set-up shows them before the save, and set-up-project again after it.
 */
function neverLines(config) {
  return listed(config.rules).flatMap((rule) => {
    const code = ruleIssue(config.rules, config.rules.indexOf(rule))?.code;
    if (code !== 'never' && code !== 'neverPart') return [];
    return [`- ⚠️ ${say(`setup.warn.${code}Check`, { number: numberOf(config, rule), when: whenText(rule, (id) => fieldName(config, id)) })}`];
  });
}

/** A rule by its id, or by its number as listed ("2", "rule 2", "#2"). */
function ruleOf(config, wanted, project) {
  const w = norm(wanted);
  if (!w) refuse('missing', { what: say('setup.what.rule') });
  const byId = config.rules.find((r) => norm(r.id) === w);
  if (byId) return byId;
  const n = /^(?:rule\s*)?#?\s*(\d{1,3})$/.exec(w);
  const shown = listed(config.rules);
  if (n && shown[Number(n[1]) - 1]) return shown[Number(n[1]) - 1];
  if (!config.rules.length) refuse('noChoices', { what: say('setup.what.rule'), project });
  return refuse('unknown', { what: say('setup.what.rule'), name: clean(wanted), project, choices: choices(listed(config.rules).map((r) => ruleLine(config, r))) });
}

// ---- the actions ----------------------------------------------------------------------------------------

/** The project from the chat, or from the page the person is on. Read as the person, so a hidden one is not found. */
export async function projectFrom(jira, payload) {
  let key = clean(payload.project).toUpperCase() || clean(payload.context?.jira?.projectKey).toUpperCase() || clean(payload.context?.jira?.issueKey).toUpperCase();
  key = ISSUE.exec(key)?.[1] ?? key;
  if (!PROJECT.test(key)) refuse('badProject');
  try {
    const p = await jira.getProject(key);
    return { id: p.id, key: p.key };
  } catch (error) {
    if (error instanceof AppError && error.code === 'no-permission') refuse('noPermission', { project: key });
    if (error instanceof AppError && error.code === 'not-found') refuse('noProject', { project: key });
    throw error;
  }
}


/** services: the server parts. setup.saveRules does every check the Rules page gets. */
export function createRovoSetup({ setup, jira, changes, sample, newId, store = null, now = Date.now }) {
  const projectOf = (payload) => projectFrom(jira, payload);

  async function mustAdminOf(project) {
    try {
      await setup.mustAdmin(project.id);
    } catch (error) {
      if (error instanceof AppError && error.code === 'not-admin') refuse('notAdmin', { project: project.key });
      throw error;
    }
  }

  /** Turns a refusal from the Rules page checks into plain words. */
  function saveRefusal(error, project, next) {
    const p = error.params ?? {};
    const rule = next.rules.find((r) => r.id === p.rule);
    switch (error.code) {
      case 'not-admin': return new Refusal('notAdmin', { project: project.key });
      case 'conflict': return new Refusal('conflict', { project: project.key });
      case 'busy': return new Refusal('busy', { name: p.name, ticket: p.ticket || say('setup.hiddenTicket') });
      case 'number': return new Refusal('number', { field: p.field ?? '' });
      case 'empty': return rule ? new Refusal('empty', { field: p.field ?? '' }) : new Refusal('emptyName');
      case 'no-value': return new Refusal('noValue', { field: p.field ?? '' });
      case 'same': {
        const twin = rule ? ruleIssue(next.rules, next.rules.indexOf(rule))?.other : undefined;
        return new Refusal('same', { project: project.key, rule: twin === undefined ? '' : ruleLine(next, next.rules[twin]) });
      }
      default: return new Refusal('invalid', { project: project.key });
    }
  }

  /**
   * The one way a change is saved. change(config, project) returns { config, after(saved) }.
   * after() reads the saved config, never the input, and returns the summary.
   */
  async function write(payload, change) {
    const project = await projectOf(payload);
    await mustAdminOf(project);
    const old = await changes.getConfig(project.id);
    const next = await change(old, project);
    if (model.sameConfig(old, next.config)) refuse('nothing', { project: project.key });
    try {
      await setup.saveRules(project.id, { ...next.config, version: old.version });
    } catch (error) {
      if (error instanceof AppError) throw saveRefusal(error, project, next.config);
      throw error;
    }
    const saved = await changes.getConfig(project.id);
    return { outcome: 'saved', changed: true, project: project.key, summary: next.after(saved, project) };
  }

  const iconOf = (v) => (given(v) ? fixed(v, ICONS, 'icon') : undefined);
  const colorOf = (v, { allowNone = false } = {}) => {
    if (!given(v)) return undefined;
    if (allowNone && NOBODY_WORDS.includes(norm(v))) return null;
    return fixed(norm(v) === 'grey' ? 'gray' : v, COLORS, 'color');
  };

  /** A Jira group by its exact name, found as the person. */
  async function groupOf(wanted) {
    const found = await jira.findGroups(clean(wanted).slice(0, 100));
    const exact = found.filter((g) => norm(g.name) === norm(wanted));
    if (exact.length === 1) return exact[0];
    if (!found.length) return refuse('noGroup', { name: clean(wanted) });
    return refuse('unknownGroup', { name: clean(wanted), choices: choices(found.map((g) => g.name)) });
  }
  function checkGroupFree(config, groupId, teamId) {
    const owner = config.teams.find((t) => t.groupId === groupId && t.id !== teamId);
    if (owner) refuse('groupUsed', { team: owner.name });
  }

  async function getSetup(payload) {
    const project = await projectOf(payload);
    const config = await changes.getConfig(project.id);
    const canEdit = await jira.isAdmin(project.id);
    const none = say('setup.read.none');
    return {
      outcome: 'setup',
      changed: false,
      project: project.key,
      canEdit,
      details: config.fields.map((f) => ({ id: f.id, name: f.name, icon: f.icon, color: f.color ?? null })),
      teams: config.teams.map((t) => ({ id: t.id, name: t.name, hasGroup: Boolean(t.groupId), icon: t.icon, color: t.color })),
      rules: listed(config.rules).map((r, i) => ({ number: i + 1, id: r.id, text: ruleText(config, r) })),
      message: config.message,
      buttons: config.buttons,
      choices: { conditions: OPS.map((o) => say(`setup.op.${o}`)), joins: ['and', 'or'], maxMore: MAX_MORE, icons: ICONS, colors: COLORS, emailWords: model.MESSAGE_WORDS.map((w) => `{${w}}`) },
      summary: card('setup', { project: project.key }, [
        ['details', list(config.fields.map((f) => f.name)) || none],
        ['teams', list(config.teams.map((t) => t.name)) || none],
        ['rules', rulesCount(config.rules.length) || none],
        ...listed(config.rules).map((r) => ruleRow(config, r)),
        ...listed(config.rules).map((r) => ['note', neverNote(config, r)]),
        ['edit', say(canEdit ? 'setup.read.canEdit' : 'setup.read.readOnly')],
      ]),
    };
  }

  /**
   * { more } from the chat, or nothing, each extra condition with its join. "Any other change" stands alone.
   * "none" takes the extra ones away. A condition that starts with and or or keeps that join; the rest take andOr,
   * else oldJoin: 'or' when the rule had only or before, so an or rule never turns into and unasked.
   */
  function extraOf(config, payload, project, op, oldJoin = 'and') {
    if (!given(payload.more)) {
      if (given(payload.andOr)) refuse('missing', { what: say('setup.what.more') });
      return {};
    }
    const more = moreOf(config, payload.more, project);
    if (!more.length) return {};
    if (op === 'other') refuse('otherMore');
    const rest = given(payload.andOr) ? joinWord(payload.andOr) : oldJoin === 'or' ? 'or' : 'and';
    return { more: more.map((c) => ({ ...c, join: c.join ?? rest })) };
  }

  /** The value a rule keeps: none for "changes", "is empty" and "any other change". "Is empty" with a value is refused. */
  const ruleValue = (op, value, field = '') => {
    if (op === 'empty' && given(value)) refuse('noValue', { field });
    return model.takesValue(op) ? clean(value) : '';
  };

  async function addRule(payload) {
    return write(payload, (config, project) => {
      const field = pick(config.fields, payload.detail, 'detail', project.key);
      const op = conditionOf(payload.condition);
      const rule = { id: model.newRuleId(config.rules), field: field.id, op, value: ruleValue(op, payload.value, field.name), needs: teamIds(config, payload.teams, project.key), ...extraOf(config, payload, project.key, op) };
      return {
        config: { ...config, rules: [...config.rules, rule] },
        after: (saved, p) => {
          const got = saved.rules.find((r) => r.id === rule.id);
          return got ? card('ruleAdded', {}, [['project', p.key], ruleRow(saved, got), ['note', ruleNote(saved, got)]]) : lost(p);
        },
      };
    });
  }

  async function changeRule(payload) {
    return write(payload, (config, project) => {
      const rule = ruleOf(config, payload.rule, project.key);
      const patch = {};
      if (given(payload.detail)) patch.field = pick(config.fields, payload.detail, 'detail', project.key).id;
      if (given(payload.condition)) patch.op = conditionOf(payload.condition);
      if (given(payload.value)) patch.value = clean(payload.value);
      if (given(payload.teams)) patch.needs = teamIds(config, payload.teams, project.key);
      let next = model.setRule(config, config.rules.indexOf(rule), patch);
      const now = next.rules[config.rules.indexOf(rule)];
      // "Is empty" has nothing to compare with, so a value given with it is refused, not quietly dropped.
      if (now.op === 'empty' && given(payload.value)) refuse('noValue', { field: config.fields.find((f) => f.id === now.field)?.name ?? '' });
      if (given(payload.more)) {
        const allOr = rule.more?.length && joinsOf(rule).every((j) => j === 'or');
        const extra = extraOf(config, payload, project.key, now.op, allOr ? 'or' : 'and');
        const { more, join, ...plain } = now;
        next = { ...next, rules: next.rules.map((r) => (r.id === rule.id ? { ...plain, ...extra } : r)) };
      } else if (given(payload.andOr)) {
        if (!now.more?.length) refuse('noMore');
        next = model.setJoin(next, config.rules.indexOf(rule), joinWord(payload.andOr));
      }
      return {
        config: next,
        after: (saved, p) => {
          const got = saved.rules.find((r) => r.id === rule.id);
          return got ? card('ruleChanged', {}, [['project', p.key], ruleRow(saved, got), ['note', ruleNote(saved, got)]]) : lost(p);
        },
      };
    });
  }

  async function addTeam(payload) {
    return write(payload, async (config, project) => {
      const name = clean(payload.name).slice(0, 100);
      if (!name) refuse('missing', { what: say('setup.what.teamName') });
      if (config.teams.some((t) => norm(t.name) === norm(name))) refuse('teamExists', { project: project.key, name });
      const icon = iconOf(payload.icon);
      const color = colorOf(payload.color);
      const group = given(payload.group) ? await groupOf(payload.group) : null;
      if (group) checkGroupFree(config, group.groupId);
      const id = `team-${newId()}`;
      // With no color asked for, the same first free color the Rules page picks.
      const used = config.teams.map((t) => t.color);
      const free = COLORS.find((c) => !used.includes(c)) || COLORS[config.teams.length % COLORS.length];
      const team = { id, name, groupId: group?.groupId ?? null, icon: icon ?? 'user', color: color ?? free };
      return {
        config: { ...config, teams: [...config.teams, team] },
        after: (saved, p) => {
          const got = saved.teams.find((t) => t.id === id);
          return got ? card('teamAdded', {}, [['project', p.key], ['team', got.name], ['look', lookText(got.icon, got.color)], ['group', groupText(got)]]) : lost(p);
        },
      };
    });
  }

  async function changeTeam(payload) {
    return write(payload, async (config, project) => {
      const team = pick(config.teams, payload.team, 'team', project.key);
      const patch = {};
      if (given(payload.newName)) {
        const name = clean(payload.newName).slice(0, 100);
        if (config.teams.some((t) => t.id !== team.id && norm(t.name) === norm(name))) refuse('teamExists', { project: project.key, name });
        patch.name = name;
      }
      if (given(payload.icon)) patch.icon = iconOf(payload.icon);
      if (given(payload.color)) patch.color = colorOf(payload.color);
      if (given(payload.group)) {
        const group = await groupOf(payload.group);
        checkGroupFree(config, group.groupId, team.id);
        patch.groupId = group.groupId;
      }
      return {
        config: model.setTeam(config, team.id, patch),
        after: (saved, p) => {
          const got = saved.teams.find((t) => t.id === team.id);
          return got ? card('teamChanged', {}, [['project', p.key], ['team', got.name], ['look', lookText(got.icon, got.color)], ['group', groupText(got)]]) : lost(p);
        },
      };
    });
  }

  /** The rule asked for along with a new detail, or null. Teams with no condition means "any change". */
  function ruleInputs(config, payload, project) {
    if (!given(payload.condition) && !given(payload.teams) && !given(payload.value)) return null;
    const op = given(payload.condition) ? conditionOf(payload.condition) : 'changes';
    const rule = { op, value: ruleValue(op, payload.value, clean(payload.name)), needs: teamIds(config, payload.teams, project) };
    // The value checks the Rules page makes, done now, before a new Jira field could be made for nothing.
    const issue = ruleIssue([{ field: 'new', ...rule }], 0);
    if (issue?.code === 'number') refuse('number', { field: clean(payload.name) });
    if (issue?.code === 'value') refuse('empty', { field: clean(payload.name) });
    return rule;
  }

  /** Adds the rule for a new detail. "Any other change" takes the place of the default rule the detail starts with. */
  function withRule(config, fieldId, rule) {
    if (rule.op === 'other') {
      const i = config.rules.findIndex((r) => r.field === fieldId && r.op === 'other');
      return model.setRule(config, i, { needs: rule.needs });
    }
    return { ...config, rules: [...config.rules, { id: model.newRuleId(config.rules), field: fieldId, ...rule }] };
  }

  /** The rule a new detail starts with: any other change waits for the person asking. */
  const isStandard = (r) => r.op === 'other' && r.needs.length === 1 && r.needs[0] === ASKER;

  async function addDetail(payload) {
    return write(payload, async (config, project) => {
      const name = clean(payload.name).slice(0, 100);
      if (!name) refuse('missing', { what: say('setup.what.detailName') });
      const icon = iconOf(payload.icon);
      const color = colorOf(payload.color);
      const watched = config.fields.find((f) => norm(f.name) === norm(name));
      if (watched) refuse('detailExists', { project: project.key, name: watched.name });
      // An optional first rule, checked before anything is made, so one confirmation does both.
      const rule = ruleInputs(config, payload, project.key);
      const offered = model.fieldChoices(config, await jira.listFields(project.id));
      let field;
      const exact = offered.filter((f) => norm(f.name) === norm(name));
      if (exact.length === 1) field = exact[0];
      else if (exact.length > 1) refuse('ambiguous', { what: say('setup.what.field'), name, project: project.key, choices: choices(exact.map((f) => `${f.name} (${f.id})`)) });
      else if (yesNo(payload.makeNew, 'makeNew')) field = (await setup.addField(project.id, name)).field;
      else refuse('noField', { name, choices: choices(offered.map((f) => f.name)) || say('setup.read.none') });
      let next = model.addField(config, { id: field.id, name: field.name, source: field.source, icon: icon ?? 'tag' });
      if (color) next = model.setField(next, field.id, { color });
      if (rule) next = withRule(next, field.id, rule);
      return {
        config: next,
        after: (saved, p) => {
          const got = saved.fields.find((f) => f.id === field.id);
          if (!got) return lost(p);
          // The rule asked for first, then the standard one, whatever their numbers.
          const rules = listed(saved.rules).filter((r) => r.field === got.id).sort((a, b) => isStandard(a) - isStandard(b));
          return card(rule ? 'detailAddedRule' : 'detailAdded', {}, [
            ['project', p.key], ['detail', got.name], ['look', lookText(got.icon, got.color)],
            // Every new detail also gets the standard rule. Say so plainly, so it never looks like a surprise.
            ...rules.map((r) => (isStandard(r) ? ['also', say('setup.saved.alsoOther', { rule: ruleLine(saved, r) })] : ruleRow(saved, r))),
            ...rules.map((r) => ['note', ruleNote(saved, r)]),
          ]);
        },
      };
    });
  }

  async function changeDetail(payload) {
    return write(payload, (config, project) => {
      const field = pick(config.fields, payload.detail, 'detail', project.key);
      const patch = {};
      if (given(payload.icon)) patch.icon = iconOf(payload.icon);
      const color = colorOf(payload.color, { allowNone: true });
      let next = model.setField(config, field.id, patch);
      if (color === null) next = { ...next, fields: next.fields.map((f) => (f.id === field.id ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'color')) : f)) };
      else if (color) next = model.setField(next, field.id, { color });
      return {
        config: next,
        after: (saved, p) => {
          const got = saved.fields.find((f) => f.id === field.id);
          return got ? card('detailChanged', {}, [['project', p.key], ['detail', got.name], ['look', lookText(got.icon, got.color)]]) : lost(p);
        },
      };
    });
  }

  async function removeItem(payload) {
    const kind = norm(payload.kind);
    if (!['rule', 'team', 'detail'].includes(kind)) refuse('badChoice', { what: say('setup.what.kind'), name: clean(payload.kind), choices: list(['rule', 'team', 'detail']) });
    return write(payload, (config, project) => {
      if (kind === 'rule') {
        const rule = ruleOf(config, payload.which, project.key);
        const text = ruleText(config, rule);
        return {
          config: model.removeRule(config, config.rules.indexOf(rule)),
          after: (saved, p) => (saved.rules.some((r) => r.id === rule.id) ? lost(p) : card('ruleRemoved', {}, [['project', p.key], ['rule', text], ['rulesLeft', saved.rules.length]])),
        };
      }
      if (kind === 'team') {
        const team = pick(config.teams, payload.which, 'team', project.key);
        const uses = model.teamUse(config, team.id);
        return {
          config: model.removeTeam(config, {}, team.id),
          after: (saved, p) => (saved.teams.some((t) => t.id === team.id) ? lost(p) : card('teamRemoved', {}, [['project', p.key], ['team', team.name], ['takenOut', rulesCount(uses)]])),
        };
      }
      const field = pick(config.fields, payload.which, 'detail', project.key);
      const uses = model.fieldUse(config, field.id);
      return {
        config: model.removeField(config, field.id),
        after: (saved, p) => (saved.fields.some((f) => f.id === field.id) ? lost(p) : card('detailRemoved', {}, [['project', p.key], ['detail', field.name], ['rulesRemoved', rulesCount(uses)]])),
      };
    });
  }

  async function changeMessage(payload) {
    return write(payload, (config) => {
      let next = config;
      if (given(payload.message)) {
        const bad = model.unknownWords(payload.message);
        if (bad.length) refuse('unknownWords', { bad: list(bad.map((w) => `{${w}}`)), words: list(model.MESSAGE_WORDS.map((w) => `{${w}}`)) });
        next = model.setMessage(next, clean(payload.message).slice(0, 1000));
      }
      if (given(payload.yesButton)) next = model.setButton(next, 'yes', clean(payload.yesButton).slice(0, 40));
      if (given(payload.noButton)) next = model.setButton(next, 'no', clean(payload.noButton).slice(0, 40));
      return {
        config: next,
        after: (saved, p) => card('message', {}, [['project', p.key], ['email', `"${saved.message}"`], ['buttons', `${saved.buttons.yes} / ${saved.buttons.no}`]]),
      };
    });
  }

  // ---- set-up-project: a whole setup in one go -------------------------------------------------------

  /** Many items from one chat answer, split by ; or a new line, and by commas where a name never has one. "none" is none. */
  function itemsOf(wanted, { commas = true, max = 10, what }) {
    const text = clean(wanted);
    if (!text || NOBODY_WORDS.includes(norm(text))) return [];
    const items = text.split(commas ? /\s*[;,\n]\s*/ : /\s*[;\n]\s*/).map(clean).filter(Boolean);
    if (items.length > max) refuse('tooManyItems', { what: say(`setup.what.${what}`), count: max });
    return items;
  }

  /** A rule in add-rule's words: "Guests above 30 needs Catering, Rooms". Returns the condition text and the teams text. */
  function ruleWordsOf(line) {
    const at = /\s+(?:needs|need|waits for|asks|ask|->|→)\s+/i.exec(line);
    if (!at) refuse('ruleWords', { name: line });
    return [line.slice(0, at.index), line.slice(at.index + at[0].length)];
  }

  /** The new id for a detail that is only a name so far. Swapped for the real Jira field id just before the save. */
  const swapField = (config, from, to) => ({
    ...config,
    fields: config.fields.map((f) => (f.id === from ? { ...f, id: to } : f)),
    rules: config.rules.map((r) => ({ ...r, field: r.field === from ? to : r.field, ...(r.more ? { more: r.more.map((c) => ({ ...c, field: c.field === from ? to : c.field })) } : {}) })),
  });

  /** The same inputs, in one string, so set-up-project can tell it is setting up what can-set-up showed. */
  const inputsOf = (d) => JSON.stringify([d.template, d.withSamples, d.replace, d.details.map(norm), d.teams.map(norm), d.rules.map(norm)]);
  // can-set-up leaves a short note under the project, the same kind of note the what-if leaves under a ticket.
  const checkId = (project) => `setup-${project.id}`;

  /**
   * Every check set-up-project makes, and the setup it would save, with nothing written. dry: no Jira field is made,
   * so a detail that is new to Jira keeps a stand-in id that never leaves this function's caller.
   */
  async function draftSetUp(payload, dry) {
    const project = await projectOf(payload);
    await mustAdminOf(project);
    const template = templateOf(payload.template);
    const withSamples = yesNo(payload.addSamples, 'addSamples');
    // Left out, a project that is set up already gets the Already set up card; no (or add) adds to it.
    const replace = replaceOf(payload.replace);
    if (withSamples && template === 'none') refuse('samplesNeedTemplate');
    // Sample tickets bring a template's details, which may not fit a real project. They go only in the demo project.
    if (withSamples && (await store?.getDemo())?.projectId !== project.id) refuse('samplesDemo', { project: project.key });
    const old = await changes.getConfig(project.id);
    const counts = { details: old.fields.length, teams: old.teams.length, rules: old.rules.length };
    const setUp = Boolean(counts.details || counts.teams || counts.rules);
    if (setUp && replace === null) refuse('alreadySetUp', {}, { status: 'alreadySetUp', rows: [['why', say('setup.error.alreadySetUp', { project: project.key, details: countOf('detail', counts.details), teams: countOf('team', counts.teams), rules: countOf('rule', counts.rules) })], ['next', say('next.addOrReplace')]] });
    const details = itemsOf(payload.details, { what: 'details' });
    const teams = itemsOf(payload.teams, { what: 'teams' });
    const rules = itemsOf(payload.rules, { commas: false, max: 20, what: 'rules' });
    // Adding may name only teams or rules: the details are there already. Adding nothing at all is refused below.
    const adds = setUp && replace === false;
    if (template === 'none' && !details.length && !adds) refuse('setUpNothing');

    // Replace starts again, but keeps the email words.
    let next = replace ? { ...old, fields: [], teams: [], rules: [] } : old;
    const notes = [];
    // 1. The template, with the same code as the project page. Its Jira fields are made or reused now, unless dry.
    if (template !== 'none') {
      const parts = await setup.templateParts(await jira.getProject(project.id), template, next, { dry });
      const { added } = parts;
      next = { ...next, fields: [...next.fields, ...added.fields], teams: [...next.teams, ...added.teams], rules: [...next.rules, ...added.rules] };
      notes.push(...parts.notes);
    }
    // 2. Details by name: a Jira field with that name, or a new one of ours, made only after every check below.
    const offered = model.fieldChoices(next, await jira.listFields(project.id));
    const toMake = [];
    for (const name of details.map((d) => d.slice(0, 100))) {
      if (next.fields.some((f) => norm(f.name) === norm(name))) continue;
      const exact = offered.filter((f) => norm(f.name) === norm(name));
      if (exact.length > 1) refuse('ambiguous', { what: say('setup.what.field'), name, project: project.key, choices: choices(exact.map((f) => `${f.name} (${f.id})`)) });
      const field = exact[0] ?? { id: `new-detail-${toMake.length + 1}`, name, source: 'ours' };
      if (!exact.length) toMake.push(field);
      next = model.addField(next, { id: field.id, name: field.name, source: field.source, icon: 'tag' });
    }
    // 3. Teams: "Catering:catering-group". A name the template has already gets the group.
    for (const item of teams) {
      const [rawName, rawGroup] = item.split(/\s*:\s*/, 2);
      const name = clean(rawName).slice(0, 100);
      if (!name) refuse('emptyName');
      const group = given(rawGroup) ? await groupOf(rawGroup) : null;
      const found = next.teams.find((t) => norm(t.name) === norm(name));
      if (group) checkGroupFree(next, group.groupId, found?.id);
      if (found) {
        if (group) next = model.setTeam(next, found.id, { groupId: group.groupId });
        continue;
      }
      const used = next.teams.map((t) => t.color);
      const color = COLORS.find((c) => !used.includes(c)) || COLORS[next.teams.length % COLORS.length];
      next = { ...next, teams: [...next.teams, { id: `team-${newId()}`, name, groupId: group?.groupId ?? null, icon: 'user', color }] };
    }
    // 4. Rules in add-rule's words. "Any other change" takes the place of the rule a new detail starts with.
    // A rule may have more conditions, each with its join: "Guests above 30 or Start time below 12 and Room is X".
    for (const line of rules) {
      const [when, who] = ruleWordsOf(line);
      const [first, ...rest] = splitWhen(next, when);
      if (rest.length > MAX_MORE) refuse('tooMany', { count: MAX_MORE });
      const c = conditionPart(next, first.text, project.key, { allowOther: !rest.length });
      const more = rest.map((part) => ({ ...conditionPart(next, part.text, project.key), join: part.join }));
      const needs = teamIds(next, who, project.key);
      const other = c.op === 'other' ? next.rules.findIndex((r) => r.field === c.field && r.op === 'other') : -1;
      const rule = { id: model.newRuleId(next.rules), ...c, ...(more.length ? { more } : {}), needs };
      next = other >= 0 ? model.setRule(next, other, { needs }) : { ...next, rules: [...next.rules, rule] };
    }
    // The checks the Rules page makes, now, so no new Jira field is made for a setup that would be refused.
    next.rules.forEach((r, i) => {
      const issue = ruleIssue(next.rules, i);
      const code = { duplicate: 'same', repeat: 'same', value: 'empty', number: 'number', noValue: 'no-value' }[issue?.code];
      if (issue?.level === 'error') throw saveRefusal({ code: code ?? 'invalid', params: { rule: r.id, field: next.fields.find((f) => f.id === (issue.field ?? r.field))?.name } }, project, next);
    });
    if (model.sameConfig(old, next)) refuse('nothing', { project: project.key });
    return { project, template, withSamples, replace: replace === true, adds, details, teams, rules, old, next, toMake, notes };
  }

  /** What set-up-project would do, read only. Leaves a short note, so set-up-project knows the person saw it. */
  async function canSetUp(payload, { accountId } = {}) {
    const d = await draftSetUp(payload, true);
    if (store && accountId) await store.noteWhatIf(accountId, checkId(d.project), { inputs: inputsOf(d), at: now() });
    const none = say('setup.read.none');
    const warnings = neverLines(d.next);
    return {
      outcome: 'ready',
      canSetUp: true,
      changed: false,
      project: d.project.key,
      warnings,
      summary: card('before', {}, [
        ['project', d.project.key],
        ['template', say(`setup.template.${d.template}`)],
        ['details', list(d.next.fields.map((f) => f.name)) || none],
        ['teams', list(d.next.teams.map((t) => t.name)) || none],
        ...listed(d.next.rules).map((r) => ruleRow(d.next, r)),
        ...warnings,
        ['samples', d.withSamples ? say('setup.check.samples') : ''],
        ['note', d.replace ? say('setup.check.replaces', { project: d.project.key }) : d.adds ? say('setup.check.adds', { project: d.project.key }) : ''],
        ['next', say(warnings.length ? 'next.setUpCheckNever' : 'next.setUpCheck')],
      ]),
    };
  }

  async function setUpProject(payload, { accountId } = {}) {
    // Every check first, with nothing written, so a setup that would be refused says why.
    const checked = await draftSetUp(payload, true);
    // Rovo's own confirm box shows only the inputs, so a setup with no fresh can-set-up card for this person,
    // project and inputs is refused, and the refusal tells the agent to run can-set-up.
    if (store) {
      const seen = accountId ? await store.getWhatIf(accountId, checkId(checked.project)) : null;
      const age = seen ? now() - seen.at : -1;
      if (!seen || seen.inputs !== inputsOf(checked) || age < 0 || age > CHECK_MINUTES * 60_000) refuse('checkFirst', { project: checked.project.key, minutes: CHECK_MINUTES });
    }
    // Now for real: the template's Jira fields are made or reused.
    const draft = await draftSetUp(payload, false);
    const { project, template, withSamples, old, toMake, notes } = draft;
    let { next } = draft;
    // 5. The new details, then one save through the Rules page checks.
    for (const f of toMake) {
      const made = await setup.addField(project.id, f.name);
      notes.push(...made.notes);
      next = swapField(next, f.id, made.field.id);
    }
    try {
      await setup.saveRules(project.id, { ...next, version: old.version });
    } catch (error) {
      if (error instanceof AppError) throw saveRefusal(error, project, next);
      throw error;
    }
    if (store && accountId) await store.clearWhatIf(accountId, checkId(project));
    const saved = await changes.getConfig(project.id);
    // 6. Sample tickets, with the same code as the project page. The setup is saved even if this fails.
    let samples = '';
    if (withSamples) {
      try {
        const added = await sample.addSamples(project.id, template);
        notes.push(...added.notes);
        samples = say('setup.made.samples', { count: added.added });
      } catch (error) {
        console.error(`Sample tickets for ${project.key} failed:`, error);
        samples = say(error instanceof AppError && error.code === 'already' ? 'setup.made.samplesThere' : 'setup.made.samplesFailed');
      }
    }
    const none = say('setup.read.none');
    const noGroup = saved.teams.filter((t) => !t.groupId).map((t) => t.name);
    return {
      outcome: 'saved',
      changed: true,
      project: project.key,
      summary: card('projectSetUp', { project: project.key }, [
        ['template', say(`setup.template.${template}`)],
        ['details', list(saved.fields.map((f) => f.name)) || none],
        ['teams', list(saved.teams.map((t) => t.name)) || none],
        ...listed(saved.rules).map((r) => ruleRow(saved, r)),
        ...neverLines(saved),
        ['samples', samples],
        ['note', noGroup.length ? say('setup.made.noGroup', { teams: list(noGroup) }) : ''],
        ...[...new Set(notes)].map((n) => ['note', say(`setup.note.${n}`)]),
        ['next', say('next.setUp', { project: project.key })],
      ]),
    };
  }

  return { getSetup, canSetUp, setUpProject, addRule, changeRule, addTeam, changeTeam, addDetail, changeDetail, removeItem, changeMessage };
}

export const SETUP_ACTIONS = ['getSetup', 'canSetUp', 'setUpProject', 'addRule', 'changeRule', 'addTeam', 'changeTeam', 'addDetail', 'changeDetail', 'removeItem', 'changeMessage'];

/** Runs one setup action for Rovo. Who is asking comes from the Forge context only, never from the chat. */
export async function answerSetup(actions, name, payload, context, failed = 'setup.error.failed') {
  if (!accountOf(context ?? {})) return { outcome: 'refused', code: 'noUser', changed: false, summary: card('stopped', {}, [['why', say('error.noUser')]]) };
  try {
    return await actions[name](payload ?? {}, { accountId: accountOf(context) });
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    // Forge shows its own "allow access" prompt for this one, but only when it is not caught.
    if (error?.name === 'NEEDS_AUTHENTICATION_ERR') throw error;
    console.error(`Rovo ${name} failed:`, error);
    return { outcome: 'error', code: 'failed', changed: false, summary: card('error', {}, [['why', say(failed)]]) };
  }
}
