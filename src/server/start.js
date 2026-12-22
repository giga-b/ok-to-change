// The Get started page: which projects already use Ok to Change, and which the person could set up next.
// It has no project on screen, so everything is read as the person, and a project they cannot see is left out.
import { AppError, fail } from './jira.js';

const MAX_SET_UP = 20;

export function createStart({ store, jira }) {
  /** A project as this person sees it, or null when they cannot see it. */
  async function visible(projectId, known) {
    if (known.has(projectId)) return known.get(projectId);
    try {
      const p = await jira.getProject(projectId);
      return { id: p.id, key: p.key, name: p.name };
    } catch (error) {
      if (error instanceof AppError && ['not-found', 'no-permission'].includes(error.code)) return null;
      throw error;
    }
  }

  /**
   * { setUp: [{ id, key, name, details, rules, teams, noGroup }], others: [{ id, key, name }] }.
   * setUp: projects with saved rules, by name. noGroup: teams with no Jira group, so nobody gets their email.
   * others: the projects this person can see that are not set up yet, to pick one to start with.
   */
  async function getStarted(accountId) {
    if (!accountId) fail('no-permission');
    const [projects, configs] = await Promise.all([jira.listProjects(), store.listConfigs()]);
    const known = new Map(projects.map((p) => [p.id, p]));
    const setUp = [];
    for (const { projectId, config } of configs.slice(0, MAX_SET_UP)) {
      const p = await visible(projectId, known);
      if (!p) continue;
      const teams = config?.teams ?? [];
      setUp.push({
        id: p.id, key: p.key, name: p.name,
        details: config?.fields?.length ?? 0, rules: config?.rules?.length ?? 0, teams: teams.length, noGroup: teams.filter((t) => !t.groupId).length,
      });
    }
    setUp.sort((a, b) => a.name.localeCompare(b.name));
    const used = new Set(configs.map((c) => c.projectId));
    return { setUp, others: projects.filter((p) => !used.has(p.id)) };
  }

  return { getStarted };
}
