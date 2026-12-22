// Rovo actions that read and change one project's setup: details, teams, rules and the email words.
// Every change is saved with setup.saveRules, the same path as the Rules page, so the same checks and the same
// admin rule apply. Names from the chat are matched to real ids here. Unknown or unclear names are refused with
// the valid choices, so no id is ever made up. Each answer is read back from the saved config.
import { ASKER, BLOCKERS, OPS, ruleIssue } from '../engine/engine.js';
import * as model from '../ui/page/model.js';
import { AppError } from './jira.js';
import { accountOf, list, say } from './rovo.js';
import { COLORS, ICONS } from './setup.js';

const PROJECT = /^[A-Z][A-Z0-9_]*$/;
const ISSUE = /^([A-Z][A-Z0-9_]*)-\d+$/;
const MAX_CHOICES = 20;

export const clean = (v) => (v === null || v === undefined ? '' : String(v)).trim();
export const norm = (v) => clean(v).toLowerCase().replace(/\s+/g, ' ');
export const given = (v) => clean(v) !== '';

// Plain words a person may use for each condition. Anything else is refused.
const CONDITIONS = {
  above: ['above', 'over', 'goes over', 'goes above', 'is above', 'is over', 'more than', 'greater than', 'higher than', 'bigger than', 'exceeds', '>'],
  below: ['below', 'under', 'goes under', 'goes below', 'is below', 'is under', 'less than', 'fewer than', 'lower than', 'smaller than', '<'],
  is: ['is', 'equals', 'is equal to', 'becomes', 'set to', '='],
  changes: ['changes', 'change', 'any change', 'changed', 'is changed', 'edited'],
  other: ['other', 'any other change', 'anything else', 'not covered', 'everything else'],
};
const BLOCKER_WORDS = ['blockers', 'blocker', 'blocking tickets', 'blocking ticket', 'every blocking ticket', 'blocked'];
const ASKER_WORDS = ['asker', 'the person asking', 'person asking', 'the asker', 'requester'];
const NOBODY_WORDS = ['nobody', 'no one', 'none', 'noone'];

/** A refusal with plain words. Nothing has been saved when one is thrown. A key with a dot is a full path, such as ticket.error.busy. */
export class Refusal extends Error {
  constructor(key, params = {}) {
    super(key);
    const path = key.includes('.') ? key : `setup.error.${key}`;
    this.result = { outcome: 'refused', code: path.split('.').at(-1), changed: false, summary: say(path, params) };
  }
}
export const refuse = (key, params) => { throw new Refusal(key, params); };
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
  const when = say(`reason.${rule.op}`, { field, value: rule.value });
  return rule.needs.length ? say('setup.rule.waits', { when, who }) : say('setup.rule.nobody', { when });
}
const ruleLine = (config, rule) => say('setup.rule.line', { number: config.rules.indexOf(rule) + 1, text: ruleText(config, rule) });

/** " It was taken out of 2 rules." and the like. Empty for none. */
const counted = (count, key) => (count ? ` ${say(`setup.saved.${key}${count === 1 ? 'One' : 'Many'}`, { count })}` : '');
const colorText = (color) => (color ? say('setup.color', { color }) : say('setup.noColor'));
const groupText = (team) => (team.groupId ? say('setup.team.hasGroup') : say('setup.team.noGroup', { name: team.name }));

/** A note when a saved rule is covered by another one. Errors never reach here: saveRules refuses them. */
function ruleNote(config, rule) {
  const issue = ruleIssue(config.rules, config.rules.indexOf(rule));
  return issue?.code === 'covered' ? ` ${say('setup.warn.covered', { number: issue.other + 1 })}` : '';
}

