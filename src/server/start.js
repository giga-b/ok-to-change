// The Get started page: which projects already use Ok to Change, and which the person could set up next.
// It has no project on screen, so everything is read as the person, and a project they cannot see is left out.
// It can also make one demo project, with a template and sample tickets, so nobody has to try it on real work.
import { AppError, PROJECT_PAGE, fail } from './jira.js';
import { TEMPLATES } from './setup.js';

const MAX_SET_UP = 20;
const HISTORY_LOOK = 50;
// The ids a template gives its rules, such as event-1. Only a template makes them, so one in a config means a template was used.
const TEMPLATE_RULE = new RegExp(`^(${Object.keys(TEMPLATES).join('|')})-\\d+$`);
export const PROGRESS = ['open', 'template', 'groups', 'try', 'rovo'];
/** The five steps of Get started, in order. The project page's first view keeps PROGRESS. */
export const WALK = ['project', 'details', 'teams', 'rules', 'try'];
// The demo project's keys, tried in order until one is free.
export const DEMO_KEYS = ['OKDEMO', ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `OKDEMO${n}`)];

const hasSetup = (config) => Boolean(config && (config.fields?.length || config.teams?.length || config.rules?.length));

export function createStart({ store, jira, sample = null, text = (k) => k }) {
  /**
   * A project as this person sees it, or null when they cannot see it or it is gone, such as one in the trash.
   * complete: the list had every project they can see, so one not in it is not asked for again.
   */
  async function visible(projectId, known, complete) {
    if (known.has(projectId)) return known.get(projectId);
    return complete ? null : jira.findProject(projectId);
  }

  /**
   * { setUp: [{ id, key, name, details, rules, teams, noGroup }], others: [{ id, key, name }], from, demo }.
   * setUp: projects with saved rules, by name. noGroup: teams with no Jira group, so nobody gets their email.
   * others: the projects this person can see that are not set up yet, to pick one to start with.
   * from: the key of the project page they came from by Open Get started, when they can still see it, or null.
   * demo: the demo project, { key, name, ready } with ready when it has its setup, or null. It is in neither list.
   */
  async function getStarted(accountId) {
    if (!accountId) fail('no-permission');
    const [projects, configs, cameFrom, demo] = await Promise.all([jira.listProjects(), store.listConfigs(), store.getCameFrom(accountId), store.getDemo()]);
    const known = new Map(projects.map((p) => [p.id, p]));
    const complete = projects.length < PROJECT_PAGE;
    const setUp = [];
    for (const { projectId, config } of configs.filter((c) => hasSetup(c.config) && c.projectId !== demo?.projectId).slice(0, MAX_SET_UP)) {
      const p = await visible(projectId, known, complete);
      if (!p) continue;
      const teams = config?.teams ?? [];
      setUp.push({
        id: p.id, key: p.key, name: p.name,
        details: config?.fields?.length ?? 0, rules: config?.rules?.length ?? 0, teams: teams.length, noGroup: teams.filter((t) => !t.groupId).length,
      });
    }
    setUp.sort((a, b) => a.name.localeCompare(b.name));
    const used = new Set(configs.filter((c) => hasSetup(c.config)).map((c) => c.projectId));
    const shown = demo && (await visible(demo.projectId, known, complete));
    return {
      setUp,
      others: projects.filter((p) => !used.has(p.id) && p.id !== demo?.projectId),
      from: known.get(cameFrom)?.key ?? null,
      demo: shown ? { key: shown.key, name: shown.name, ready: hasSetup(configs.find((c) => c.projectId === shown.id)?.config) } : null,
    };
  }

  /**
   * How far a project is, from what is really saved, for "3 of 5 done". The project id was read as the person already.
   * steps, for the project page: open: it has a setup. template: sample tickets or a template's rules. groups: every
   * team has a Jira group. try: History has a change that was saved or confirmed (not one made up with the samples).
   * rovo: this person has used Ok to Change in Rovo. walk, for Get started: project (it has a setup), details, teams
   * (each with a Jira group), rules (one that names somebody) and try.
   */
  async function progress(projectId, accountId) {
    if (!accountId) fail('no-permission');
    const [config, samples, history, rovo] = await Promise.all([
      store.getConfig(projectId), store.listSamples(projectId), store.listHistory(projectId, HISTORY_LOOK), store.hasUsedRovo(accountId),
    ]);
    const teams = config?.teams ?? [];
    const steps = {
      open: hasSetup(config),
      template: samples.length > 0 || (config?.rules ?? []).some((r) => TEMPLATE_RULE.test(r.id)),
      groups: teams.length > 0 && teams.every((t) => t.groupId),
      try: history.some((h) => !h.seeded && ['saved', 'changed'].includes(h.status)),
      rovo,
    };
    const walk = {
      project: steps.open,
      details: (config?.fields ?? []).length > 0,
      teams: steps.groups,
      rules: (config?.rules ?? []).some((r) => r.op !== 'other' && r.needs.length > 0),
      try: steps.try,
    };
    return { steps, done: PROGRESS.filter((k) => steps[k]).length, total: PROGRESS.length, walk };
  }

  /** Only a Jira admin may make or clear the demo, as only they may make a project. */
  async function mustJiraAdmin(accountId) {
    if (!accountId || !(await jira.isJiraAdmin())) fail('no-permission');
  }

  /** A new demo project, as the person, with the first free key. A key or name Jira turns down means: try the next one. */
  async function newDemo(accountId) {
    for (const [i, key] of DEMO_KEYS.entries()) {
      if (await jira.findProject(key)) continue;
      const name = i ? `${text('server.demo.name')} ${i + 1}` : text('server.demo.name');
      try {
        return await jira.createProject({ key, name, lead: accountId, description: text('server.demo.description') });
      } catch (error) {
        if (!(error instanceof AppError && error.params?.status === 400)) throw error;
      }
    }
    return fail('jira-failed');
  }

  /**
   * Sets up the demo project with a template and its sample tickets. It makes the Jira project the first time, and
   * uses it again after "Remove demo". Never touches any other project. { demo: { key, name, ready } }.
   */
  async function makeDemo(accountId, template) {
    await mustJiraAdmin(accountId);
    if (typeof template !== 'string' || !Object.hasOwn(TEMPLATES, template)) fail('not-found');
    const saved = await store.getDemo();
    let project = saved && (await jira.findProject(saved.projectId));
    if (!project) {
      const made = await newDemo(accountId);
      await store.setDemo({ projectId: made.id, key: made.key });
      project = await jira.getProject(made.id);
    }
    if (hasSetup(await store.getConfig(project.id))) fail('demo-ready');
    await sample.addSamples(project.id, template);
    return { demo: { key: project.key, name: project.name, ready: true } };
  }

  /** Takes the demo's sample tickets and setup away. The empty Jira project stays, to use again; Jira's own page can delete it. */
  async function removeDemo(accountId) {
    await mustJiraAdmin(accountId);
    const saved = await store.getDemo();
    const project = saved && (await jira.findProject(saved.projectId));
    if (!project) fail('not-found');
    await sample.removeSamples(project.id);
    const config = await store.getConfig(project.id);
    if (hasSetup(config) && !(await store.saveConfig(project.id, { ...config, fields: [], teams: [], rules: [] }))) fail('conflict');
    return { demo: { key: project.key, name: project.name, ready: false } };
  }

  return { getStarted, progress, makeDemo, removeDemo };
}
