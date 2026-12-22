// Every Jira call. 'user' calls show what this person may see or do. 'app' calls write, and read what decides a save.
import { route } from '@forge/api';

export class AppError extends Error {
  constructor(code, params) {
    super(code);
    this.name = 'AppError';
    this.code = code;
    this.params = params;
  }
}
export const fail = (code, params) => { throw new AppError(code, params); };

export const SAMPLE_PROPERTY = 'ok-to-change-sample';
const TEXT_FIELD = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield';
const JIRA_TYPES = [TEXT_FIELD, 'com.atlassian.jira.plugin.system.customfieldtypes:float', 'com.atlassian.jira.plugin.system.customfieldtypes:datepicker'];
const SYSTEM_FIELDS = ['summary', 'duedate', 'priority'];
const SAMPLE_TYPES = ['Task', 'Service request', 'IT help', 'Support', 'Incident'];
const BULK = 100;
const LOG_FIELDS = 10; // most fields one change log request takes
/** How many projects one list asks for. A shorter list is every project the person can see. */
export const PROJECT_PAGE = 50;

const toText = (v) => {
  if (v === null || v === undefined) return '';
  return String(typeof v === 'object' ? (v.value ?? v.name ?? '') : v).trim();
};

/** A raw Jira value (from a ticket or a change log) as the text the app works with. */
export function fromJira(field, raw) {
  const text = toText(raw);
  if (!text) return '';
  if (field.type === 'number' && !Number.isNaN(Number(text))) return String(Number(text));
  return field.type === 'date' ? text.slice(0, 10) : text;
}

function toJira(field, value) {
  if (value === '') return null;
  // Jira takes a priority by its name, as the app shows it.
  if (field.type === 'priority') return { name: value };
  return field.type === 'number' ? Number(value) : value;
}

/**
 * One side ('from' or 'to') of a change log item, as the raw value the app reads. Priority keeps its id in from and to,
 * and the app works with its name, so priority uses the words. "toString" is what Jira calls it; only its own one counts.
 */
export function logSide(item, side) {
  const own = (k) => (Object.hasOwn(item, k) ? item[k] : null);
  const words = own(side === 'from' ? 'fromString' : 'toString');
  return item.fieldId === 'priority' ? words : own(side) ?? words;
}

const isBlocks = (type) => type?.name === 'Blocks' || String(type?.inward).toLowerCase() === 'is blocked by';
const isDone = (status) => status?.statusCategory?.key === 'done';

