// Rovo actions for the ticket side: lists like the Overview and History pages, and asking for, answering,
// cancelling and finishing. Each one runs the same server path as the ticket panel or the project page, as the
// person asking, so the same checks apply. Each answer is read back from Jira and storage after the work is done.
import { ASKER, BLOCKERS } from '../engine/engine.js';
import * as model from '../ui/page/model.js';
import { AppError } from './jira.js';
import { askerText, busyCard, buttonsOf, card, item, keepsOldText, leftText, list, say, valueText, waitCount, watchedField } from './rovo.js';
import { Refusal, choices, clean, given, norm, pick, projectFrom, refuse } from './rovo-setup.js';

const MAX_ROWS = 10;
const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const HOUR = 3_600_000;
/** How long a what-if lets propose-change go ahead. */
export const WHAT_IF_MINUTES = 10;

// Plain words for each list. Anything else is refused.
const FILTERS = {
  all: ['all', 'everything', 'waiting', 'open', 'overview'],
  'for-me': ['for-me', 'for me', 'waiting for me', 'mine', 'me', 'my answer', 'to answer'],
  'asked-by-me': ['asked-by-me', 'asked by me', 'i asked', 'i asked for', 'my changes', 'my requests'],
  'done-by-me': ['done-by-me', 'done by me', 'i confirmed', 'i answered', 'i completed', 'i confirmed or declined', 'answered by me'],
  history: ['history', 'recent', 'recent history', 'past', 'done'],
  team: ['team', 'waiting for team'],
  person: ['person', 'waiting on person', 'someone'],
};
const YES = ['confirm', 'yes', 'approve', 'accept', 'ok', 'okay'];
const NO = ['decline', 'no', 'reject', 'deny', 'refuse'];

const tr = (key) => `ticket.error.${key}`;
const changeText = (field, from, to) => say('ticket.change', { field, from: valueText(from), to: valueText(to) });

export function filterOf(wanted) {
  const w = norm(wanted) || 'all';
  const found = Object.keys(FILTERS).find((k) => FILTERS[k].includes(w));
  return found ?? refuse('badChoice', { what: say('ticket.what.filter'), name: clean(wanted), choices: list(Object.keys(FILTERS)) });
}

/** "3 hours ago" and the like, from an ISO time. */
export function ago(at, nowMs) {
  const ms = nowMs - Date.parse(at);
  if (!(ms >= 0)) return '';
  const count = (unit) => Math.floor(ms / unit);
  if (ms < 60_000) return say('ticket.age.now');
  if (ms < HOUR) return say(count(60_000) === 1 ? 'ticket.age.minuteOne' : 'ticket.age.minutes', { count: count(60_000) });
  if (ms < 48 * HOUR) return say(count(HOUR) === 1 ? 'ticket.age.hourOne' : 'ticket.age.hours', { count: count(HOUR) });
  return say('ticket.age.days', { count: count(24 * HOUR) });
}

