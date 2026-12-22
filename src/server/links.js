// Linked pages finder. Looks only at what is linked to the ticket, never searches the site.
// Everything is read as the user, so nobody learns about a page they cannot open.
//
// The injected `api` has four small async methods (forgeApi() below is the real one):
//   getIssue(idOrKey)  -> { id, key, title, url, adf } | null   adf = description (ADF object) or null
//   getRemoteLinks(issueId) -> [{ url, title }]                 Jira "web links", Confluence pages among them
//   getLinkedIssues(issueId) -> [{ id, key }]                   tickets joined by an issue link
//   getPage(pageId)    -> { id, title, adf } | null             null when missing or the user may not open it
// Any method may throw. One failed item never breaks the others.
import { asUser, route } from '@forge/api';

export const MAX_ITEMS = 20;
const BATCH = 5;
const QUOTE_MAX = 80;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ---- matching the typed value --------------------------------------------------------------

/**
 * Finds the value as a whole word or number. 25 matches "25 guests" and "25." but not
 * 125, 2025, 2.5, 2.25, 25.5 or 25,000. Returns { index, length } or null.
 * Text is compared case-insensitively. A missed match is the risky side, so edges stay loose.
 */
export function findValue(text, value) {
  const v = squash(value);
  if (!v) return null;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?<!\\d[.,])${esc(v).replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}_])(?![.,]\\d)`, 'iu');
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length } : null;
}

/** The short sentence around a match, at most 80 characters. */
export function quoteAround(text, index, length) {
  const t = text;
  let from = 0;
  let to = t.length;
  for (const m of t.matchAll(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g)) {
    if (m.index <= index && index < m.index + m[0].length) {
      from = m.index;
      to = m.index + m[0].length;
      break;
    }
  }
  const lead = t.slice(from, to).length - t.slice(from, to).trimStart().length;
  from += lead;
  const s = t.slice(from, to).trim();
  if (s.length <= QUOTE_MAX) return s;
  const at = index - from;
  const size = QUOTE_MAX - 2;
  let a = Math.max(0, Math.min(at - Math.floor((size - length) / 2), s.length - size));
  let b = Math.min(s.length, a + size);
  if (a > 0) while (a < at && s[a - 1] !== ' ') a += 1;
  if (b < s.length) while (b > at + length && s[b] !== ' ') b -= 1;
  const cut = `${a > 0 ? '…' : ''}${s.slice(a, b).trim()}${b < s.length ? '…' : ''}`;
  return cut.length <= QUOTE_MAX ? cut : cut.slice(0, QUOTE_MAX - 1) + '…';
}

// ---- headings and anchors ------------------------------------------------------------------

/**
 * Confluence heading anchor. Known from Atlassian help: spaces become hyphens and case is kept.
 * How other characters are escaped is not documented (colons are a known failure), so any
 * heading with more than letters, digits, single spaces and inner hyphens gets no anchor.
 * A heading that appears twice on the page also gets none, because the second one is renamed.
 */
export function anchorFor(heading, allHeadings = []) {
  const h = String(heading ?? '');
  const word = '[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*';
  if (!new RegExp(`^${word}(?: ${word})*$`).test(h)) return null;
  if (allHeadings.filter((x) => x === h).length > 1) return null;
  return h.replace(/ /g, '-');
}

const pageUrl = (url) => String(url).split('#')[0];
const withAnchor = (url, heading, all) => {
  const a = anchorFor(heading, all);
  return a ? `${pageUrl(url)}#${a}` : pageUrl(url);
};

// ---- reading a page (Atlassian Document Format) --------------------------------------------

const FLAT = new Set(['paragraph', 'heading', 'codeBlock']);
const EXTENSIONS = new Set(['extension', 'bodiedExtension', 'inlineExtension']);

function textOf(n) {
  if (!n) return '';
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return ' ';
  if (n.type === 'mention' || n.type === 'status') return n.attrs?.text ?? '';
  const parts = (n.content ?? []).map(textOf);
  return FLAT.has(n.type) ? parts.join('') : parts.join(' ');
}

function params(obj, out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const name = k.toLowerCase();
    if (typeof v === 'string' || typeof v === 'number') out[name] = String(v);
    else if (v && typeof v === 'object' && typeof v.value !== 'object' && 'value' in v) out[name] = String(v.value);
    else if (v && typeof v === 'object') params(v, out);
  }
  return out;
}