/** request(who, path, { method, body }) -> Response, with who 'user' or 'app'. typeId = id of our own field type. */
export function createJira({ request, typeId }) {
  /** quiet: statuses that are an answer here, not a fault, so they are not logged as errors. */
  async function send(who, path, method = 'GET', body = undefined, { quiet = [] } = {}) {
    const headers = { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
    const res = await request(who, path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (res.ok) {
      const text = res.status === 204 ? '' : await res.text();
      return text ? JSON.parse(text) : null;
    }
    // Details go to the log only. They can name things this person may not see.
    if (quiet.includes(res.status)) await res.text();
    else console.error(`Jira ${res.status} as ${who}: ${method} ${path.value.split('?')[0]} ${(await res.text()).slice(0, 500)}`);
    const code = who === 'user' ? { 401: 'no-permission', 403: 'no-permission', 404: 'not-found' }[res.status] : null;
    const error = new AppError(code ?? 'jira-failed', { status: res.status });
    error.refused = res.status >= 400 && res.status < 500;
    throw error;
  }

  let site;
  const siteUrl = () => (site ??= send('app', route`/rest/api/3/serverInfo`).then((i) => i.baseUrl.replace(/\/+$/, '')));
  // Our own app's account. Asked once, and asked again if it failed.
  let self;
  const appAccount = () => (self ??= send('app', route`/rest/api/3/myself`).then((m) => m.accountId, (error) => { self = undefined; throw error; }));

  const names = (fields) => ['summary', 'project', 'issuelinks', 'status', ...fields.map((f) => f.id)];

  /**
   * A team-managed project leaves a field out of the ticket until someone adds it to the work type, even when it has a value.
   * The change log still has it, so the newest entry there is the value. A field that is only empty comes back as null, not missing.
   */
  async function addHidden(who, raws, fields) {
    const lacking = raws.filter((r) => fields.some((f) => !Object.hasOwn(r.fields ?? {}, f.id)));
    if (!lacking.length) return raws;
    const missing = fields.map((f) => f.id).filter((id) => lacking.some((r) => !Object.hasOwn(r.fields ?? {}, id)));
    const newest = {}; // `${issue id} ${field id}` -> { at, value }
    for (let i = 0; i < missing.length; i += LOG_FIELDS) {
      const ask = { issueIdsOrKeys: lacking.map((r) => String(r.id)), fieldIds: missing.slice(i, i + LOG_FIELDS), maxResults: 1000 };
      let nextPageToken;
      do {
        const page = await send(who, route`/rest/api/3/changelog/bulkfetch`, 'POST', { ...ask, ...(nextPageToken ? { nextPageToken } : {}) });
        for (const log of page.issueChangeLogs ?? []) {
          for (const history of log.changeHistories) {
            for (const item of history.items) {
              const key = `${log.issueId} ${item.fieldId}`;
              const at = Number(history.id);
              if (!(newest[key]?.at > at)) newest[key] = { at, value: logSide(item, 'to') };
            }
          }
        }
        nextPageToken = page.nextPageToken;
      } while (nextPageToken);
    }
    return raws.map((r) => ({ ...r, fields: { ...Object.fromEntries(missing.map((id) => [id, newest[`${r.id} ${id}`]?.value ?? null])), ...r.fields } }));
  }

  function shape(raw, fields, base) {
    const f = raw.fields ?? {};
    const links = (f.issuelinks ?? []).filter((l) => isBlocks(l.type));
    return {
      id: String(raw.id),
      key: raw.key,
      summary: f.summary ?? '',
      projectId: String(f.project?.id ?? ''),
      projectKey: f.project?.key ?? '',
      url: `${base}/browse/${raw.key}`,
      done: isDone(f.status),
      values: Object.fromEntries(fields.map((x) => [x.id, fromJira(x, f[x.id])])),
      // inwardIssue on our ticket reads "is blocked by <that ticket>".
      blockers: links.filter((l) => l.inwardIssue).map(({ inwardIssue: b }) => ({ id: String(b.id), key: b.key, summary: b.fields?.summary ?? '', url: `${base}/browse/${b.key}`, done: isDone(b.fields?.status) })),
      blocks: links.filter((l) => l.outwardIssue).map((l) => String(l.outwardIssue.id)),
    };
  }

  const api = {
    // ---- people and permissions ---------------------------------------------------------------
    async me() {
      const me = await send('user', route`/rest/api/3/myself`);
      return { accountId: me.accountId, name: me.displayName ?? '' };
    },
    async person(accountId) {
      const user = await send('app', route`/rest/api/3/user?accountId=${accountId}`);
      return { accountId, name: user.displayName ?? '' };
    },
    /** Does the user hold this permission on a ticket or project? */
    async can(permission, { issueId, projectId }) {
      const where = issueId ? { issueId } : { projectId };
      const query = new URLSearchParams({ ...where, permissions: permission });
      const reply = await send('user', route`/rest/api/3/mypermissions?${query}`);
      return reply.permissions?.[permission]?.havePermission === true;
    },
    /** A Jira admin may manage every project, even without the project admin role. Jira's own settings pages work that way too. */
    async isAdmin(projectId) {
      const query = new URLSearchParams({ projectId, permissions: 'ADMINISTER_PROJECTS,ADMINISTER' });
      const { permissions = {} } = await send('user', route`/rest/api/3/mypermissions?${query}`);
      return ['ADMINISTER_PROJECTS', 'ADMINISTER'].some((p) => permissions[p]?.havePermission === true);
    },
    /** Is the user a Jira admin? A global permission, so no project is named. */
    /**
     * A new business project, as the user, who leads it: { id, key }. Jira asks for the Administer Jira permission.
     * A key or name in use is a 400, which the caller answers by trying the next key.
     */
    async createProject({ key, name, lead, description }) {
      const made = await send('user', route`/rest/api/3/project`, 'POST', {
        key, name, description, leadAccountId: lead, assigneeType: 'UNASSIGNED', projectTypeKey: 'business',
        projectTemplateKey: 'com.atlassian.jira-core-project-templates:jira-core-simplified-project-management',
      }, { quiet: [400] });
      return { id: String(made.id), key: made.key };
    },
    async isJiraAdmin() {
      const { permissions = {} } = await send('user', route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
      return permissions.ADMINISTER?.havePermission === true;
    },
    /** Ids of the groups this person is in. As 'user', Jira checks that the asker may browse users and groups. */
    async groupsOf(accountId, who = 'app') {
      const groups = await send(who, route`/rest/api/3/user/groups?accountId=${accountId}`);
      return new Set(groups.map((g) => g.groupId).filter(Boolean));
    },
    /** People whose name matches, as the user: Jira returns none to someone who may not browse users. */
    async findPeople(query) {
      const found = await send('user', route`/rest/api/3/user/search?query=${query}&maxResults=20`);
      return (found ?? []).filter((u) => u.accountType === 'atlassian').map((u) => ({ accountId: u.accountId, name: u.displayName ?? '' }));
    },
    async findGroups(query) {
      const found = await send('user', route`/rest/api/3/groups/picker?query=${query}&maxResults=20`);
      return found.groups.map((g) => ({ groupId: g.groupId, name: g.name }));
    },

    // ---- reading --------------------------------------------------------------------------------
    async getProject(idOrKey, who = 'user') {
      const p = await send(who, route`/rest/api/3/project/${idOrKey}`);
      // type is Jira's projectTypeKey: software, business or service_desk.
      return { id: String(p.id), key: p.key, name: p.name ?? p.key, type: p.projectTypeKey ?? '', teamManaged: p.simplified === true, issueTypes: p.issueTypes ?? [] };
    },
    /**
     * A project that may be gone, such as one in the trash, or hidden from this person: the project, or null.
     * Jira says 404 for both, so null is the answer and nothing is logged as an error.
     */
    async findProject(idOrKey) {
      try {
        const p = await send('user', route`/rest/api/3/project/${idOrKey}`, 'GET', undefined, { quiet: [403, 404] });
        return { id: String(p.id), key: p.key, name: p.name ?? p.key };
      } catch (error) {
        if (error instanceof AppError && ['not-found', 'no-permission'].includes(error.code)) return null;
        throw error;
      }
    },
    /** The first PROJECT_PAGE projects this person can see, by name: [{ id, key, name }]. Read as the user, so hidden ones never show. */
    async listProjects() {
      const reply = await send('user', route`/rest/api/3/project/search?maxResults=${PROJECT_PAGE}&orderBy=name`);
      return (reply?.values ?? []).map((p) => ({ id: String(p.id), key: p.key, name: p.name ?? p.key }));
    },
    /** Edits to these fields since a time, newest last, leaving out our app's own: [{ id, accountId, items }]. Other apps, like Automation, count. */
    async recentChanges(issueId, fieldIds, since) {
      const found = [];
      for (let i = 0; i < fieldIds.length; i += LOG_FIELDS) {
        const ask = { issueIdsOrKeys: [String(issueId)], fieldIds: fieldIds.slice(i, i + LOG_FIELDS), maxResults: 1000 };
        let nextPageToken;
        do {
          const page = await send('app', route`/rest/api/3/changelog/bulkfetch`, 'POST', { ...ask, ...(nextPageToken ? { nextPageToken } : {}) });
          for (const log of page.issueChangeLogs ?? []) {
            for (const h of log.changeHistories ?? []) {
              if (!(Date.parse(h.created) >= since)) continue;
              if (h.author?.accountType === 'app' && h.author.accountId === (await appAccount())) continue;
              found.push({ id: Number(h.id), accountId: h.author?.accountId ?? null, items: h.items ?? [] });
            }
          }
          nextPageToken = page.nextPageToken;
        } while (nextPageToken);
      }
      // One edit can touch fields from two lookups, so join them by id.
      const byId = new Map();
      for (const h of found) byId.set(h.id, { ...h, items: [...(byId.get(h.id)?.items ?? []), ...h.items] });
      return [...byId.values()].sort((a, b) => a.id - b.id);
    },

    async getIssue(who, idOrKey, fields = []) {
      // The site address is asked once per request, alongside the ticket rather than after it.
      const [raw, base] = await Promise.all([send(who, route`/rest/api/3/issue/${idOrKey}?fields=${names(fields).join(',')}`), siteUrl()]);
      return shape((await addHidden(who, [raw], fields))[0], fields, base);
    },
    /** Only the tickets that can be seen, as a Map by id. */
    async getIssues(who, ids, fields = []) {
      const out = new Map();
      const unique = [...new Set(ids)];
      for (let i = 0; i < unique.length; i += BULK) {
        const [reply, base] = await Promise.all([
          send(who, route`/rest/api/3/issue/bulkfetch`, 'POST', { issueIdsOrKeys: unique.slice(i, i + BULK), fields: names(fields) }), siteUrl(),
        ]);
        for (const raw of await addHidden(who, reply.issues ?? [], fields)) out.set(String(raw.id), shape(raw, fields, base));
      }
      return out;
    },
    /** Fields the app can watch in this project: ours, and Jira's text, number and date fields. */
    async listFields(projectId) {
      const all = await send('user', route`/rest/api/3/field`);
      return all
        .filter((f) => !f.scope?.project?.id || String(f.scope.project.id) === String(projectId))
        .filter((f) => f.schema?.custom === typeId || JIRA_TYPES.includes(f.schema?.custom) || SYSTEM_FIELDS.includes(f.id))
        .map((f) => ({ id: f.id, name: f.name, source: f.schema.custom === typeId ? 'ours' : 'jira', type: f.schema.type }));
    },
    /** Our own fields among these ids. Finds the ones listFields misses because they are on no screen yet. */
    async findOurs(ids) {
      if (!ids.length) return [];
      const query = new URLSearchParams({ type: 'custom', maxResults: '50' });
      for (const id of ids) query.append('id', id);
      const found = await send('app', route`/rest/api/3/field/search?${query}`);
      return found.values.filter((f) => f.schema?.custom === typeId).map((f) => ({ id: f.id, name: f.name, source: 'ours', type: f.schema.type }));
    },

    // ---- writing, always as the app ---------------------------------------------------------------
    /** items: [{ field, value }]. error.refused means Jira said no and nothing was written. */
    async setFields(issueId, items) {
      const jiras = items.filter((i) => i.field.source !== 'ours');
      const ours = items.filter((i) => i.field.source === 'ours');
      // Jira's own fields first: they are the ones Jira may refuse.
      if (jiras.length) {
        await send('app', route`/rest/api/3/issue/${issueId}`, 'PUT', { fields: Object.fromEntries(jiras.map((i) => [i.field.id, toJira(i.field, i.value)])) });
      }
      let written = jiras.length > 0;
      for (const { field, value } of ours) {
        try {
          await send('app', route`/rest/api/3/app/field/${field.id}/value`, 'PUT', { updates: [{ issueIds: [Number(issueId)], value: toJira(field, value) }] });
          written = true;
        } catch (error) {
          if (written) error.refused = false;
          throw error;
        }
      }
    },
    /** to: { groupIds } or { accountId }. Only people who may see the ticket get the email. */
    notify(issueId, to, { subject, html, body }) {
      const users = to.accountId ? { users: [{ accountId: to.accountId }] } : { groupIds: to.groupIds };
      return send('app', route`/rest/api/3/issue/${issueId}/notify`, 'POST', {
        subject, textBody: body, htmlBody: html, to: users, restrict: { permissions: [{ key: 'BROWSE' }] },
      });
    },

    // ---- setup ----------------------------------------------------------------------------------
    /** A field with this name and kind ('ours' or 'text'). Made when missing. */
    async ensureField(name, kind, description) {
      const type = kind === 'ours' ? typeId : TEXT_FIELD;
      // /field leaves out fields that are on no screen, so look with /field/search.
      const query = new URLSearchParams({ type: 'custom', query: name, maxResults: '50' });
      const found = await send('app', route`/rest/api/3/field/search?${query}`);
      const match = found.values.find((f) => f.schema?.custom === type && f.name === name);
      if (match) return match.id;
      const made = await send('app', route`/rest/api/3/field`, 'POST', {
        name, description, type, ...(kind === 'ours' ? {} : { searcherKey: 'com.atlassian.jira.plugin.system.customfieldtypes:textsearcher' }),
      });
      if (!made?.id) fail('jira-failed');
      return made.id;
    },
    /** Puts the fields on every screen of a company-managed project. */
    async addToScreens(projectId, fieldIds) {
      const schemes = await send('app', route`/rest/api/3/issuetypescreenscheme/project?projectId=${projectId}`);
      const scheme = schemes.values[0]?.issueTypeScreenScheme.id;
      if (!scheme) fail('jira-failed');
      const mapping = await send('app', route`/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${scheme}&maxResults=100`);
      const ids = new URLSearchParams({ maxResults: '100' });
      for (const id of new Set(mapping.values.map((m) => m.screenSchemeId))) ids.append('id', id);
      const screenSchemes = await send('app', route`/rest/api/3/screenscheme?${ids}`);
      const screens = new Set(screenSchemes.values.flatMap((s) => Object.values(s.screens)));
      for (const screen of screens) {
        const tabs = await send('app', route`/rest/api/3/screens/${screen}/tabs`);
        const present = (await Promise.all(tabs.map((t) => send('app', route`/rest/api/3/screens/${screen}/tabs/${t.id}/fields`)))).flat().map((f) => f.id);
        for (const fieldId of fieldIds.filter((id) => !present.includes(id))) {
          await send('app', route`/rest/api/3/screens/${screen}/tabs/${tabs[0].id}/fields`, 'POST', { fieldId });
        }
      }
    },

    // ---- sample tickets ---------------------------------------------------------------------------
    /**
     * items: [{ field, value }] of Jira's own fields to set in the same call, so the ticket starts with them and its history
     * shows no change. A create screen without one of them makes Jira refuse, so then it is made without them.
     * Returns { id, key, set: [field ids set here] }.
     */
    async createSample(project, summary, items = []) {
      // A service project may have no Task, and its Change or Problem types can need more fields, so plain request types come next.
      const plain = SAMPLE_TYPES.map((name) => project.issueTypes.find((t) => !t.subtask && t.name === name)).find(Boolean);
      const type = plain ?? project.issueTypes.find((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
      if (!type) fail('jira-failed');
      const own = items.filter((i) => i.field.source === 'jira');
      const create = (extra) => send('app', route`/rest/api/3/issue`, 'POST', {
        fields: { project: { id: project.id }, issuetype: { id: type.id }, summary, ...Object.fromEntries(extra.map((i) => [i.field.id, toJira(i.field, i.value)])) },
        properties: [{ key: SAMPLE_PROPERTY, value: { sample: true } }],
      });
      if (own.length) {
        try {
          const made = await create(own);
          return { id: String(made.id), key: made.key, set: own.map((i) => i.field.id) };
        } catch (error) {
          if (!error.refused) throw error;
        }
      }
      const made = await create([]);
      return { id: String(made.id), key: made.key, set: [] };
    },
    /** Names of the priorities this project offers, in Jira's order. As the user. Empty when Jira does not say. */
    async priorities(projectId) {
      const names = [];
      for (let startAt = 0, last = false; !last && startAt < 500;) {
        const page = await send('user', route`/rest/api/3/priority/search?projectId=${projectId}&startAt=${startAt}&maxResults=100`);
        const values = page?.values ?? [];
        names.push(...values.map((p) => p.name).filter(Boolean));
        startAt += values.length;
        last = page?.isLast !== false || !values.length;
      }
      return [...new Set(names)];
    },
    async isMarkedSample(issueId) {
      try {
        const property = await send('app', route`/rest/api/3/issue/${issueId}/properties/${SAMPLE_PROPERTY}`);
        return property?.value?.sample === true;
      } catch (error) {
        if (error.params?.status === 404) return false; // ticket or mark is gone
        throw error;
      }
    },
    deleteIssue: (issueId) => send('app', route`/rest/api/3/issue/${issueId}`, 'DELETE'),
    linkBlocker: (blockerKey, blockedKey) => send('app', route`/rest/api/3/issueLink`, 'POST', { type: { name: 'Blocks' }, inwardIssue: { key: blockerKey }, outwardIssue: { key: blockedKey } }),
    /** The moves this user may make to a status in the Done category. Jira lists none to someone who may not transition. */
    async doneTransitions(issueId) {
      const { transitions = [] } = await send('user', route`/rest/api/3/issue/${issueId}/transitions`);
      return transitions.filter((t) => isDone(t.to)).map((t) => ({ id: String(t.id), name: t.name ?? '', to: t.to?.name ?? '' }));
    },
    /** Moves the ticket as the user, so Jira's workflow rules, our Done check among them, decide. */
    transition: (issueId, transitionId) => send('user', route`/rest/api/3/issue/${issueId}/transitions`, 'POST', { transition: { id: transitionId } }),
    async finishIssue(issueId) {
      const { transitions } = await send('app', route`/rest/api/3/issue/${issueId}/transitions`);
      const done = transitions.find((t) => isDone(t.to));
      if (!done) fail('jira-failed');
      await send('app', route`/rest/api/3/issue/${issueId}/transitions`, 'POST', { transition: { id: done.id } });
    },
  };
  return api;
}