/** A rule by its id, or by its number as listed ("2", "rule 2", "#2"). */
function ruleOf(config, wanted, project) {
  const w = norm(wanted);
  if (!w) refuse('missing', { what: say('setup.what.rule') });
  const byId = config.rules.find((r) => norm(r.id) === w);
  if (byId) return byId;
  const n = /^(?:rule\s*)?#?\s*(\d{1,3})$/.exec(w);
  if (n && config.rules[Number(n[1]) - 1]) return config.rules[Number(n[1]) - 1];
  if (!config.rules.length) refuse('noChoices', { what: say('setup.what.rule'), project });
  return refuse('unknown', { what: say('setup.what.rule'), name: clean(wanted), project, choices: choices(config.rules.map((r) => ruleLine(config, r))) });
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
export function createRovoSetup({ setup, jira, changes, newId }) {
  const projectOf = (payload) => projectFrom(jira, payload);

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
    try {
      await setup.mustAdmin(project.id);
    } catch (error) {
      if (error instanceof AppError && error.code === 'not-admin') refuse('notAdmin', { project: project.key });
      throw error;
    }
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
      rules: config.rules.map((r, i) => ({ number: i + 1, id: r.id, text: ruleText(config, r) })),
      message: config.message,
      buttons: config.buttons,
      choices: { conditions: OPS.map((o) => say(`setup.op.${o}`)), icons: ICONS, colors: COLORS, emailWords: model.MESSAGE_WORDS.map((w) => `{${w}}`) },
      summary: [
        say('setup.read.summary', {
          project: project.key,
          details: list(config.fields.map((f) => f.name)) || none,
          teams: list(config.teams.map((t) => t.name)) || none,
          count: config.rules.length,
        }),
        ...config.rules.map((r) => ruleLine(config, r)),
        say(canEdit ? 'setup.read.canEdit' : 'setup.read.readOnly'),
      ].join('\n'),
    };
  }

  /** The value a rule keeps: none for "changes" and "any other change". */
  const ruleValue = (op, value) => (op === 'changes' || op === 'other' ? '' : clean(value));

  async function addRule(payload) {
    return write(payload, (config, project) => {
      const field = pick(config.fields, payload.detail, 'detail', project.key);
      const op = conditionOf(payload.condition);
      const rule = { id: model.newRuleId(config.rules), field: field.id, op, value: ruleValue(op, payload.value), needs: teamIds(config, payload.teams, project.key) };
      return {
        config: { ...config, rules: [...config.rules, rule] },
        after: (saved, p) => {
          const got = saved.rules.find((r) => r.id === rule.id);
          return got ? say('setup.saved.ruleAdded', { project: p.key, rule: ruleLine(saved, got) }) + ruleNote(saved, got) : say('setup.saved.lost', { project: p.key });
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
      const next = model.setRule(config, config.rules.indexOf(rule), patch);
      return {
        config: next,
        after: (saved, p) => {
          const got = saved.rules.find((r) => r.id === rule.id);
          return got ? say('setup.saved.ruleChanged', { project: p.key, rule: ruleLine(saved, got) }) + ruleNote(saved, got) : say('setup.saved.lost', { project: p.key });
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
          return got ? say('setup.saved.teamAdded', { project: p.key, name: got.name, icon: got.icon, color: got.color, group: groupText(got) }) : say('setup.saved.lost', { project: p.key });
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
          return got ? say('setup.saved.teamChanged', { project: p.key, name: got.name, icon: got.icon, color: got.color, group: groupText(got) }) : say('setup.saved.lost', { project: p.key });
        },
      };
    });
  }

  async function addDetail(payload) {
    return write(payload, async (config, project) => {
      const name = clean(payload.name).slice(0, 100);
      if (!name) refuse('missing', { what: say('setup.what.detailName') });
      const icon = iconOf(payload.icon);
      const color = colorOf(payload.color);
      const watched = config.fields.find((f) => norm(f.name) === norm(name));
      if (watched) refuse('detailExists', { project: project.key, name: watched.name });
      const offered = model.fieldChoices(config, await jira.listFields(project.id));
      let field;
      const exact = offered.filter((f) => norm(f.name) === norm(name));
      if (exact.length === 1) field = exact[0];
      else if (exact.length > 1) refuse('ambiguous', { what: say('setup.what.field'), name, project: project.key, choices: choices(exact.map((f) => `${f.name} (${f.id})`)) });
      else if (payload.makeNew === true || norm(payload.makeNew) === 'true') field = (await setup.addField(project.id, name)).field;
      else refuse('noField', { name, choices: choices(offered.map((f) => f.name)) || say('setup.read.none') });
      let next = model.addField(config, { id: field.id, name: field.name, source: field.source, icon: icon ?? 'tag' });
      if (color) next = model.setField(next, field.id, { color });
      return {
        config: next,
        after: (saved, p) => {
          const got = saved.fields.find((f) => f.id === field.id);
          if (!got) return say('setup.saved.lost', { project: p.key });
          const rules = saved.rules.filter((r) => r.field === got.id).map((r) => ruleLine(saved, r));
          return say('setup.saved.detailAdded', { project: p.key, name: got.name, icon: got.icon, color: colorText(got.color), rules: rules.join(' ') });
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
          return got ? say('setup.saved.detailChanged', { project: p.key, name: got.name, icon: got.icon, color: colorText(got.color) }) : say('setup.saved.lost', { project: p.key });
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
          after: (saved, p) => (saved.rules.some((r) => r.id === rule.id) ? say('setup.saved.lost', { project: p.key }) : say('setup.saved.ruleRemoved', { project: p.key, rule: text, count: saved.rules.length })),
        };
      }
      if (kind === 'team') {
        const team = pick(config.teams, payload.which, 'team', project.key);
        const uses = model.teamUse(config, team.id);
        return {
          config: model.removeTeam(config, {}, team.id),
          after: (saved, p) => (saved.teams.some((t) => t.id === team.id) ? say('setup.saved.lost', { project: p.key }) : say('setup.saved.teamRemoved', { project: p.key, name: team.name }) + counted(uses, 'outOf')),
        };
      }
      const field = pick(config.fields, payload.which, 'detail', project.key);
      const uses = model.fieldUse(config, field.id);
      return {
        config: model.removeField(config, field.id),
        after: (saved, p) => (saved.fields.some((f) => f.id === field.id) ? say('setup.saved.lost', { project: p.key }) : say('setup.saved.detailRemoved', { project: p.key, name: field.name }) + counted(uses, 'rulesGone')),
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
        after: (saved, p) => say('setup.saved.message', { project: p.key, message: saved.message, yes: saved.buttons.yes, no: saved.buttons.no }),
      };
    });
  }

  return { getSetup, addRule, changeRule, addTeam, changeTeam, addDetail, changeDetail, removeItem, changeMessage };
}

export const SETUP_ACTIONS = ['getSetup', 'addRule', 'changeRule', 'addTeam', 'changeTeam', 'addDetail', 'changeDetail', 'removeItem', 'changeMessage'];

/** Runs one setup action for Rovo. Who is asking comes from the Forge context only, never from the chat. */
export async function answerSetup(actions, name, payload, context, failed = 'setup.error.failed') {
  if (!accountOf(context ?? {})) return { outcome: 'refused', code: 'noUser', changed: false, summary: say('error.noUser') };
  try {
    return await actions[name](payload ?? {}, { accountId: accountOf(context) });
  } catch (error) {
    if (error instanceof Refusal) return error.result;
    // Forge shows its own "allow access" prompt for this one, but only when it is not caught.
    if (error?.name === 'NEEDS_AUTHENTICATION_ERR') throw error;
    console.error(`Rovo ${name} failed:`, error);
    return { outcome: 'error', code: 'failed', changed: false, summary: say(failed) };
  }
}