/**
 * A Jira table that lists exactly this ticket: { columns }, or null.
 * Smart links do not count. They show the ticket's title and status, not our watched details,
 * and wrongly saying "updates by itself" is the worst mistake this list can make.
 */
function liveFor(node, key) {
  const k = esc(key);
  if (!EXTENSIONS.has(node.type)) return null;
  const a = node.attrs ?? {};
  if (!/jira/i.test(`${a.extensionType ?? ''} ${a.extensionKey ?? ''}`)) return null;
  const p = params(a.parameters);
  const single = new RegExp(`^${k}$`, 'i').test((p.key ?? '').trim());
  const jql = new RegExp(`^(?:issuekey|key|issue|id)\\s*(?:=|in)\\s*\\(?\\s*${k}\\s*\\)?$`, 'i').test((p.jqlquery ?? p.jql ?? '').trim());
  if (!single && !jql) return null;
  return { columns: `${p.columns ?? ''},${p.columnids ?? ''}`.split(/[;,]/).map((c) => c.trim().toLowerCase()).filter(Boolean) };
}

/** Reads a page into { blocks: [{text, heading}], live: [{heading, columns}], headings: [text] }. */
export function readPage(adf, key) {
  const blocks = [];
  const live = [];
  const headings = [];
  let heading = null;
  const scan = (n) => {
    const l = n && liveFor(n, key);
    if (l) live.push({ ...l, heading });
    for (const c of n?.content ?? []) scan(c);
  };
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'heading') {
      heading = squash(textOf(n));
      headings.push(heading);
      blocks.push({ text: heading, heading });
      scan(n);
      return;
    }
    if (n.type === 'tableRow') {
      const text = squash((n.content ?? []).map((c) => squash(textOf(c))).filter(Boolean).join(' | '));
      if (text) blocks.push({ text, heading });
      scan(n);
      return;
    }
    if (FLAT.has(n.type)) {
      const text = squash(textOf(n));
      if (text) blocks.push({ text, heading });
      scan(n);
      return;
    }
    const l = liveFor(n, key);
    if (l) live.push({ ...l, heading });
    for (const c of n.content ?? []) walk(c);
  };
  walk(adf);
  return { blocks, live, headings };
}

// ---- deciding per candidate ----------------------------------------------------------------

function nameNear(text, field) {
  const name = squash(field.name);
  return name ? new RegExp(`(?<![\\p{L}\\p{N}_])${esc(name)}(?![\\p{L}\\p{N}_])`, 'iu').test(text) : false;
}

/** First typed match, preferring a block that also names the field. */
function typedMatch(blocks, field, value) {
  let first = null;
  for (const b of blocks) {
    const m = findValue(b.text, value);
    if (!m) continue;
    const hit = { block: b, m };
    if (nameNear(b.text, field)) return hit;
    first ??= hit;
  }
  return first;
}

// Only a column that names the detail proves the page shows it.
const showsField = (live, field) => live.columns.includes(squash(field.name).toLowerCase()) || live.columns.includes(field.id.toLowerCase());

/** LinkItems for one page or ticket. `read` is { blocks, live, headings }. */
function itemsFor({ kind, title, url, read, isPage }, fields, values) {
  const items = [];
  for (const field of fields) {
    const value = squash(values[field.id]);
    if (!value) continue;
    const typed = typedMatch(read.blocks, field, value);
    if (typed) {
      const heading = isPage ? typed.block.heading : null;
      items.push({
        kind, title, heading, field: field.id, auto: false,
        url: isPage && heading ? withAnchor(url, heading, read.headings) : pageUrl(url),
        quote: quoteAround(typed.block.text, typed.m.index, typed.m.length),
      });
      continue;
    }
    const spot = isPage ? read.live.find((l) => showsField(l, field)) : null;
    if (spot) {
      items.push({
        kind, title, heading: spot.heading, field: field.id, auto: true, quote: null,
        url: spot.heading ? withAnchor(url, spot.heading, read.headings) : pageUrl(url),
      });
    }
  }
  return items;
}

