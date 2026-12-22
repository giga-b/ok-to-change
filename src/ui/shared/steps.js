// The getting-started steps, shared by the Get started page and the project page's first view.
export const STEPS = ['open', 'template', 'groups', 'try', 'rovo'];
export const OPTIONAL = ['rovo'];

/** Each step with its number and state: done before the current one, now for it, next after it. */
export function stepStates(current) {
  const at = Math.max(0, STEPS.indexOf(current));
  return STEPS.map((key, i) => ({ key, n: i + 1, state: i < at ? 'done' : i === at ? 'now' : 'next', optional: OPTIONAL.includes(key) }));
}

/**
 * Where a site stands, from the Get started data. Nothing set up: open a project.
 * Some team has no Jira group: link the groups. Otherwise: try it.
 */
export function startStep({ setUp = [] } = {}) {
  if (!setUp.length) return 'open';
  return setUp.some((p) => p.noGroup > 0) ? 'groups' : 'try';
}

/** Every project to pick from, set up or not, by name. */
export function pickable({ setUp = [], others = [] } = {}) {
  return [...setUp, ...others].map((p) => ({ label: `${p.name} (${p.key})`, value: p.key })).sort((a, b) => a.label.localeCompare(b.label));
}
