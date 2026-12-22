// What the Get started page shows, worked out from what is saved. No React here, so it is easy to test.
import { addField, newRuleId, removeField } from '../page/model.js';

export const PAGE_MODULE = 'okay-page'; // the project page, as in the manifest
export const AGENT = { type: 'forge', agentKey: 'okay-agent', agentName: 'Ok to Change' }; // the Rovo agent, as in the manifest

/** The five steps, in order. Their names match the server's walk progress. */
export const WALK = ['project', 'details', 'teams', 'rules', 'try'];
export const TEMPLATES = ['event', 'release', 'itsm'];
/** What Rovo needs for a setup, with how much each one is needed. */
export const NEEDS = [['project', 'required'], ['template', 'optional'], ['details', 'ifNoTemplate'], ['teams', 'optional'], ['rules', 'optional']];
/** The prompts on the All done view: [key, lozenge or null]. */
export const DONE_PROMPTS = [['whatIf', null], ['waiting', null], ['rule', 'makesRule'], ['team', 'makesTeam'], ['rules', null]];
/** The conditions the Rules step offers, the plain ones first. */
export const OPS = ['above', 'below', 'changes', 'is', 'isnot', 'empty'];
export const takesValue = (op) => !['changes', 'empty', 'other'].includes(op);

const hasSetup = (c) => Boolean(c && (c.fields.length || c.teams.length || c.rules.length));
/** A rule someone wrote: not the "any other change" one each detail starts with. */
export const ownRules = (config) => (config?.rules ?? []).filter((r) => r.op !== 'other' && r.needs.length > 0);

/**
 * Which steps are done: { project, details, teams, rules, try }. config: the setup just read or saved here, so a save
 * ticks its step at once; server: the walk progress from getProgress, which alone knows about a try.
 */
export function stepsDone(config, server) {
  if (!config) return { ...Object.fromEntries(WALK.map((k) => [k, false])), ...(server ?? {}) };
  return {
    project: hasSetup(config),
    details: config.fields.length > 0,
    teams: config.teams.length > 0 && config.teams.every((t) => t.groupId),
    rules: ownRules(config).length > 0,
    try: Boolean(server?.try),
  };
}
export const doneCount = (done = {}) => WALK.filter((k) => done[k]).length;

/** The step to open first: the first one not done, or the last. A picked project counts as step 1 done. */
export function firstOpen(done = {}, picked = false) {
  const i = WALK.findIndex((k) => !(done[k] || (k === 'project' && picked)));
  return i < 0 ? WALK.length - 1 : i;
}

/** How each step row looks in the walk: done (one line with a check), open, or todo. */
export function walkRows(done, open, picked) {
  return WALK.map((key, i) => ({ key, i, state: i === open ? 'open' : done[key] || (key === 'project' && picked && open > 0) ? 'done' : 'todo' }));
}

/** How each row of the AI checklist looks: done, working (Rovo is on it) or todo. */
export function checklistRows(done, working) {
  const next = WALK.find((k) => !done[k]);
  return WALK.map((key) => ({ key, state: done[key] ? 'done' : working && key === next ? 'working' : 'todo' }));
}

/** The short line after a done step, such as "Guests, Due date". counts(n, kind) gives "2 rules". */
export function doneLine(key, config, project, counts) {
  if (key === 'project') return project?.label ?? '';
  if (!config) return '';
  if (key === 'details') return config.fields.map((f) => f.name).join(', ');
  if (key === 'teams') return config.teams.map((t) => t.name).join(', ');
  if (key === 'rules') return counts(ownRules(config).length, 'rule');
  return '';
}

/** The setup with exactly these details watched. A new one gets its "any other change" rule, as on the Rules page. */
export function withDetails(config, fields) {
  const ids = fields.map((f) => f.id);
  let next = config.fields.filter((f) => !ids.includes(f.id)).reduce((c, f) => removeField(c, f.id), config);
  for (const f of fields) next = addField(next, f);
  return next;
}

/** The setup with one more team, or null when that name or group is taken or a part is missing. */
export function withTeam(config, { name, groupId }, id) {
  const clean = String(name ?? '').trim();
  if (!clean || !groupId) return null;
  if (config.teams.some((t) => t.name.toLowerCase() === clean.toLowerCase() || t.groupId === groupId)) return null;
  return { ...config, teams: [...config.teams, { id, name: clean, groupId, icon: 'user', color: 'blue' }] };
}

/** The setup with one more rule, "when field op value, ask team". The server checks the value, as for the Rules page. */
export function withRule(config, { field, op, value, team }) {
  if (!field || !op || !team) return null;
  const rule = { id: newRuleId(config.rules), field, op, value: takesValue(op) ? String(value ?? '').trim() : '', needs: [team] };
  return { ...config, rules: [...config.rules, rule] };
}
