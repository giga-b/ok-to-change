// Rules for a project: the three starting templates, our own fields, screens, and saving what the Rules screen sends.
import { ASKER, BLOCKERS, JOINS, MAX_MORE, MORE_OPS, OPS, joinsOf, ruleIssue } from '../engine/engine.js';
import { fail } from './jira.js';

// The same lists as src/ui/shared/icons.js. A test keeps them equal.
export const ICONS = 'food chair music test help horn shield truck cash user home bell clock cal server eye tag link plus pin people flag star mail phone doc case globe idea chart'.split(' ');
export const COLORS = 'blue teal green lime yellow orange red magenta purple gray'.split(' ');
const MAX = { fields: 30, teams: 30, rules: 100 };

/** The next time this month and day comes around, as Jira writes dates. */
export function nextDate(month, day, from) {
  const today = new Date(from).toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const inYear = (y) => new Date(Date.UTC(y, month - 1, day)).toISOString().slice(0, 10);
  return inYear(year) >= today ? inYear(year) : inYear(year + 1);
}

// kind: 'ours' = our protected field, 'text' = a normal Jira text field, 'duedate' and 'priority' = fields Jira already has.
// Words live in the locale file under server.template.<name>. A value written as @key is looked up there, [month, day] is a date.
export const TEMPLATES = {
  event: {
    fields: [{ key: 'guests', icon: 'user', kind: 'ours' }, { key: 'start', icon: 'clock', kind: 'ours' }, { key: 'room', icon: 'home', kind: 'text' }],
    teams: [{ id: 'catering', icon: 'food', color: 'orange' }, { id: 'room-setup', icon: 'chair', color: 'teal' }, { id: 'entertainment', icon: 'music', color: 'purple' }],
    rules: [
      { field: 'guests', op: 'above', value: '30', needs: ['catering', 'room-setup', BLOCKERS] },
      { field: 'start', op: 'changes', value: '', needs: ['catering', 'entertainment'] },
      { field: 'room', op: 'changes', value: '', needs: ['room-setup'] },
      { field: 'guests', op: 'other', value: '', needs: [ASKER] },
    ],
    outside: { field: 'room', value: '@terrace' },
    tickets: [
      {
        key: 'dinner', main: true, asker: 'dana', values: { guests: '25', start: '18:00', room: '@garden' },
        past: [
          { field: 'start', from: '17:30', to: '18:00', team: 'catering', yes: true, days: 3 },
          { field: 'room', from: '@garden', to: '@terrace', team: 'room-setup', yes: false, days: 4 },
        ],
      },
      { key: 'awards', asker: 'nora', values: { guests: '80', start: '19:00', room: '@hallA' }, pending: { field: 'room', to: '@hallB', hours: 48 } },
      { key: 'lunch', asker: 'ian', values: { guests: '14', start: '12:00', room: '@cafe' }, past: [{ field: 'guests', from: '12', to: '14', days: 1 }] },
    ],
  },
  release: {
    fields: [{ key: 'version', icon: 'tag', kind: 'ours' }, { key: 'day', icon: 'cal', kind: 'duedate' }, { key: 'server', icon: 'server', kind: 'ours' }],
    teams: [{ id: 'testing', icon: 'test', color: 'green' }, { id: 'support', icon: 'help', color: 'blue' }, { id: 'marketing', icon: 'horn', color: 'magenta' }],
    rules: [
      { field: 'version', op: 'changes', value: '', needs: ['testing', BLOCKERS] },
      { field: 'day', op: 'changes', value: '', needs: ['support', 'marketing'] },
    ],
    outside: { field: 'day', value: [1, 19] },
    tickets: [
      {
        key: 'mobile', main: true, asker: 'dana', values: { version: '2.4', day: [1, 12], server: 'staging-1' },
        past: [
          { field: 'day', from: [1, 5], to: [1, 12], team: 'testing', yes: true, days: 3 },
          { field: 'version', from: '2.4', to: '2.5', team: 'support', yes: false, days: 4 },
        ],
      },
      { key: 'web', asker: 'nora', values: { version: '5.1', day: [1, 20], server: 'staging-2' }, pending: { field: 'version', to: '5.2', hours: 5 }, blockerDone: true },
      { key: 'billing', asker: 'ian', values: { version: '3.0', day: [1, 9], server: 'staging-1' }, past: [{ field: 'server', from: 'staging-2', to: 'staging-1', days: 1 }] },
    ],
  },
  // For a Jira Service Management project. Priority and Due date are on its work items already; the names are Jira's defaults.
  itsm: {
    fields: [{ key: 'priority', icon: 'flag', kind: 'priority' }, { key: 'due', icon: 'cal', kind: 'duedate' }, { key: 'users', icon: 'people', kind: 'ours' }],
    teams: [{ id: 'service-desk', icon: 'help', color: 'blue' }, { id: 'network', icon: 'globe', color: 'teal' }, { id: 'change-board', icon: 'shield', color: 'purple' }],
    rules: [
      { field: 'priority', op: 'changes', value: '', needs: ['change-board'] },
      { field: 'users', op: 'above', value: '50', needs: ['network', 'change-board'] },
      { field: 'due', op: 'changes', value: '', needs: ['service-desk'] },
    ],
    outside: { field: 'due', value: [1, 22] },
    tickets: [
      {
        key: 'email', main: true, asker: 'dana', values: { priority: 'High', due: [1, 15], users: '40' },
        past: [
          { field: 'due', from: [1, 12], to: [1, 15], team: 'service-desk', yes: true, days: 3 },
          { field: 'priority', from: 'High', to: 'Highest', team: 'change-board', yes: false, days: 4 },
        ],
      },
      { key: 'vpn', asker: 'nora', values: { priority: 'Medium', due: [1, 20], users: '30' }, pending: { field: 'users', to: '120', hours: 6 } },
      { key: 'laptops', asker: 'ian', values: { priority: 'Low', due: [1, 9], users: '8' }, past: [{ field: 'users', from: '6', to: '8', days: 1 }] },
    ],
  },
};
const TYPE_OF = { ours: 'string', text: 'string', duedate: 'date', priority: 'priority' };

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const words = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Ids become object keys in the engine, so names that every object already has are refused too, and so are the two special ids. */
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9][\w-]{0,63}$/.test(v) && !(v in {}) && v !== BLOCKERS && v !== ASKER;

