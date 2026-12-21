// Two things Jira shows on the ticket itself: our panel, pinned so nobody has to add it, and Jira's own watched
// fields, grayed out. Both are helpers. If one fails the app still works, so callers never stop because of it.
import { asApp, asUser, getAppContext, route } from '@forge/api';

const LOCK_NAME = 'Ok to Change: watched details';
const json = { Accept: 'application/json', 'Content-Type': 'application/json' };

async function send(as, path, method, body) {
  const res = await as.requestJira(path, { method, headers: json, ...(body && { body: JSON.stringify(body) }) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** The full id of one of our modules, built from this running app's own ids. */
export function moduleId({ appId, environmentId }, key) {
  return `ari:cloud:ecosystem::extension/${appId}/${environmentId}/static/${key}`;
}

/** Shows the panel on every ticket in the project. Jira allows this only for a Jira admin, so it runs as the person. */
export async function pinPanel(projectId) {
  const { appAri, environmentAri } = getAppContext();
  const id = moduleId({ appId: appAri.appId, environmentId: environmentAri.environmentId }, 'okay-panel');
  return send(asUser(), route`/rest/api/3/forge/panel/action/bulk/async`, 'POST', {
    moduleId: id,
    projectList: [{ projectIdOrKey: String(projectId), action: 'PIN' }],
  });
}

/** What Jira should store so that src/lock.js grays out these fields on tickets in this project. */
export function lockBody(projectId, fieldIds) {
  return {
    name: `${LOCK_NAME} (${projectId})`,
    description: 'Grays out details that change through Ok to Change.',
    data: JSON.stringify({ fields: fieldIds }),
    contexts: [{ projectId: String(projectId), issueTypeId: null, viewType: 'IssueView' }],
  };
}

/** Keeps one saved entry per project, matching the watched fields that belong to Jira. */
export async function syncLock(projectId, fields) {
  const ids = fields.filter((f) => f.source === 'jira').map((f) => f.id);
  const body = lockBody(projectId, ids);
  const found = [];
  for (let startAt = 0, last = false; !last;) {
    const page = await send(asApp(), route`/rest/api/3/uiModifications?startAt=${startAt}&maxResults=100`, 'GET');
    found.push(...page.values);
    startAt += page.values.length;
    last = page.isLast || !page.values.length;
  }
  const mine = found.find((m) => m.name === body.name);
  if (mine && !ids.length) return send(asApp(), route`/rest/api/3/uiModifications/${mine.id}`, 'DELETE');
  if (mine) return send(asApp(), route`/rest/api/3/uiModifications/${mine.id}`, 'PUT', body);
  return ids.length ? send(asApp(), route`/rest/api/3/uiModifications`, 'POST', body) : null;
}

/** Runs both and reports what failed instead of throwing. */
export async function syncScreen(projectId, fields) {
  const [panel, lock] = await Promise.allSettled([pinPanel(projectId), syncLock(projectId, fields)]);
  const failed = { panel: panel.reason?.message, lock: lock.reason?.message };
  if (failed.panel) console.warn('Panel was not pinned.', failed.panel);
  if (failed.lock) console.warn('Fields were not grayed out.', failed.lock);
  return { panel: !failed.panel, lock: !failed.lock };
}
