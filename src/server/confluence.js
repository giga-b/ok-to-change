// The Confluence side: which watched tickets a page is connected to, and what waits on them. It only reads.
// Every ticket is opened as the viewing user, the same way the ticket panel opens it, so nobody sees a ticket they cannot open.
//
// pages() gives, as the user (links.js forgeApi is the real one):
//   getSite() -> site address, getPage(pageId) -> { id, title, adf } | null, getRemoteLinks(issueId) -> [{ url, title }]
import { ASKER, BLOCKERS } from '../engine/engine.js';
import { AppError, fail } from './jira.js';
import { isOn, pageIdOf } from './links.js';

export const MAX_TICKETS = 10;
const MAX_LOOK = 30; // most tickets opened for one list, counting the ones the person cannot see
const MAX_LINKED = 50; // most tracked tickets whose web links are checked for this page
const BATCH = 5;

const TICKET = /^[A-Z][A-Z0-9_]{0,19}-[1-9]\d{0,19}$/;
const PROJECT = /^[A-Z][A-Z0-9_]{0,19}$/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Ticket keys of these projects found in a page body (ADF), in page order, once each.
 * Text, smart links, link marks and Jira macro settings all count. A web address counts only when it is on this site,
 * so a link to another site's EVT-12 is not read as ours. Keys are upper case in Jira, so evt-12 is not a key.
 */
export function keysIn(adf, projectKeys, site) {
  const wanted = projectKeys.filter((k) => PROJECT.test(k));
  if (!adf || !wanted.length) return [];
  const re = new RegExp(`(?<![A-Za-z0-9_-])(?:${wanted.map(esc).join('|')})-[1-9]\\d{0,19}(?![A-Za-z0-9_]|-\\d)`, 'g');
  const found = new Set();
  const scan = (s) => {
    const clean = s.replace(/https?:\/\/[^\s"'<>]+/g, (url) => (isOn(site, url) ? url : ' '));
    for (const m of clean.matchAll(re)) found.add(m[0]);
  };
  const walk = (v) => {
    if (typeof v === 'string') scan(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(adf);
  return [...found];
}

const unique = (list) => [...new Set(list.map(String))];

async function inBatches(list, work) {
  const out = [];
  for (let i = 0; i < list.length; i += BATCH) out.push(...(await Promise.all(list.slice(i, i + BATCH).map(work))));
  return out;
}

export function createConfluence({ store, jira, changes, text, pages }) {
  /** Projects where the app is set up and this person can see the project: [{ id, key }]. */
  async function setUp() {
    const configs = (await store.listConfigs()).filter((c) => c.config?.fields?.length);
    // A project in the trash still has its setup saved. findProject gives null for it, with no error in the log.
    const found = await inBatches(configs, (c) => jira.findProject(c.projectId).catch((error) => {
      if (error instanceof AppError) return null;
      throw error;
    }));
    return found.filter(Boolean).map((p) => ({ id: p.id, key: p.key }));
  }

  /** One row, read like the panel reads it. Null when the person cannot open the ticket or its project is not set up. */
  async function row(idOrKey, accountId) {
    let ctx;
    try {
      ctx = await changes.open({ accountId, issueId: idOrKey });
    } catch (error) {
      if (error instanceof AppError) return null;
      throw error; // Forge's "allow access" prompt among them
    }
    if (!ctx.config.fields.length) return null;
    const view = await changes.getTicket(ctx, { act: false });
    const fieldName = (id) => view.config.fields.find((f) => f.id === id)?.name ?? id;
    const teamName = (id) => view.config.teams.find((t) => t.id === id)?.name ?? id;
    const named = (list) => list.map((c) => ({ field: fieldName(c.field), from: c.from ?? '', to: c.to ?? '' }));
    // Only blockers this person can see are named, as on the Overview page.
    const blockers = view.blockers.filter((b) => !b.done).map((b) => b.key).join(', ');
    const label = (id) => ({ id, label: id === BLOCKERS ? blockers : id === ASKER ? text('server.asker') : teamName(id) });
    const head = { id: view.issue.id, key: view.issue.key, summary: view.issue.summary, url: view.issue.url };
    if (view.waiting) return { ...head, state: 'waiting', changes: named(view.waiting.changes), left: view.waiting.left.map(label) };
    if (view.outside) return { ...head, state: 'outside', changes: named(view.outside.changes), left: [] };
    if (view.declined) return { ...head, state: 'declined', changes: named(view.declined.changes), left: [label(view.declined.team)] };
    return { ...head, state: 'clear', changes: [], left: [] };
  }

  /** Rows for these tickets, in order, without repeats, at most 10 the person can see. */
  async function rowsFor(candidates, accountId) {
    const list = unique(candidates).slice(0, MAX_LOOK);
    const rows = [];
    const seen = new Set();
    for (let i = 0; i < list.length && rows.length < MAX_TICKETS; i += BATCH) {
      for (const r of await Promise.all(list.slice(i, i + BATCH).map((c) => row(c, accountId)))) {
        if (!r || seen.has(r.id) || rows.length >= MAX_TICKETS) continue;
        seen.add(r.id);
        rows.push(r);
      }
    }
    return { rows, waiting: rows.filter((r) => r.state === 'waiting').length };
  }

  /**
   * Tracked tickets with a web link to this page. Jira cannot search web links, so only tickets with an open item
   * (a waiting or declined change) are checked. A ticket with nothing open adds nothing to the status anyway.
   */
  async function linkedTo(api, pageId, projects, site) {
    const open = (await Promise.all(projects.map((p) => store.listOpen(p.id)))).flat();
    const ids = unique(open.map((r) => r.issueId)).slice(0, MAX_LINKED);
    const hits = await inBatches(ids, async (id) => {
      const links = await api.getRemoteLinks(id).catch(() => []);
      return (links ?? []).some((l) => l?.url && isOn(site, l.url) && pageIdOf(l.url) === pageId) ? id : null;
    });
    return hits.filter(Boolean);
  }

  /** The byline: tickets that link to this page, then tickets the page names. */
  async function forPage({ accountId, pageId }) {
    if (!accountId) fail('no-permission');
    const id = String(pageId ?? '');
    if (!/^\d{1,20}$/.test(id)) fail('not-found');
    const api = pages();
    const [page, projects, site] = await Promise.all([api.getPage(id), setUp(), api.getSite().catch(() => '')]);
    if (!page) fail('not-found'); // missing, or the person cannot open it
    if (!projects.length) return { rows: [], waiting: 0 };
    const linked = await linkedTo(api, id, projects, site);
    return rowsFor([...linked, ...keysIn(page.adf, projects.map((p) => p.key), site)], accountId);
  }

  /** The macro: one ticket key, or a project key for what is open in that project, newest first. */
  async function forTarget({ accountId, target }) {
    if (!accountId) fail('no-permission');
    const typed = String(target ?? '').trim().toUpperCase();
    if (TICKET.test(typed)) {
      const list = await rowsFor([typed], accountId);
      if (!list.rows.length) fail('not-found');
      return list;
    }
    if (!PROJECT.test(typed)) fail('not-found');
    const project = await jira.getProject(typed, 'user'); // fails when the person cannot see it
    const config = await store.getConfig(project.id);
    if (!config?.fields?.length) fail('not-found');
    const at = (r) => Date.parse((r.waiting ?? r.declined)?.at ?? '') || 0;
    const open = (await store.listOpen(project.id)).sort((a, b) => at(b) - at(a));
    return rowsFor(open.map((r) => r.issueId), accountId);
  }

  return { forPage, forTarget };
}
