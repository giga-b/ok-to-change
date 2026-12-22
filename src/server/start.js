// The Get started page: which projects already use Ok to Change, and which the person could set up next.
// It has no project on screen, so everything is read as the person, and a project they cannot see is left out.
import { PROJECT_PAGE, fail } from './jira.js';
import { TEMPLATES } from './setup.js';

const MAX_SET_UP = 20;
const HISTORY_LOOK = 50;
// The ids a template gives its rules, such as event-1. Only a template makes them, so one in a config means a template was used.
const TEMPLATE_RULE = new RegExp(`^(${Object.keys(TEMPLATES).join('|')})-\\d+$`);
export const PROGRESS = ['open', 'template', 'groups', 'try', 'rovo'];

export function createStart({ store, jira }) {
  /**
   * A project as this person sees it, or null when they cannot see it or it is gone, such as one in the trash.
   * complete: the list had every project they can see, so one not in it is not asked for again.
   */
  async function visible(projectId, known, complete) {
    if (known.has(projectId)) return known.get(projectId);
    return complete ? null : jira.findProject(projectId);
  }

  /**
   * { setUp: [{ id, key, name, details, rules, teams, noGroup }], others: [{ id, key, name }] }.
   * setUp: projects with saved rules, by name. noGroup: teams with no Jira group, so nobody gets their email.
   * others: the projects this person can see that are not set up yet, to pick one to start with.
   * from: the key of the project page they came from by Open Get started, when they can still see it, or null.
   */
  async function getStarted(accountId) {
    if (!accountId) fail('no-permission');
    const [projects, configs, cameFrom] = await Promise.all([jira.listProjects(), store.listConfigs(), store.getCameFrom(accountId)]);
    const known = new Map(projects.map((p) => [p.id, p]));
    const setUp = [];
    for (const { projectId, config } of configs.slice(0, MAX_SET_UP)) {
      const p = await visible(projectId, known, projects.length < PROJECT_PAGE);
      if (!p) continue;
      const teams = config?.teams ?? [];
      setUp.push({
        id: p.id, key: p.key, name: p.name,
        details: config?.fields?.length ?? 0, rules: config?.rules?.length ?? 0, teams: teams.length, noGroup: teams.filter((t) => !t.groupId).length,
      });
    }
    setUp.sort((a, b) => a.name.localeCompare(b.name));
    const used = new Set(configs.map((c) => c.projectId));
    return { setUp, others: projects.filter((p) => !used.has(p.id)), from: known.get(cameFrom)?.key ?? null };
  }

  /**
   * How far a project is, from what is really saved, for "3 of 5 done". The project id was read as the person already.
   * open: it has a setup. template: sample tickets or a template's rules. groups: every team has a Jira group.
   * try: History has a change that was saved or confirmed (not one made up with the samples). rovo: this person has used
   * Ok to Change in Rovo; optional, so it is counted but never the step to do next.
   */
  async function progress(projectId, accountId) {
    if (!accountId) fail('no-permission');
    const [config, samples, history, rovo] = await Promise.all([
      store.getConfig(projectId), store.listSamples(projectId), store.listHistory(projectId, HISTORY_LOOK), store.hasUsedRovo(accountId),
    ]);
    const teams = config?.teams ?? [];
    const steps = {
      open: Boolean(config && (config.fields.length || teams.length || config.rules.length)),
      template: samples.length > 0 || (config?.rules ?? []).some((r) => TEMPLATE_RULE.test(r.id)),
      groups: teams.length > 0 && teams.every((t) => t.groupId),
      try: history.some((h) => !h.seeded && ['saved', 'changed'].includes(h.status)),
      rovo,
    };
    return { steps, done: PROGRESS.filter((k) => steps[k]).length, total: PROGRESS.length };
  }

  return { getStarted, progress };
}
