// Two read-only Rovo actions. They never change a ticket or the setup. A what-if that could go ahead leaves a short
// note (noteWhatIf), so propose-change knows the person was shown who would be asked.
//   what-if-change: what would happen if <field> became <value> on <ticket>
//   whats-waiting:  what is waiting on <ticket or project>
// They reuse the engine and take injected services (the Lead connects them to the real server code):
//   getTicketView({ accountId, issueKey }) -> TicketView, as the user. Throws or returns { ok:false, error:{code} } on failure.
//   getOverview({ accountId, projectKey }) -> { rows: OverviewRow[] } (or wrapped as { ok:true, data }), as the user.
// The person is read from the Forge context only. Anything the model passes in is data, never trusted for who is asking.
import { conditionWords, conditionsOf, propose } from '../engine/engine.js';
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

/** A value as the replies show it: "empty" when there is none, as the panel and Confluence say. */
export const valueText = (v) => (v === null || v === undefined || String(v).trim() === '' ? say('empty') : v);

export const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${say('and')} ${items.at(-1)}`);
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * A reply that is easy to scan: one bold status line with one emoji, then one bullet per labelled fact.
 * rows: [label, value] pairs (labels from rovo.label) or ready-made lines. Empty values are left out.
 */
export function card(status, params, rows = []) {
  const lines = rows
    .filter((r) => typeof r === 'string' || (r && r[1] !== undefined && r[1] !== null && String(r[1]).trim() !== ''))
    .map((r) => (typeof r === 'string' ? r : `- **${say(`label.${r[0]}`)}:** ${r[1]}`));
  return [say(`status.${status}`, params), ...lines].join('\n');
}

/** A bullet for one ticket in a list: "- **EVT-1:** text". */
export const item = (key, line) => `- **${key}:** ${line}`;

/** "2 teams and blocking tickets", from needed ids. Teams are counted; the person asking and blockers are named. */
export function waitCount(ids) {
  const teams = ids.filter((id) => id !== 'asker' && id !== 'blockers').length;
  const parts = [];
  if (teams) parts.push(teams === 1 ? say('count.teamOne') : say('count.teams', { count: teams }));
  if (ids.includes('asker')) parts.push(say('asker'));
  if (ids.includes('blockers')) parts.push(say('count.blockers'));
  return parts.length ? list(parts) : say('count.none');
}

const QUESTIONS = ['badTicket', 'badTarget', 'unknownField', 'whichField', 'empty', 'number', 'choice'];
const fail = (code, params = {}) => ({
  outcome: 'error', code, changed: false,
  summary: card(code === 'failed' ? 'error' : QUESTIONS.includes(code) ? 'question' : 'stopped', {}, [['why', say(`error.${code}`, params)], ['choices', params.fields]]),
});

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
/** The person asking, by name when it is known: "Ann Asker (who asked)". Lower case mid-sentence otherwise. */
export const askerText = (name) => (name ? say('askerNamed', { name }) : say('asker'));
/** A team's name. asker: the words for the person asking here, such as "you" in a what-if. */
const teamName = (view, id, asker = say('asker')) => (id === 'asker' ? asker : view.config.teams.find((t) => t.id === id)?.name ?? id);
/** Who a row of the Overview waits for. The page says "The person asking"; mid-sentence it is lower case, or a name. */
export const leftText = (row) => list((row.left ?? []).map((l) => (l.id === 'asker' ? askerText(row.by?.name) : l.label)));
const changeText = (view, c) => say('change', { field: fieldName(view, c.field), from: valueText(c.from), to: valueText(c.to) });
export const DEFAULT_BUTTONS = { yes: say('buttons.yes'), no: say('buttons.no') };
/** The project's own yes and no words, as set on the Rules page. */
export const buttonsOf = (view) => ({ yes: view?.config?.buttons?.yes || DEFAULT_BUTTONS.yes, no: view?.config?.buttons?.no || DEFAULT_BUTTONS.no });
const openBlockers = (view) => (view.blockers ?? []).filter((b) => !b.done).map((b) => b.key);

/**
 * A rule or a reason in words. One condition: "Guests goes above 30". Several: "Guests is above 30 and Room is Hall A",
 * or with mixed joins "Guests is above 30, or Start is below 12 and Room is Hall A" (and binds tighter than or).
 * nameOf(fieldId) gives the detail's name.
 */
export function whenText(r, nameOf) {
  const conds = r.more?.length && r.op !== 'other' ? conditionsOf(r) : [r];
  if (conds.length === 1) return say(`reason.${r.op}`, { field: nameOf(r.field), value: r.value });
  return conditionWords(r, (c) => say(`cond.${c.op}`, { field: nameOf(c.field), value: c.value }), say('join.and'), say('join.or'));
}

function reasonText(view, r) {
  return whenText(r, (id) => fieldName(view, id));
}

/** Names of who is still needed, from ids such as a team id or "blockers". */
function whoText(view, ids) {
  const blockers = openBlockers(view);
  const asker = askerText(view.waiting?.by?.name);
  return list(ids.map((id) => (id === 'blockers' ? (blockers.length ? say('blockers', { keys: blockers.join(', ') }) : say('blockersOnly')) : teamName(view, id, asker))));
}

/** "EVT-8 keeps the old value until everyone listed confirms", said so it fits who it waits for. */
export function keepsOldText(ticket, ids) {
  const people = ids.some((id) => id !== 'blockers');
  const blockers = ids.includes('blockers');
  return say(people && blockers ? 'next.keepsOldBoth' : blockers ? 'next.keepsOldBlockers' : 'next.keepsOld', { ticket });
}

/** The card for a ticket that already has a change waiting: nothing new can be asked until it ends. */
export function busyCard(view, ticket) {
  const w = view.waiting;
  return card('stopped', {}, [
    ['ticket', ticket],
    ['why', say('whatIf.busy', { ticket })],
    ['waiting', list(w.changes.map((c) => changeText(view, c)))],
    ['waitsFor', whoText(view, w.left ?? [])],
    ['askedBy', w.by?.name ?? ''],
    ['next', say('next.busy')],
  ]);
}

/** The ticket key from the model's input, or from the page the person is looking at. */
/**
 * The watched detail a person means, by id or name: { field } or { fields } when it is unclear (several, or none).
 * Two details can share a name, such as a project's own Guests and a template's Guests. Then the one a rule really
 * looks at wins (not only "any other change"), then the one with a value on this ticket. Otherwise the person picks.
 */
export function watchedField(config, wanted, values = {}) {
  const w = text(wanted).toLowerCase();
  if (!w) return { fields: [] };
  const byId = config.fields.find((f) => f.id.toLowerCase() === w);
  if (byId) return { field: byId };
  let found = config.fields.filter((f) => f.name.trim().toLowerCase() === w);
  const narrow = (keep) => {
    const kept = found.filter(keep);
    if (kept.length) found = kept;
  };
  if (found.length > 1) narrow((f) => config.rules.some((r) => r.op !== 'other' && r.needs.length && conditionsOf(r).some((c) => c.field === f.id)));
  if (found.length > 1) narrow((f) => text(values[f.id]) !== '');
  if (found.length > 1) console.log(`Watched details with the same name: ${found.map((f) => f.id).join(', ')}`);
  return found.length === 1 ? { field: found[0] } : { fields: found };
}

/** A name as the person said it, without quotes round it. */
const unquote = (v) => text(v).replace(/^["'\u201c\u2018](.*)["'\u201d\u2019]$/, '$1').trim();
const keyFrom = (input, context) => text(input).toUpperCase() || text(context?.jira?.issueKey).toUpperCase();

export function createRovoActions(services) {
  async function noteSeen(accountId, view, field, value) {
    if (!services.noteWhatIf || !view.issue?.id) return;
    try {
      await services.noteWhatIf({ accountId, issueId: view.issue.id, field, value });
    } catch (error) {
      console.error(`Noting the what-if on ${view.issue.key} failed: ${error.message}`);
    }
  }

  async function whatIf(payload = {}, context = {}) {
    const accountId = accountOf(context);
    if (!accountId) return fail('noUser');
    // ticket and detail, the names propose-change uses. issueKey and field are the names it had before; both work.
    const issueKey = keyFrom(payload.ticket ?? payload.issueKey ?? payload.context?.jira?.issueKey, context);
    if (!KEY.test(issueKey)) return fail('badTicket');

    const got = await read(() => services.getTicketView({ accountId, issueKey }), issueKey);
    if (got.error) return got.error;
    const view = got.data;

    const said = unquote(payload.detail ?? payload.field);
    const { field, fields: same } = watchedField(view.config, said, view.values);
    if (!field) {
      // Two with one name: list them with their ids, so the answer can name one.
      if (same.length > 1) return fail('whichField', { field: said, fields: list(same.map((f) => `${f.name} (${f.id})`)) });
      const names = view.config.fields.map((f) => f.name);
      // Only the input names, never the values: enough to tell a missing detail from a wrong one.
      console.log(`what-if on ${issueKey}: no watched detail for inputs ${Object.keys(payload).join(', ')}`);
      if (!names.length) return fail('noFields');
      return fail(said ? 'unknownField' : 'whichField', { field: said, fields: list(names) });
    }

    // A detail with a list, such as Priority, takes a name from it. Jira's own spelling is used from here on.
    const names = view.choices?.[field.id];
    const picked = names?.length && text(payload.value) ? names.find((n) => n.toLowerCase() === text(payload.value).toLowerCase()) : text(payload.value);
    if (picked === undefined) return { ...fail('choice', { field: field.name, fields: list(names) }), canAsk: false, ticket: issueKey };
    const value = picked;
    const now = view.values ?? {};
    const base = { ticket: issueKey, field: field.name, from: valueText(text(now[field.id])), value };
    const change = say('change', { field: field.name, from: base.from, to: valueText(value) });

    const hasBlockers = view.isBlocked ?? openBlockers(view).length > 0;
    const result = propose({ rules: view.config.rules, now, next: { ...now, [field.id]: value }, by: null, hasBlockers });
    // Ids and rule shapes only, never values: enough to see which detail was picked and which rules could fire.
    console.log(`what-if on ${issueKey}: picked ${field.id}; details ${view.config.fields.map((f) => f.id).join(', ')}; rules ${view.config.rules
      .map((r) => `${r.id}=${conditionsOf(r).map((c) => `${c.field}:${c.op}`).join('+')}>${r.needs.join('/')}`).join(', ')}; result ${result.kind}${result.change ? ` needs ${Object.keys(result.change.needs).join('/')}` : ''}`);

    // A change already waits: the impact is still shown, but it cannot be asked for yet, so canAsk is false and no
    // note is left for propose-change. Nothing was asked, so the card does not say "Not changed".
    const busy = Boolean(view.waiting);
    const notYet = busy ? say('next.notYet', { ticket: issueKey, change: list(view.waiting.changes.map((c) => changeText(view, c))) }) : '';
    const reply = (outcome, canAsk, extra, status, rows) => ({
      outcome: busy ? 'notYet' : outcome, canAsk: busy ? false : canAsk, ticket: issueKey, changed: false, ...extra, summary: card(busy ? 'impact' : status, {}, rows),
    });

    if (result.kind === 'same') return { outcome: 'same', canAsk: false, ticket: issueKey, changed: false, summary: card('noChange', {}, [['ticket', issueKey], ['change', say('whatIf.same', base)]]) };
    if (result.kind === 'invalid') {
      return { ...fail(result.problems[0].code === 'empty' ? 'empty' : 'number', { field: field.name }), canAsk: false, ticket: issueKey };
    }
    // propose-change asks for this note, so a change is never asked for before its what-if card was shown.
    if (!busy && (result.kind === 'save' || result.kind === 'wait')) await noteSeen(accountId, view, field.id, value);
    if (result.kind === 'save') {
      return reply('saves', true, { who: [] }, 'wouldSave', [['ticket', issueKey], ['change', change], ['waitsFor', say('count.none')], ['next', notYet || say('next.whatIfSaves')]]);
    }

    const needs = result.change.needs;
    const ids = Object.keys(needs);
    // Who will be asked and why. One shared reason is said once; different reasons are said per team.
    const teams = ids.filter((id) => id !== 'blockers');
    const why = (id) => list(needs[id].map((r) => reasonText(view, r)));
    const oneWhy = new Set(teams.map(why)).size === 1;
    // In a what-if the person asking is the one talking, so it says "you".
    const nameOf = (id) => teamName(view, id, say('you'));
    const asked = oneWhy ? list(teams.map(nameOf)) : list(teams.map((id) => `${nameOf(id)} (${why(id)})`));
    const blockers = openBlockers(view);
    return reply('waits', true, {
      who: ids.map((id) => ({
        who: id === 'blockers' ? say('blockersOnly') : nameOf(id),
        why: list(needs[id].map((r) => reasonText(view, r))),
      })),
      blockers: ids.includes('blockers') ? openBlockers(view) : [],
    }, 'before', [
      ['ticket', issueKey],
      ['change', change],
      ['waitsFor', asked],
      ['why', oneWhy ? why(teams[0]) : ''],
      ['blockedBy', ids.includes('blockers') ? (blockers.length ? blockers.join(', ') : say('blockersOnly')) : ''],
      ['next', notYet || say('next.whatIf')],
    ]);
  }

  function ticketAnswer(view, issueKey) {
    const { waiting, declined, outside } = view;
    if (waiting) {
      const changes = list(waiting.changes.map((c) => changeText(view, c)));
      const who = whoText(view, waiting.left);
      return {
        outcome: 'waiting', ticket: issueKey, changed: false,
        waiting: { changes, waitingFor: who, askedBy: waiting.by?.name ?? '' },
        summary: card('waiting', { what: waitCount(waiting.left) }, [
          ['ticket', issueKey], ['change', changes], ['waitsFor', who], ['askedBy', waiting.by?.name ?? ''],
          ['next', say('next.answer', buttonsOf(view))],
        ]),
      };
    }
    if (declined) {
      const changes = list(declined.changes.map((c) => changeText(view, c)));
      return {
        outcome: 'declined', ticket: issueKey, changed: false,
        summary: card('declined', {}, [['ticket', issueKey], ['change', changes], ['declinedBy', teamName(view, declined.team)], ['reason', clip(declined.reason, MAX_REASON) || say('ticket.noReason')]]),
      };
    }
    if (outside) {
      return { outcome: 'outside', ticket: issueKey, changed: false, summary: card('outside', {}, [['ticket', issueKey], ['changedBy', outside.person?.name ?? ''], ['next', say('next.putBack')]]) };
    }
    return { outcome: 'none', ticket: issueKey, changed: false, summary: card('nothingWaiting', {}, [['ticket', issueKey]]) };
  }

  async function projectAnswer(accountId, projectKey) {
    const got = await read(() => services.getOverview({ accountId, projectKey }), projectKey);
    if (got.error) return got.error;
    const rows = got.data.rows ?? [];
    if (!rows.length) return { outcome: 'none', project: projectKey, changed: false, count: 0, summary: card('nothingWaiting', {}, [['project', projectKey]]) };
    const shown = rows.slice(0, MAX_ROWS).map((r) => {
      const changes = list(r.changes.map((c) => say('change', { field: c.field, from: valueText(c.from), to: valueText(c.to) })));
      const who = leftText(r);
      return {
        ticket: r.issue.key, state: r.state, changes, waitingFor: who,
        line: r.state === 'declined' ? say('waiting.rowDeclined', { changes }) : say('waiting.row', { changes, who }),
      };
    });
    const more = rows.length - shown.length;
    return {
      outcome: 'waiting', project: projectKey, changed: false, count: rows.length, rows: shown,
      summary: card('list', { title: say('waiting.project', { count: rows.length, project: projectKey }) }, [
        ...shown.map((r) => item(r.ticket, r.line)),
        ['more', more > 0 ? say('ticket.list.more', { count: more }) : ''],
        ['next', say(more > 0 ? 'next.more' : 'next.pick')],
      ]),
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
