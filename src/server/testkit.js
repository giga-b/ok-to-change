// For tests only: storage and a small Jira in memory. The real server code runs on top, down to the REST paths.
import { readFileSync } from 'node:fs';
import { answerCall, createServer } from './resolver.js';

export const TYPE = 'ari:cloud:ecosystem::extension/app/env/static/protected-text';
const TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield';
const strings = JSON.parse(readFileSync(new URL('../../locales/parts/en/server.json', import.meta.url), 'utf8'));

export function text(key, params = {}) {
  const found = key.split('.').reduce((o, k) => o?.[k], strings);
  if (typeof found !== 'string') throw new Error(`Missing text: ${key}`);
  return found.replace(/\{(\w+)\}/g, (all, k) => (k in params ? String(params[k]) : all));
}

const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const pause = () => new Promise((resolve) => { setImmediate(resolve); });

export function fakeKvs() {
  const data = new Map();
  const check = (key) => { if (!/^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/.test(key) || key.length > 500) throw new Error(`Bad key ${key}`); };
  const query = (prefix = '', limit = 10, cursor = '') => ({
    where: (_, start) => query(start, limit, cursor),
    limit: (n) => query(prefix, n, cursor),
    cursor: (c) => query(prefix, limit, c),
    async getMany() {
      await pause();
      const keys = [...data.keys()].filter((k) => k.startsWith(prefix) && k > cursor).sort();
      return { results: keys.slice(0, limit).map((key) => ({ key, value: copy(data.get(key)) })), nextCursor: keys.length > limit ? keys[limit - 1] : undefined };
    },
  });
  return {
    data,
    async get(key) { check(key); await pause(); return copy(data.get(key)); },
    async set(key, value, options = {}) {
      check(key);
      await pause();
      if (options.keyPolicy === 'FAIL_IF_EXISTS' && data.has(key)) throw new Error('key exists');
      data.set(key, copy(value));
    },
    async delete(key) { await pause(); data.delete(key); },
    query: () => query(),
  };
}

const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