export const pageIdOf = (url) => /\/pages\/(\d+)(?:[/?#]|$)/.exec(url)?.[1] ?? /[?&]pageId=(\d+)/.exec(url)?.[1] ?? null;

export function isOn(site, url) {
  try {
    return new URL(url).origin === new URL(site).origin;
  } catch {
    return false;
  }
}

async function inBatches(list, work) {
  const out = [];
  for (let i = 0; i < list.length; i += BATCH) {
    const done = await Promise.allSettled(list.slice(i, i + BATCH).map(work));
    for (const d of done) out.push(d.status === 'fulfilled' ? d.value : []);
  }
  return out;
}

/**
 * LinkItem[] for pages and tickets linked to this ticket.
 * values: { fieldId: current value }. fields: [{ id, name }].
 */
export async function findLinks({ api, issueId, values, fields }) {
  const own = await api.getIssue(issueId).catch(() => null);
  if (!own || !fields?.length) return [];
  const [site, remote, linked] = await Promise.all([
    api.getSite().catch(() => ''),
    api.getRemoteLinks(issueId).catch(() => []),
    api.getLinkedIssues(issueId).catch(() => []),
  ]);

  const pages = new Map();
  for (const r of remote ?? []) {
    // Only this site's own pages: a link to anywhere else could borrow the number of a real page.
    const id = r?.url && isOn(site, r.url) ? pageIdOf(r.url) : null;
    if (id && !pages.has(id)) pages.set(id, r);
  }
  const tickets = new Map();
  for (const t of linked ?? []) if (t?.id && String(t.id) !== String(own.id) && !tickets.has(String(t.id))) tickets.set(String(t.id), t);

  const jobs = [
    ...[...pages].map(([id, r]) => ({ page: true, id, link: r })),
    ...[...tickets.values()].map((t) => ({ page: false, id: t.id })),
  ].slice(0, MAX_ITEMS);

  const results = await inBatches(jobs, async (job) => {
    if (job.page) {
      const page = await api.getPage(job.id);
      if (!page) return []; // not found or the user cannot open it: say nothing
      const read = readPage(page.adf, own.key);
      const base = { kind: 'page', title: page.title || job.link.title || '', url: job.link.url, read, isPage: true };
      const items = itemsFor(base, fields, values);
      // Linked, but nothing can be shown: still worth a manual look.
      return items.length ? items : [{ kind: 'page', title: base.title, url: pageUrl(base.url), heading: null, quote: null, auto: false, field: fields[0].id }];
    }
    const t = await api.getIssue(job.id);
    if (!t) return [];
    const read = readPage(t.adf, own.key);
    read.blocks.unshift({ text: squash(t.title), heading: null });
    return itemsFor({ kind: 'issue', title: `${t.key} ${t.title}`.trim(), url: t.url, read, isPage: false }, fields, values);
  });
  return results.flat().slice(0, MAX_ITEMS);
}

// ---- the real api, on @forge/api, always as the user ---------------------------------------

/**
 * Scopes: read:jira-work, read:page:confluence. Confluence needs the app to be connected to Confluence.
 * Create one per request. The site address is read once and kept.
 */
export function forgeApi() {
  const json = { headers: { Accept: 'application/json' } };
  const jira = async (path) => {
    const res = await asUser().requestJira(path, json);
    if (!res.ok) return null;
    return res.json();
  };
  let site;
  const siteUrl = () => (site ??= jira(route`/rest/api/3/serverInfo`).then((i) => String(i?.baseUrl ?? '').replace(/\/+$/, '')));
  const issue = async (idOrKey) => {
    const i = await jira(route`/rest/api/3/issue/${idOrKey}?fields=summary,description`);
    if (!i?.key) return null;
    return { id: i.id, key: i.key, title: i.fields?.summary ?? '', url: `${await siteUrl()}/browse/${i.key}`, adf: i.fields?.description ?? null };
  };
  return {
    getSite: siteUrl,
    getIssue: issue,
    async getRemoteLinks(issueId) {
      const list = await jira(route`/rest/api/3/issue/${issueId}/remotelink`);
      return (Array.isArray(list) ? list : []).map((l) => ({ url: l.object?.url, title: l.object?.title ?? '' }));
    },
    async getLinkedIssues(issueId) {
      const i = await jira(route`/rest/api/3/issue/${issueId}?fields=issuelinks`);
      return (i?.fields?.issuelinks ?? []).map((l) => l.inwardIssue ?? l.outwardIssue).filter((x) => x?.id).map((x) => ({ id: x.id, key: x.key }));
    },
    async getPage(pageId) {
      const res = await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`, json);
      if (!res.ok) return null;
      const p = await res.json();
      if (p.status && p.status !== 'current') return null;
      let adf = null;
      try {
        adf = JSON.parse(p.body?.atlas_doc_format?.value ?? 'null');
      } catch {} // unreadable body: the page is still linked, so it is listed as a manual check
      return { id: p.id, title: p.title ?? '', adf };
    },
  };
}
