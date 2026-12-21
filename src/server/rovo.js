// Two read-only Rovo actions. They never write anything.
//   what-if-change: what would happen if <field> became <value> on <ticket>
//   whats-waiting:  what is waiting on <ticket or project>
// They reuse the engine and take injected services (the Lead connects them to the real server code):
//   getTicketView({ accountId, issueKey }) -> TicketView, as the user. Throws or returns { ok:false, error:{code} } on failure.
//   getOverview({ accountId, projectKey }) -> { rows: OverviewRow[] } (or wrapped as { ok:true, data }), as the user.
// The person is read from the Forge context only. Anything the model passes in is data, never trusted for who is asking.
import { propose } from '../engine/engine.js';
import messages from '../../locales/parts/en/rovo.json' with { type: 'json' };

const MAX_ROWS = 10;
const MAX_REASON = 200;
const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const PROJECT = /^[A-Z][A-Z0-9_]*$/;

/** Plain-English text from locales/parts/en/rovo.json. Values use {name} placeholders. */
export function say(path, params = {}) {
  const text = path.split('.').reduce((o, k) => o?.[k], messages.rovo);
  if (typeof text !== 'string') throw new Error(`Missing text: rovo.${path}`);
  return text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
}

export const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${say('and')} ${items.at(-1)}`);
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

const fail = (code, params) => ({ outcome: 'error', code, summary: say(`error.${code}`, params), changed: false });

/** Accepts a plain value or the { ok, data } envelope the resolvers use. Returns { data } or { code }. */
function unwrap(result) {
  if (result && result.ok === false) return { code: result.error?.code ?? 'failed' };
  if (!result) return { code: 'notFound' };
  return { data: result.ok === true && 'data' in result ? result.data : result };
}

async function read(call, target) {
  try {
    const out = unwrap(await call());
    if (out.data) return out;
    return { error: fail(out.code === 'no-permission' ? 'noPermission' : out.code === 'not-found' ? 'notFound' : 'failed', { target }) };
  } catch (e) {
    const code = e?.code ?? e?.error?.code;
    return { error: fail(code === 'no-permission' ? 'noPermission' : code === 'not-found' ? 'notFound' : 'failed', { target }) };
  }
}

export const accountOf = (context) => context?.principal?.accountId ?? context?.accountId ?? null;

const fieldName = (view, id) => view.config.fields.find((f) => f.id === id)?.name ?? id;
const teamName = (view, id) => (id === 'asker' ? say('asker') : view.config.teams.find((t) => t.id === id)?.name ?? id);
const changeText = (view, c) => say('change', { field: fieldName(view, c.field), from: c.from || '-', to: c.to || '-' });
const openBlockers = (view) => (view.blockers ?? []).filter((b) => !b.done).map((b) => b.key);

function reasonText(view, r) {
  return say(`reason.${r.op}`, { field: fieldName(view, r.field), value: r.value });
}

/** Names of who is still needed, from ids such as a team id or "blockers". */
function whoText(view, ids) {
  const blockers = openBlockers(view);
  return list(ids.map((id) => (id === 'blockers' ? (blockers.length ? say('blockers', { keys: blockers.join(', ') }) : say('blockersOnly')) : teamName(view, id))));
}

/** The ticket key from the model's input, or from the page the person is looking at. */
const keyFrom = (input, context) => text(input).toUpperCase() || text(context?.jira?.issueKey).toUpperCase();

export function createRovoActions(services) {
  async function whatIf(payload = {}, context = {}) {
    const accountId = accountOf(context);
    if (!accountId) return fail('noUser');
    const issueKey = keyFrom(payload.issueKey ?? payload.context?.jira?.issueKey, context);
    if (!KEY.test(issueKey)) return fail('badTicket');

    const got = await read(() => services.getTicketView({ accountId, issueKey }), issueKey);
    if (got.error) return got.error;
    const view = got.data;

    const wanted = text(payload.field).toLowerCase();
    const field = view.config.fields.find((f) => f.id.toLowerCase() === wanted || f.name.trim().toLowerCase() === wanted);
    if (!field) {
      const names = view.config.fields.map((f) => f.name);
      return names.length ? fail('unknownField', { field: text(payload.field), fields: list(names) }) : fail('noFields');
    }

    const value = text(payload.value);
    const now = view.values ?? {};
    const base = { ticket: issueKey, field: field.name, from: text(now[field.id]) || '-', value };
    const next = say('whatIf.next', { ticket: issueKey });

    if (view.waiting) return { outcome: 'busy', ticket: issueKey, changed: false, summary: say('whatIf.busy', base), next };

    const hasBlockers = view.isBlocked ?? openBlockers(view).length > 0;
    const result = propose({ rules: view.config.rules, now, next: { ...now, [field.id]: value }, by: null, hasBlockers });

    if (result.kind === 'same') return { outcome: 'same', ticket: issueKey, changed: false, summary: say('whatIf.same', base) };
    if (result.kind === 'invalid') {
      return { ...fail(result.problems[0].code === 'empty' ? 'empty' : 'number', { field: field.name }), ticket: issueKey };
    }
    if (result.kind === 'save') return { outcome: 'saves', ticket: issueKey, changed: false, who: [], summary: say('whatIf.saves', base), next };

    const needs = result.change.needs;
    const ids = Object.keys(needs);
    return {
      outcome: 'waits',
      ticket: issueKey,
      changed: false,
      who: ids.map((id) => ({
        who: id === 'blockers' ? say('blockersOnly') : teamName(view, id),
        why: list(needs[id].map((r) => reasonText(view, r))),
      })),
      blockers: ids.includes('blockers') ? openBlockers(view) : [],
      summary: say('whatIf.waits', { ...base, who: whoText(view, ids) }),
      next,
    };
  }

  function ticketAnswer(view, issueKey) {
    const { waiting, declined, outside } = view;
    if (waiting) {
      const changes = list(waiting.changes.map((c) => changeText(view, c)));
      const who = whoText(view, waiting.left);
      return {
        outcome: 'waiting', ticket: issueKey, changed: false,
        waiting: { changes, waitingFor: who, askedBy: waiting.by?.name ?? '' },
        summary: say('waiting.ticket', { ticket: issueKey, changes, who, by: waiting.by?.name ?? '' }),
        next: say('waiting.next'),
      };
    }
    if (declined) {
      const changes = list(declined.changes.map((c) => changeText(view, c)));
      return {
        outcome: 'declined', ticket: issueKey, changed: false,
        summary: say('waiting.declined', { ticket: issueKey, team: teamName(view, declined.team), changes, reason: clip(declined.reason, MAX_REASON) }),
      };
    }
    if (outside) {
      return { outcome: 'outside', ticket: issueKey, changed: false, summary: say('waiting.outside', { ticket: issueKey, by: outside.person?.name ?? '' }) };
    }
    return { outcome: 'none', ticket: issueKey, changed: false, summary: say('waiting.none', { ticket: issueKey }) };
  }

  async function projectAnswer(accountId, projectKey) {
    const got = await read(() => services.getOverview({ accountId, projectKey }), projectKey);
    if (got.error) return got.error;
    const rows = got.data.rows ?? [];
    if (!rows.length) return { outcome: 'none', project: projectKey, changed: false, count: 0, summary: say('waiting.noneProject', { project: projectKey }) };
    const shown = rows.slice(0, MAX_ROWS).map((r) => {
      const changes = list(r.changes.map((c) => say('change', { field: c.field, from: c.from || '-', to: c.to || '-' })));
      const who = list((r.left ?? []).map((l) => l.label));
      return {
        ticket: r.issue.key, state: r.state, changes, waitingFor: who,
        line: r.state === 'declined' ? say('waiting.rowDeclined', { ticket: r.issue.key, changes }) : say('waiting.row', { ticket: r.issue.key, changes, who }),
      };
    });
    const more = rows.length - shown.length;
    return {
      outcome: 'waiting', project: projectKey, changed: false, count: rows.length, rows: shown,
      summary: say('waiting.project', { count: rows.length, project: projectKey, verb: say(rows.length === 1 ? 'waiting.verbOne' : 'waiting.verbMany') })
        + (more > 0 ? ` ${say('waiting.more', { count: more })}` : ''),
      next: say('waiting.next'),
    };
  }

  async function whatsWaiting(payload = {}, context = {}) {
    const accountId = accountOf(context);
    if (!accountId) return fail('noUser');
    const target = text(payload.target).toUpperCase()
      || text(payload.context?.jira?.issueKey ?? context?.jira?.issueKey).toUpperCase()
      || text(payload.context?.jira?.projectKey ?? context?.jira?.projectKey).toUpperCase();
    if (KEY.test(target)) {
      const got = await read(() => services.getTicketView({ accountId, issueKey: target }), target);
      return got.error ?? ticketAnswer(got.data, target);
    }
    if (PROJECT.test(target)) return projectAnswer(accountId, target);
    return fail('badTarget');
  }

  return { whatIf, whatsWaiting };
}