export function world() {
  const w = {
    kvs: fakeKvs(),
    time: Date.parse('2026-12-21T10:00:00Z'),
    issues: new Map(),
    links: [], // { blocker, blocked } by id
    groups: { food: ['cat'], rooms: ['rob'], empty: [] },
    people: { ann: 'Ann Asker', cat: 'Cat Cook', rob: 'Rob Rooms', eve: 'Eve Else', adam: 'Adam Admin', robot: 'Automation for Jira' },
    apps: ['robot'], // other apps' accounts, like Jira Automation. Our own app is 'app'.
    viewers: ['eve'], // may see, may not edit
    admins: ['adam'],
    jiraAdmins: ['jo'], // may manage every project without the project admin role
    hidden: {}, // issueId: [accountId]
    fields: [
      { id: 'customfield_1', name: 'Guests', schema: { custom: TYPE, type: 'string' } },
      { id: 'customfield_2', name: 'Room', schema: { custom: TEXT, type: 'string' } },
      { id: 'duedate', name: 'Due date', schema: { system: 'duedate', type: 'date' } },
      { id: 'description', name: 'Description', schema: { system: 'description', type: 'string' } },
    ],
    offScreen: [], // field ids GET /field leaves out
    offLayout: [], // field ids a ticket leaves out, as in a team-managed project
    /** Someone edits a ticket in Jira itself. No event is sent: the test decides if and when one comes. */
    editInJira(issueId, field, to, by) {
      const issue = w.issues.get(String(issueId));
      w.log.push({ issue: String(issueId), field, from: issue.fields[field] ?? null, to, by, at: w.time });
      issue.fields[field] = to;
    },
    log: [], // { issue, field, from, to, by, at }, oldest first. by is a person, or absent for the app.
    project: { id: '100', key: 'EVT', name: 'Events', simplified: false, issueTypes: [{ id: '1', name: 'Task', subtask: false }] },
    moreProjects: [], // { id, key, name, hiddenFrom? } for the Get started page
    screenFields: [{ id: 'summary' }],
    writes: [], // every value saved to a ticket
    mails: [],
    synced: [],
    intercept: null, // (who, method, path, body) => reply | undefined, may throw
    calls: [], // every Jira call, as { who, method, path }
    logs: [], // every line the server logs with console.log
    next: 500,
    noBrowse: [], // may not browse users and groups
    transitions: [{ id: '5', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } }, { id: '3', name: 'Start', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } }],
    moves: [], // every transition made, as { issue, who, transition }
    // Confluence, as the user: page bodies (ADF) by page id, pages a person may not open, and Jira web links by ticket id.
    pages: {}, // pageId: adf
    hiddenPages: {}, // pageId: [accountId]
    webLinks: {}, // issueId: [{ url, title }]
    priorities: ['Highest', 'High', 'Medium', 'Low', 'Lowest'],
    createRefuses: null, // field ids a create call may not set, as on a create screen without them
  };
  let ids = 0;

  w.addIssue = (id, values = {}, more = {}) => {
    const issue = { id, key: `EVT-${id}`, summary: `Ticket ${id}`, status: 'new', fields: { ...values }, properties: {}, project: '100', ...more };
    w.issues.set(id, issue);
    return issue;
  };
  const find = (key) => w.issues.get(key) ?? [...w.issues.values()].find((i) => i.key === key);
  const sees = (user, issue) => issue && !(w.hidden[issue.id] ?? []).includes(user);
  const statusOf = (issue) => ({ statusCategory: { key: issue.status } });
  const small = (issue) => ({ id: issue.id, key: issue.key, fields: { summary: issue.summary, status: statusOf(issue) } });
  const raw = (user, issue) => ({
    id: issue.id,
    key: issue.key,
    fields: {
      summary: issue.summary, status: statusOf(issue), project: { id: issue.project, key: 'EVT' },
      ...Object.fromEntries(w.fields.filter((f) => !w.offLayout.includes(f.id) && f.id !== 'summary').map((f) => [f.id, issue.fields[f.id] ?? null])),
      issuelinks: w.links.flatMap(({ blocker, blocked }) => {
        const type = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
        if (blocked === issue.id && w.issues.has(blocker) && (!user || sees(user, w.issues.get(blocker)))) return [{ type, inwardIssue: small(w.issues.get(blocker)) }];
        if (blocker === issue.id && w.issues.has(blocked)) return [{ type, outwardIssue: small(w.issues.get(blocked)) }];
        return [];
      }),
    },
  });

  async function jira(user, who, method, path, body) {
    const url = new URL(path, 'https://x');
    const q = url.searchParams;
    const at = (re) => { const m = new RegExp(`^/rest/api/3/${re}$`).exec(url.pathname); return m && [m[0], ...m.slice(1).map(decodeURIComponent)]; };
    const reader = who === 'user' ? user : null;
    let m;
    if (at('serverInfo')) return reply(200, { baseUrl: 'https://site.example/' });
    if (at('myself')) return reply(200, who === 'app' ? { accountId: 'app', accountType: 'app', displayName: 'Ok to Change' } : { accountId: user, displayName: w.people[user] });
    if (at('user')) return reply(200, { accountId: q.get('accountId'), displayName: w.people[q.get('accountId')] });
    if (at('user/search')) return reply(200, w.noBrowse.includes(user) ? [] : Object.keys(w.people).filter((id) => w.people[id].toLowerCase().includes(q.get('query').toLowerCase())).map((accountId) => ({ accountId, displayName: w.people[accountId], accountType: w.apps.includes(accountId) ? 'app' : 'atlassian' })));
    if (at('user/groups') && who === 'user' && w.noBrowse.includes(user)) return reply(403, {});
    if (at('user/groups')) return reply(200, Object.keys(w.groups).filter((g) => w.groups[g].includes(q.get('accountId'))).map((groupId) => ({ groupId, name: groupId })));
    if (at('groups/picker')) return reply(200, { groups: Object.keys(w.groups).filter((g) => g.includes(q.get('query'))).map((groupId) => ({ groupId, name: groupId, html: '' })) });
    if (at('mypermissions')) {
      const has = { ADMINISTER_PROJECTS: w.admins.includes(user), ADMINISTER: w.jiraAdmins.includes(user) };
      return reply(200, { permissions: Object.fromEntries(q.get('permissions').split(',').map((p) => [p, { havePermission: has[p] ?? !w.viewers.includes(user) }])) });
    }
    if (at('priority/search')) return reply(200, { values: w.priorities.map((name, i) => ({ id: String(i + 1), name })), startAt: 0, isLast: true });
    // More projects for the Get started page. hiddenFrom: people who cannot see one.
    const projects = [w.project, ...w.moreProjects].filter((p) => !(who === 'user' && p.hiddenFrom?.includes(user)));
    // A new project, as Jira makes one: only a Jira admin may, and a key or name in use is a 400.
    if (at('project') && method === 'POST') {
      if (who !== 'user' || !w.jiraAdmins.includes(user)) return reply(403, {});
      if ([w.project, ...w.moreProjects].some((p) => p.key === body.key || p.name === body.name)) return reply(400, { errors: { projectKey: 'in use' } });
      const made = { id: String(++w.next), key: body.key, name: body.name, simplified: false, issueTypes: [{ id: '1', name: 'Task', subtask: false }], made: body };
      w.moreProjects.push(made);
      return reply(201, { id: Number(made.id), key: made.key, self: '' });
    }
    if (at('project/search')) return reply(200, { values: projects.slice(0, Number(q.get('maxResults')) || 50), isLast: true });
    if ((m = at('project/([^/]+)'))) {
      const found = projects.find((p) => [p.id, p.key].includes(m[1]));
      return found ? reply(200, found) : reply(404, {});
    }
    if (at('field') && method === 'GET') return reply(200, w.fields.filter((f) => !w.offScreen.includes(f.id)));
    if (at('field')) {
      const made = { id: `customfield_${++w.next}`, name: body.name, schema: { custom: body.type, type: 'string' } };
      w.fields.push(made);
      w.offScreen.push(made.id);
      return reply(201, made);
    }
    if (at('field/search')) {
      return reply(200, { values: w.fields.filter((f) => f.schema.custom && (!q.get('query') || f.name.includes(q.get('query'))) && (!q.has('id') || q.getAll('id').includes(f.id))) });
    }
    if ((m = at('app/field/([^/]+)/value'))) {
      const [{ issueIds: [id], value }] = body.updates;
      w.issues.get(String(id)).fields[m[1]] = value;
      w.writes.push({ issue: String(id), [m[1]]: value });
      w.log.push({ issue: String(id), field: m[1], to: value });
      return reply(204);
    }
    if (at('issue/bulkfetch')) return reply(200, { issues: body.issueIdsOrKeys.map(find).filter((i) => i && (!reader || sees(reader, i))).map((i) => raw(reader, i)) });
    if (at('changelog/bulkfetch')) {
      // One entry a page, newest first, so paging is covered too.
      const all = w.log.map((l, i) => ({ ...l, id: String(i + 1) })).filter((l) => body.issueIdsOrKeys.includes(l.issue) && body.fieldIds.includes(l.field) && (!reader || sees(reader, find(l.issue)))).reverse();
      const start = Number(body.nextPageToken ?? 0);
      return reply(200, {
        issueChangeLogs: all.slice(start, start + 1).map((l) => ({ issueId: l.issue, changeHistories: [{
          id: l.id, created: new Date(l.at ?? w.time).toISOString(), author: l.by ? { accountId: l.by, accountType: w.apps.includes(l.by) ? 'app' : 'atlassian' } : { accountId: 'app', accountType: 'app' },
          items: [{ fieldId: l.field, from: null, fromString: l.from ?? null, to: null, toString: l.to }],
        }] })),
        ...(start + 1 < all.length ? { nextPageToken: String(start + 1) } : {}),
      });
    }
    if (at('issue') && method === 'POST') {
      const { project: p, issuetype, summary, ...extra } = body.fields;
      if (w.createRefuses && Object.keys(extra).some((id) => w.createRefuses.includes(id))) return reply(400, { errors: { priority: 'not on the screen' } });
      const made = w.addIssue(String(++w.next), extra, { summary, properties: Object.fromEntries(body.properties.map((x) => [x.key, x.value])) });
      w.created = [...(w.created ?? []), { id: made.id, fields: Object.keys(extra) }];
      return reply(201, { id: made.id, key: made.key });
    }
    if (at('issueLink')) {
      w.links.push({ blocker: find(body.inwardIssue.key).id, blocked: find(body.outwardIssue.key).id });
      return reply(201);
    }
    if (at('issuetypescreenscheme/project')) return reply(200, { values: [{ issueTypeScreenScheme: { id: '7' } }] });
    if (at('issuetypescreenscheme/mapping')) return reply(200, { values: [{ screenSchemeId: '8' }] });
    if (at('screenscheme')) return reply(200, { values: [{ screens: { default: 9 } }] });
    if (at('screens/9/tabs')) return reply(200, [{ id: 10 }]);
    if (at('screens/9/tabs/10/fields')) {
      if (method === 'GET') return reply(200, w.screenFields);
      w.screenFields.push({ id: body.fieldId });
      w.offScreen = w.offScreen.filter((id) => id !== body.fieldId);
      return reply(200, {});
    }
    if ((m = at('issue/([^/]+)(/.*)?'))) {
      const issue = find(m[1]);
      if (!issue || (reader && !sees(reader, issue))) return reply(404, {});
      const rest = m[2] === 'undefined' ? '' : m[2];
      if (!rest && method === 'GET') return reply(200, raw(reader, issue));
      if (!rest && method === 'DELETE') { w.issues.delete(issue.id); return reply(204); }
      if (!rest && method === 'PUT') {
        Object.assign(issue.fields, body.fields);
        w.writes.push({ issue: issue.id, ...body.fields });
        for (const [field, to] of Object.entries(body.fields)) w.log.push({ issue: issue.id, field, to });
        return reply(204);
      }
      if (rest === '/notify') {
        // Jira takes only the old permission names here: BROWSE, not BROWSE_PROJECTS.
        if ((body.restrict?.permissions ?? []).some((p) => p.key !== 'BROWSE')) return reply(400, { errorMessages: ['adhoc.notification.error.unknown.permission'] });
        w.mails.push({ issue: issue.id, ...body });
        return reply(204);
      }
      // Someone who may not move tickets is offered no transitions, and is refused one.
      const mayMove = !reader || !w.viewers.includes(reader);
      if (rest === '/transitions' && method === 'GET') return reply(200, { transitions: mayMove ? w.transitions : [] });
      if (rest === '/transitions') {
        const to = w.transitions.find((x) => x.id === body.transition.id);
        if (!mayMove || !to) return reply(400, { errorMessages: ['no'] });
        issue.status = to.to.statusCategory.key;
        w.moves.push({ issue: issue.id, who, transition: body.transition.id });
        return reply(204);
      }
      if (rest.startsWith('/properties/')) {
        const value = issue.properties[rest.slice(12)];
        return value ? reply(200, { key: rest.slice(12), value }) : reply(404, {});
      }
    }
    throw new Error(`The fake Jira does not know ${method} ${path}`);
  }

  w.server = (user) => createServer({
    kvs: w.kvs,
    beginsWith: (start) => start,
    typeId: TYPE,
    app: { appId: 'app', environmentId: 'env' }, // the same made-up ids as TYPE
    text,
    newId: () => `id-${++ids}`,
    now: () => w.time,
    syncScreen: async (project, fields) => { w.synced.push({ project, fields: fields.map((f) => f.id) }); },
    links: async (question) => { w.asked = question; return []; },
    pages: () => ({
      getSite: async () => 'https://site.example',
      getPage: async (id) => (Object.hasOwn(w.pages, id) && !(w.hiddenPages[id] ?? []).includes(user) ? { id, title: `Page ${id}`, adf: copy(w.pages[id]) } : null),
      async getRemoteLinks(issueId) {
        w.calls.push({ who: 'user', method: 'GET', path: `/rest/api/3/issue/${issueId}/remotelink` });
        if (!sees(user, w.issues.get(String(issueId)))) throw new Error('404');
        return copy(w.webLinks[issueId] ?? []);
      },
    }),
    log: (line) => { w.logs.push(line); },
    request: async (who, path, { method, body }) => {
      await pause();
      const sent = body && JSON.parse(body);
      w.calls.push({ who, method, path: path.value });
      const other = await w.intercept?.(who, method, path.value, sent);
      return other ?? jira(user, who, method, path.value, sent);
    },
  });

  /** A call from the ticket panel. Use on = null for the page. */
  w.call = async (user, name, payload = {}, on = '1') => answerCall(w.server(user).calls, name, {
    // The screens send the id of the change they show.
    payload: name === 'answer' ? { changeId: w.kvs.data.get(`waiting:${on ?? payload.issueId}`)?.id, ...payload } : payload,
    context: { accountId: user, extension: { project: { id: '100', key: 'EVT' }, ...(on ? { issue: { id: on } } : {}) } },
  });
  /** The same, but fails the test when the call fails. */
  w.ok = async (...args) => {
    const r = await w.call(...args);
    if (!r.ok) throw new Error(`${args[1]} failed: ${JSON.stringify(r.error)}`);
    return r.data;
  };
  w.code = async (...args) => (await w.call(...args)).error?.code ?? null;
  w.keys = (prefix) => [...w.kvs.data.keys()].filter((k) => k.startsWith(prefix));
  w.config = () => w.kvs.data.get('config:100');
  w.block = (blocker, blocked) => w.links.push({ blocker, blocked });
  return w;
}