export function createRovoTicket({ changes, jira, store, checkDone, now = Date.now }) {
  /** The ticket key from the chat, or the ticket on screen. */
  function keyOf(payload) {
    const key = clean(payload.ticket).toUpperCase() || clean(payload.context?.jira?.issueKey).toUpperCase();
    if (!KEY.test(key)) refuse(tr('badTicket'));
    return key;
  }

  /** Opens the ticket as the person, the way every panel call starts. A ticket they cannot see is not found. */
  async function openTicket(accountId, key) {
    try {
      return await changes.open({ accountId, issueId: key, real: true });
    } catch (error) {
      if (error instanceof AppError && error.code === 'not-found') refuse(tr('notFound'), { ticket: key });
      if (error instanceof AppError && error.code === 'no-permission') refuse(tr('noPermission'), { ticket: key });
      throw error;
    }
  }

  const nameOf = (config, id) => config.fields.find((f) => f.id === id)?.name ?? id;
  const whoOf = (view, ids) => {
    const open = (view.blockers ?? []).filter((b) => !b.done).map((b) => b.key);
    return list(ids.map((id) => {
      if (id === BLOCKERS) return open.length ? say('blockers', { keys: open.join(', ') }) : say('blockersOnly');
      if (id === ASKER) return askerText(view.waiting?.by?.name ?? view.declined?.by?.name);
      return view.config.teams.find((t) => t.id === id)?.name ?? id;
    }));
  };
  const changesOf = (view, items) => list(items.map((c) => changeText(nameOf(view.config, c.field), c.from, c.to)));

  /** What is true on the ticket now, as a card. Read from the view, never from the input. */
  function stateCard(view) {
    const ticket = view.issue.key;
    if (view.waiting) {
      return card('waiting', { what: waitCount(view.waiting.left) }, [['ticket', ticket], ['change', changesOf(view, view.waiting.changes)], ['waitsFor', whoOf(view, view.waiting.left)]]);
    }
    if (view.declined) return card('declined', {}, [['ticket', ticket], ['change', changesOf(view, view.declined.changes)], ['declinedBy', whoOf(view, [view.declined.team])]]);
    return card('nothingWaiting', {}, [['ticket', ticket]]);
  }

  // ---- lists ------------------------------------------------------------------------------------------

  /** The person named in the chat: someone who asked for a change on the list, or someone Jira finds by name. */
  async function personOf(name, rows, project) {
    const known = new Map();
    for (const r of rows) if (r.by?.accountId) known.set(r.by.accountId, r.by.name);
    let found = [];
    try {
      found = await jira.findPeople(clean(name).slice(0, 100));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
    }
    for (const p of found) if (!known.has(p.accountId)) known.set(p.accountId, p.name);
    const people = [...known].map(([id, n]) => ({ id, name: n }));
    if (!people.length) refuse(tr('noPerson'), { name: clean(name), project });
    return pick(people, name, 'person', project);
  }

  /** Teams the person is in, read as the asker so Jira decides if they may see it. Null when they may not. */
  async function teamsOfPerson(accountId, config) {
    try {
      const groups = await jira.groupsOf(accountId, 'user');
      return config.teams.filter((t) => t.groupId && groups.has(t.groupId)).map((t) => t.id);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return null;
    }
  }

  function openLine(config, r) {
    const items = list(r.changes.map((c) => changeText(nameOf(config, c.field), c.from, c.to)));
    const base = { ticket: r.issue.key, changes: items, by: r.by?.name ?? '', age: ago(r.at, now()) };
    return item(r.issue.key, r.state === 'declined'
      ? say('ticket.row.declined', { ...base, team: leftText(r) })
      : say('ticket.row.waiting', { ...base, who: leftText(r) }));
  }
  function historyLine(r) {
    return item(r.issue.key, say('ticket.row.history', {
      change: changeText(r.change.field, r.change.from, r.change.to), status: say(`ticket.status.${r.status}`), by: r.by?.name ?? '', age: ago(r.at, now()),
    }));
  }

  async function listChanges(payload, { accountId }) {
    const project = await projectFrom(jira, payload);
    const filter = filterOf(payload.filter);
    const history = filter === 'history' || filter === 'done-by-me';
    const config = await changes.getConfig(project.id);
    let rows;
    let label;
    let note = '';
    if (history) {
      const all = (await changes.getHistory({ projectId: project.id })).rows;
      rows = filter === 'history' ? all : all.filter((r) => r.answered.some((p) => p.accountId === accountId) || (r.by?.accountId === accountId && ['saved', 'changed'].includes(r.status)));
      label = say(`ticket.list.${filter}`);
    } else {
      const all = (await changes.getOverview({ accountId, projectId: project.id, act: false })).rows;
      if (filter === 'all') rows = all;
      if (filter === 'for-me') rows = all.filter((r) => model.answerTeams(r).length > 0);
      if (filter === 'asked-by-me') rows = all.filter((r) => r.by?.accountId === accountId);
      if (filter === 'team') {
        const team = pick(config.teams, payload.name, 'team', project.key);
        rows = all.filter((r) => r.state === 'waiting' && r.left.some((l) => l.id === team.id));
        label = say('ticket.list.team', { name: team.name });
      }
      if (filter === 'person') {
        const person = await personOf(payload.name, all, project.key);
        const teams = await teamsOfPerson(person.id, config);
        if (teams === null) note = say('ticket.list.askedOnly', { name: person.name });
        rows = all.filter((r) => r.by?.accountId === person.id || (r.state === 'waiting' && r.left.some((l) => (teams ?? []).includes(l.id))));
        label = say('ticket.list.person', { name: person.name });
      }
      label ??= say(`ticket.list.${filter}`);
    }
    const shown = rows.slice(0, MAX_ROWS);
    const more = rows.length - shown.length;
    const lines = shown.map((r) => (history ? historyLine(r) : openLine(config, r)));
    const title = rows.length ? say('ticket.list.count', { count: rows.length, project: project.key, label }) : say('ticket.list.none', { project: project.key, label });
    return {
      outcome: 'list',
      changed: false,
      project: project.key,
      filter,
      count: rows.length,
      rows: shown.map((r, i) => ({ ticket: r.issue.key, state: r.state ?? r.status, line: lines[i], age: ago(r.at, now()) })),
      summary: card('list', { title }, [
        ...lines,
        ['note', note],
        ['more', more > 0 ? say('ticket.list.more', { count: more }) : ''],
        ['next', more > 0 ? say(history ? 'next.moreHistory' : 'next.more') : ''],
      ]),
    };
  }

  // ---- asking, answering, cancelling ----------------------------------------------------------------------

  /** Panel errors in plain words. */
  function refusalFor(error, key, extra = {}) {
    if (!(error instanceof AppError)) return error;
    const known = ['no-permission', 'busy', 'same', 'number', 'empty', 'stale', 'not-member', 'own-change', 'not-asker', 'already', 'not-needed', 'reason', 'choice'];
    const code = known.includes(error.code) ? error.code : 'failed';
    const names = Array.isArray(error.params?.choices) ? choices(error.params.choices) : undefined;
    return new Refusal(tr(`panel.${code}`), { ticket: key, field: error.params?.field ?? '', choices: names, ...extra });
  }

  async function proposeChange(payload, { accountId }) {
    const key = keyOf(payload);
    const ctx = await openTicket(accountId, key);
    // The same choice as the what-if, so a detail that shares its name with another is the same one here.
    const same = watchedField(ctx.config, payload.detail, ctx.issue.values);
    const field = same.field ?? pick(same.fields.length ? same.fields : ctx.config.fields, payload.detail, 'detail', ctx.issue.projectKey, (f) => (same.fields.length ? `${f.name} (${f.id})` : f.name));
    const value = clean(payload.value);
    const current = ctx.issue.values[field.id] ?? '';
    if (given(payload.from) && norm(payload.from) !== norm(current)) refuse(tr('notNow'), { ticket: key, field: field.name, value: valueText(current), from: clean(payload.from) });
    // The what-if card comes first, every time: it is the only place the person sees who would be asked and why.
    // Rovo's own confirm box does not show that, so a change with no fresh what-if for this person, ticket, detail
    // and value is refused, and the refusal tells the agent to run the what-if.
    const seen = await store.getWhatIf(accountId, ctx.issue.id);
    const fresh = seen && seen.field === field.id && norm(seen.value) === norm(value) && now() - seen.at >= 0 && now() - seen.at <= WHAT_IF_MINUTES * 60_000;
    if (!fresh) {
      // A change that waits already is the better answer: no what-if can let a second one start.
      const view = await changes.getTicket(ctx, { act: false });
      if (view.waiting) refuse(tr('panel.busy'), { ticket: key }, { summary: busyCard(view, key) });
      refuse(tr('whatIfFirst'), { ticket: key, field: field.name, value: valueText(value), minutes: WHAT_IF_MINUTES });
    }
    let result;
    try {
      result = await changes.propose(ctx, { next: { [field.id]: value }, reason: clean(payload.reason), seen: { [field.id]: current } });
    } catch (error) {
      // A change already waits: show it, the same card the what-if gives.
      if (error instanceof AppError && error.code === 'busy') {
        const view = await changes.getTicket(ctx, { act: false });
        if (view.waiting) refuse(tr('panel.busy'), { ticket: key }, { summary: busyCard(view, key) });
      }
      throw refusalFor(error, key);
    }
    // One what-if, one change. Asking again needs a new look.
    await store.clearWhatIf(accountId, ctx.issue.id);
    // Read back as the person: what the ticket holds now, and what still waits.
    const view = await changes.getTicket(await openTicket(accountId, key), { act: false });
    let summary;
    if (view.waiting) {
      summary = card('asked', { what: waitCount(view.waiting.left) }, [
        ['ticket', key], ['change', changesOf(view, view.waiting.changes)], ['waitsFor', whoOf(view, view.waiting.left)], ['next', keepsOldText(key, view.waiting.left)],
      ]);
    } else if (result.saved) {
      summary = card('saved', {}, [['ticket', key], ['change', changeText(field.name, current, view.values[field.id])], ['waitsFor', say('count.none')]]);
    } else summary = stateCard(view);
    return { outcome: view.waiting ? 'waiting' : result.saved ? 'saved' : 'unknown', changed: true, ticket: key, summary };
  }

  /** The waiting change on the ticket, read just now. */
  async function waitingOn(accountId, key) {
    const ctx = await openTicket(accountId, key);
    const view = await changes.getTicket(ctx, { act: false });
    if (!view.waiting) {
      const d = view.declined;
      refuse(tr('nothingWaiting'), { ticket: key }, {
        status: 'stopped',
        rows: [['why', say(tr('nothingWaiting'), { ticket: key })], ['change', d ? changesOf(view, d.changes) : ''], ['declinedBy', d ? whoOf(view, [d.team]) : '']],
      });
    }
    return { ctx, view };
  }

  async function answerChange(payload, { accountId }) {
    const key = keyOf(payload);
    const { ctx, view } = await waitingOn(accountId, key);
    // The project's own button words count too, so "Approve" works where the Rules page set it.
    const words = buttonsOf(view);
    const w = norm(payload.decision);
    const yes = w === norm(words.yes) || YES.includes(w) ? true
      : w === norm(words.no) || NO.includes(w) ? false
        : refuse('badChoice', { what: say('ticket.what.decision'), name: clean(payload.decision), choices: list([words.yes, words.no]) });
    const waiting = changesOf(view, view.waiting.changes);
    // The value the person means to confirm must be the one waiting now, so nobody confirms a change they never saw.
    if (given(payload.value) && !view.waiting.changes.some((c) => norm(c.to) === norm(payload.value))) refuse(tr('notThisOne'), { ticket: key, changes: waiting });
    const needed = Object.keys(view.waiting.needs).filter((id) => id !== BLOCKERS).map((id) => ({ id, name: whoOf(view, [id]) }));
    let teamId;
    if (given(payload.team)) {
      const w2 = norm(payload.team);
      teamId = ['me', 'myself', 'asker', 'the person asking'].includes(w2) && needed.some((n) => n.id === ASKER) ? ASKER : pick(needed, payload.team, 'team', ctx.issue.projectKey).id;
    } else if (view.me.canAnswer.length === 1) {
      [teamId] = view.me.canAnswer;
    } else if (!view.me.canAnswer.length) {
      refuse(tr('cannotAnswer'), { ticket: key, who: whoOf(view, view.waiting.left) });
    } else {
      refuse(tr('whichTeam'), { ticket: key, choices: whoOf(view, view.me.canAnswer) });
    }
    // Mid-sentence and about the role, not the name: "Confirm for the person asking".
    const team = teamId === ASKER ? say('asker') : whoOf(view, [teamId]);
    if (!yes && teamId === ASKER) refuse(tr('askerNoDecline'), { ticket: key });
    if (!yes && !given(payload.reason)) refuse(tr('needReason'));
    let after;
    try {
      after = await changes.answer(ctx, { changeId: view.waiting.id, teamId, yes, reason: yes ? '' : clean(payload.reason) });
    } catch (error) {
      throw refusalFor(error, key, { team });
    }
    const fresh = await changes.getTicket(await openTicket(accountId, key), { act: false });
    const word = yes ? words.yes : words.no;
    let summary;
    if (!yes) summary = card('declinedAs', { word, team }, [['ticket', key], ['change', waiting], ['reason', clean(payload.reason)], ['next', say('next.keepsOldNow', { ticket: key })]]);
    else if (after.saved) summary = card('answeredSaved', { word, team }, [['ticket', key], ['change', waiting], ['waitsFor', say('count.none')]]);
    else if (fresh.waiting) {
      summary = card('answered', { word, team, what: waitCount(fresh.waiting.left) }, [['ticket', key], ['change', waiting], ['waitsFor', whoOf(fresh, fresh.waiting.left)], ['next', keepsOldText(key, fresh.waiting.left)]]);
    } else summary = stateCard(fresh);
    return { outcome: yes ? 'confirmed' : 'declined', changed: true, ticket: key, summary };
  }

  async function cancelChange(payload, { accountId }) {
    const key = keyOf(payload);
    const { ctx, view } = await waitingOn(accountId, key);
    const waiting = changesOf(view, view.waiting.changes);
    try {
      await changes.cancel(ctx);
    } catch (error) {
      if (error instanceof AppError && error.code === 'no-permission') refuse(tr('notYours'), { ticket: key, by: view.waiting.by?.name ?? '' });
      throw refusalFor(error, key);
    }
    const fresh = await changes.getTicket(await openTicket(accountId, key), { act: false });
    if (fresh.waiting?.id === view.waiting.id) refuse(tr('panel.failed'), { ticket: key });
    return { outcome: 'cancelled', changed: true, ticket: key, summary: card('cancelled', {}, [['ticket', key], ['change', waiting], ['next', say('next.keepsOldNow', { ticket: key })]]) };
  }

  // ---- Done -------------------------------------------------------------------------------------------

  /**
   * Everything that must be true before a ticket may go to Done, read only: not done yet, nothing waiting or
   * changed outside, and a way to Done this person may use. Returns { ctx, moves } or throws a refusal.
   */
  async function doneCheck(accountId, key) {
    const ctx = await openTicket(accountId, key);
    if (ctx.issue.done) refuse(tr('alreadyDone'), { ticket: key });
    // The same check the workflow runs, first, so the answer can say what is waiting.
    const check = await checkDone({ issue: { id: ctx.issue.id } });
    if (!check.result) {
      const view = await changes.getTicket(ctx, { act: false });
      const status = ['status', say('ticket.state.notDone', { ticket: key })];
      if (view.waiting) {
        refuse(tr('doneWaiting'), { ticket: key }, {
          status: 'notDone',
          rows: [status, ['change', changesOf(view, view.waiting.changes)], ['waitsFor', whoOf(view, view.waiting.left)], ['next', say('next.doneFirst')]],
        });
      }
      refuse(tr('doneOutside'), { ticket: key }, { status: 'notDone', rows: [status, ['blockedBy', say(tr('doneOutside'), { ticket: key })], ['next', say('next.putBack')]] });
    }
    const moves = await jira.doneTransitions(ctx.issue.id);
    if (!moves.length) refuse(tr('noDoneMove'), { ticket: key });
    return { ctx, moves };
  }
  const label = (m) => (m.to && m.to !== m.name ? say('ticket.moveTo', { name: m.name, to: m.to }) : m.name);

  /** can-finish: may this ticket go to Done now? Changes nothing. The agent asks this before finish-ticket. */
  async function canFinish(payload, { accountId }) {
    const key = keyOf(payload);
    let moves;
    try {
      ({ moves } = await doneCheck(accountId, key));
    } catch (error) {
      if (error instanceof Refusal) error.result = { ...error.result, canFinish: false, ticket: key };
      throw error;
    }
    return {
      outcome: 'ready', canFinish: true, changed: false, ticket: key, ways: moves.map(label),
      summary: card('readyDone', {}, [
        ['ticket', key],
        ['status', say('ticket.state.nothingBlocks', { ticket: key })],
        [moves.length > 1 ? 'choices' : 'way', moves.length > 1 ? choices(moves.map(label)) : label(moves[0])],
        ['next', say(moves.length > 1 ? 'next.pickWay' : 'next.finish')],
      ]),
    };
  }

  async function finishTicket(payload, { accountId }) {
    const key = keyOf(payload);
    const { ctx, moves } = await doneCheck(accountId, key);
    let move;
    if (given(payload.transition)) move = pick(moves, payload.transition, 'transition', ctx.issue.projectKey);
    else if (moves.length === 1) [move] = moves;
    else refuse(tr('whichMove'), { ticket: key, choices: choices(moves.map(label)) });
    try {
      await jira.transition(ctx.issue.id, move.id);
    } catch (error) {
      if (error instanceof AppError) refuse(tr('moveRefused'), { ticket: key, name: move.name });
      throw error;
    }
    const after = await jira.getIssue('user', ctx.issue.id);
    if (!after.done) refuse(tr('notDoneAfter'), { ticket: key });
    return { outcome: 'done', changed: true, ticket: key, summary: card('done', {}, [['ticket', key], ['status', say('ticket.state.isNow', { ticket: key, to: move.to || move.name })]]) };
  }

  return { listChanges, proposeChange, answerChange, cancelChange, canFinish, finishTicket };
}

export const TICKET_ACTIONS = ['listChanges', 'proposeChange', 'answerChange', 'cancelChange', 'canFinish', 'finishTicket'];