export function createSetup({ store, jira, text, changes, syncScreen, now = Date.now }) {
  async function mustAdmin(projectId) {
    if (!(await jira.isAdmin(projectId))) fail('not-admin');
  }

  /** A value from a template, as text. */
  function valueOf(template, value) {
    if (Array.isArray(value)) return nextDate(value[0], value[1], now());
    return value.startsWith('@') ? text(`server.template.${template}.value.${value.slice(1)}`) : value;
  }

  /**
   * Puts fields on the project's screens. Returns notes for what could not be done, because the app works without it.
   * A service project's request forms have their own field lists, which apps cannot change, so its customers are told nothing.
   */
  async function showFields(project, fieldIds) {
    const portal = project.type === 'service_desk' ? ['service-portal'] : [];
    return [...(await addToScreens(project, fieldIds)), ...portal];
  }
  async function addToScreens(project, fieldIds) {
    if (!fieldIds.length) return [];
    if (project.teamManaged) return ['team-managed-screens'];
    try {
      // Other projects can share these screens. Jira lets only its own admins change them, so the app does too.
      if (!(await jira.can('ADMINISTER', { projectId: project.id }))) return ['screens-failed'];
      await jira.addToScreens(project.id, fieldIds);
      return [];
    } catch (error) {
      console.error(`Adding fields to screens failed: ${error.message}`);
      return ['screens-failed'];
    }
  }

  /**
   * What a template adds to a config, without saving it: the Jira fields are made (or reused) and put on screens.
   * Keeps every rule and team that is there. Returns { fieldIds: { templateKey: fieldId }, notes, added: { fields, teams, rules } }.
   */
  /** dry: makes no Jira field and changes no screen, for a check that only shows what would happen. */
  async function templateParts(project, name, old, { dry = false } = {}) {
    const template = TEMPLATES[name];
    const word = (key) => text(`server.template.${name}.${key}`);
    const fields = [];
    for (const f of template.fields) {
      // A team-managed project cannot use a shared Jira text field, so ours takes its place there.
      const kind = f.kind === 'text' && project.teamManaged ? 'ours' : f.kind;
      const made = kind === 'ours' || kind === 'text';
      const label = word(`field.${f.key}`);
      const id = made ? (dry ? `dry-${f.key}` : await jira.ensureField(label, kind, text('server.fieldHelp'))) : kind;
      fields.push({ key: f.key, made, field: { id, name: label, icon: f.icon, source: kind === 'ours' ? 'ours' : 'jira', type: TYPE_OF[kind] } });
    }
    const fieldIds = Object.fromEntries(fields.map((f) => [f.key, f.field.id]));
    const notes = dry ? [] : await showFields(project, fields.filter((f) => f.made).map((f) => f.field.id));

    const added = fields.map((f) => f.field).filter((f) => !old.fields.some((o) => o.id === f.id));
    if (!added.length) return { fieldIds, notes, added: { fields: [], teams: [], rules: [] } };
    const teams = template.teams.filter((t) => !old.teams.some((o) => o.id === t.id))
      .map((t) => ({ ...t, name: word(`team.${t.id}`), groupId: null, sampleName: word(`person.${t.id}`) }));
    const rules = template.rules.map((r, i) => ({ ...r, id: `${name}-${i + 1}`, field: fieldIds[r.field] }))
      .filter((r) => added.some((f) => f.id === r.field) && !old.rules.some((o) => o.id === r.id));
    return { fieldIds, notes, added: { fields: added, teams, rules } };
  }

  /**
   * Makes sure the project can use a template, and saves what it adds.
   * Returns { config, fieldIds: { templateKey: fieldId }, notes }.
   */
  async function ensureTemplate(project, name) {
    const old = await changes.getConfig(project.id);
    const { fieldIds, notes, added } = await templateParts(project, name, old);
    if (!added.fields.length) return { config: old, fieldIds, notes };
    const config = await store.saveConfig(project.id, { ...old, fields: [...old.fields, ...added.fields], teams: [...old.teams, ...added.teams], rules: [...old.rules, ...added.rules] });
    if (!config) fail('conflict');
    return { config, fieldIds, notes };
  }

  /** One of our own fields for the Rules screen: made or reused, and shown on the ticket. Does not touch the rules. */
  async function addField(projectId, name) {
    await mustAdmin(projectId);
    const label = words(name, 100);
    if (!label) fail('empty');
    const project = await jira.getProject(projectId);
    const id = await jira.ensureField(label, 'ours', text('server.fieldHelp'));
    const notes = await showFields(project, [id]);
    return { field: { id, name: label, icon: 'tag', source: 'ours', type: 'string' }, notes };
  }

  /** Rebuilds the config from what the screen sent. What the screen may not decide comes from Jira or the old config. */
  async function cleanConfig(projectId, input, old) {
    for (const k of Object.keys(MAX)) {
      const list = input[k];
      if (!Array.isArray(list) || list.length > MAX[k] || !list.every((x) => isObject(x) && isId(x.id))) fail('not-found', { what: k });
      if (new Set(list.map((x) => x.id)).size !== list.length) fail('not-found', { what: k });
    }

    const live = await jira.listFields(projectId);
    const offered = [...live, ...(await jira.findOurs(input.fields.map((f) => f.id).filter((id) => !live.some((l) => l.id === id))))];
    const fields = input.fields.map((f) => {
      const known = old.fields.find((o) => o.id === f.id);
      const field = offered.find((l) => l.id === f.id) ?? known;
      if (!field) fail('not-found', { field: f.id });
      // A color is optional. None keeps the plain look; anything not on the list is refused.
      const hasColor = f.color !== undefined && f.color !== null && f.color !== '';
      if (hasColor && !COLORS.includes(f.color)) fail('not-found', { field: f.id });
      return {
        id: field.id, name: known?.name ?? field.name, icon: ICONS.includes(f.icon) ? f.icon : 'tag', ...(hasColor ? { color: f.color } : {}), source: field.source, type: field.type,
      };
    });
    const teams = input.teams.map((t) => {
      // The name a sample answer shows. Never from the screen: from the old config, or from a template's own words.
      const sampleName = old.teams.find((o) => o.id === t.id)?.sampleName ?? templateSampleName(t.id);
      const name = words(t.name, 100);
      if (!name) fail('empty', { field: t.id });
      return {
        id: t.id, name, groupId: words(t.groupId, 200) || null,
        icon: ICONS.includes(t.icon) ? t.icon : 'user', color: COLORS.includes(t.color) ? t.color : 'blue', ...(sampleName ? { sampleName } : {}),
      };
    });
    const ruleValue = (op, value) => (op === 'changes' || op === 'other' ? '' : words(String(value ?? ''), 255));
    const known = (id) => fields.some((f) => f.id === id);
    const rules = input.rules.map((r) => {
      const ok = known(r.field) && OPS.includes(r.op) && Array.isArray(r.needs);
      if (!ok || !r.needs.every((n) => n === BLOCKERS || n === ASKER || teams.some((t) => t.id === n))) fail('not-found', { rule: r.id });
      const rule = { id: r.id, field: r.field, op: r.op, value: ruleValue(r.op, r.value), needs: [...new Set(r.needs)] };
      // Extra conditions: each on a watched detail with an op other than 'other', at most MAX_MORE. Each is saved
      // with its own join, and the rule keeps none. One with no join takes the rule's, as rules saved before did.
      if (r.more === undefined || (Array.isArray(r.more) && !r.more.length)) return rule;
      const okJoin = (j) => j === undefined || JOINS.includes(j);
      const fine = Array.isArray(r.more) && r.more.length <= MAX_MORE && r.op !== 'other' && okJoin(r.join)
        && r.more.every((c) => isObject(c) && known(c.field) && MORE_OPS.includes(c.op) && okJoin(c.join));
      if (!fine) fail('not-found', { rule: r.id });
      const joins = joinsOf(r);
      return { ...rule, more: r.more.map((c, j) => ({ field: c.field, op: c.op, value: ruleValue(c.op, c.value), join: joins[j] })) };
    });
    rules.forEach((r, i) => {
      const issue = ruleIssue(rules, i);
      const field = fields.find((f) => f.id === (issue?.field ?? r.field)).name;
      if (issue?.level === 'error') fail({ duplicate: 'same', repeat: 'same', value: 'empty', number: 'number', noValue: 'no-value' }[issue.code] ?? 'not-found', { rule: r.id, field });
    });
    return {
      version: old.version, fields, teams, rules,
      message: words(input.message, 1000) || text('server.message'),
      buttons: { yes: words(input.buttons?.yes, 40) || text('server.yes'), no: words(input.buttons?.no, 40) || text('server.no') },
    };
  }

  async function saveRules(projectId, input) {
    await mustAdmin(projectId);
    if (!isObject(input)) fail('not-found');
    const old = await changes.getConfig(projectId);
    if (input.version !== old.version) fail('conflict');
    const next = await cleanConfig(projectId, input, old);

    // A waiting change still needs its teams and fields.
    const used = await changes.inUse(projectId);
    const team = Object.keys(used.teams).find((id) => !next.teams.some((t) => t.id === id));
    const field = Object.keys(used.fields).find((id) => !next.fields.some((f) => f.id === id));
    if (team || field) {
      const issueId = team ? used.teams[team] : used.fields[field];
      const issue = (await jira.getIssues('user', [issueId])).get(issueId);
      fail('busy', { name: (team ? old.teams.find((t) => t.id === team) : old.fields.find((f) => f.id === field))?.name ?? '', ticket: issue?.key ?? '' });
    }

    const config = await store.saveConfig(projectId, next);
    if (!config) fail('conflict');
    await syncScreen(projectId, config.fields);
    return { config };
  }

  async function getRules(projectId) {
    const [config, canEdit, used] = await Promise.all([changes.getConfig(projectId), jira.isAdmin(projectId), changes.inUse(projectId)]);
    const seen = await jira.getIssues('user', Object.values(used.teams));
    // A team stays marked as busy even when the ticket is hidden from this person. The key is then empty.
    return { config, canEdit, busyTeams: Object.fromEntries(Object.entries(used.teams).map(([id, issue]) => [id, seen.get(issue)?.key ?? ''])) };
  }

  /** A template team's sample person, such as the Catering lead, by the team's fixed id. */
  function templateSampleName(teamId) {
    const name = Object.keys(TEMPLATES).find((n) => TEMPLATES[n].teams.some((t) => t.id === teamId));
    return name ? text(`server.template.${name}.person.${teamId}`) : undefined;
  }

  return { ensureTemplate, templateParts, addField, saveRules, getRules, mustAdmin, valueOf };
}