export const CONFIG = {
  version: 1,
  fields: [
    { id: 'customfield_1', name: 'Guests', icon: 'user', source: 'ours', type: 'string' },
    { id: 'customfield_2', name: 'Room', icon: 'home', source: 'jira', type: 'string' },
    { id: 'duedate', name: 'Day', icon: 'cal', source: 'jira', type: 'date' },
  ],
  teams: [
    { id: 'catering', name: 'Catering', groupId: 'food', icon: 'food', color: 'orange' },
    { id: 'rooms', name: 'Rooms', groupId: 'rooms', icon: 'chair', color: 'teal' },
    { id: 'nobody', name: 'Nobody', groupId: 'empty', icon: 'user', color: 'blue' },
  ],
  rules: [
    { id: 'r1', field: 'customfield_1', op: 'above', value: '30', needs: ['catering', 'rooms', 'blockers'] },
    { id: 'r2', field: 'customfield_2', op: 'changes', value: '', needs: ['rooms'] },
    { id: 'r3', field: 'customfield_1', op: 'other', value: '', needs: [] },
  ],
  message: '{person} wants to change {field} from {old} to {new} on {ticket}.',
  buttons: { yes: 'Confirm', no: 'Decline' },
};

/** A project with rules and ticket 1: 25 guests in the Garden Room. */
export function ready() {
  const w = world();
  w.kvs.data.set('config:100', copy(CONFIG));
  w.addIssue('1', { customfield_1: '25', customfield_2: 'Garden Room' });
  w.guests = () => w.issues.get('1').fields.customfield_1;
  w.ask = (value = '36', payload = {}) => w.ok('ann', 'propose', { next: { customfield_1: value }, reason: 'Two more tables', ...payload });
  return w;
}
