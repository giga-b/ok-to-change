// The life of a change: propose, answer, save once, or stop. Also what the ticket, overview and history show.
//
// How a change ends exactly once: the first run to write its "outcome" key wins, then does the work.
// If that run stops half way, the next look at the ticket (advance) finishes the job.
import { ASKER, BLOCKERS, check, confirm, decline, diff, mayAnswer, propose as decide, remaining, settle } from '../engine/engine.js';
import { AppError, fail, fromJira } from './jira.js';

const RESCUE_AFTER = 60_000; // longer than any run of ours can live
const FINISH_AFTER = 10_000;
const MAX_VALUE = 255;
const ENDED = ['none', 'saved', 'declined', 'cancelled', 'stale'];
// Why a team got no email: no Jira group, email turned off on the site (Jira answers 403), or anything else.
const MAIL_REASONS = ['no-group', 'mail-off', 'other'];

const iso = (ms) => new Date(ms).toISOString();
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(values, k) ? values[k] : all));
const isTeam = (id) => id !== BLOCKERS && id !== ASKER;
const teamsIn = (needs) => Object.keys(needs).filter(isTeam);
const openKeys = (issue) => issue.blockers.filter((b) => !b.done).map((b) => b.key);

/** Runs work on every item, a few at a time, so a long list neither waits in line nor floods the storage. */
async function inBatches(items, work) {
  const out = [];
  for (let i = 0; i < items.length; i += 25) out.push(...(await Promise.all(items.slice(i, i + 25).map(work))));
  return out;
}
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && iso(Date.parse(v)).slice(0, 10) === v;
const cleanReason = (reason) => (typeof reason === 'string' ? reason.trim().slice(0, 1000) : '');
const changesOf = ({ from, to }) => Object.keys(to).map((field) => ({ field, from: from[field], to: to[field] }));
const headOf = ({ id, key, summary, projectKey, url }) => ({ id, key, summary, projectKey, url });

export const emptyConfig = (text) => ({
  version: 0, fields: [], teams: [], rules: [], message: text('server.message'), buttons: { yes: text('server.yes'), no: text('server.no') },
});

export function createChanges({ store, jira, text, newId, now = Date.now }) {
  const getConfig = async (projectId) => (await store.getConfig(projectId)) ?? emptyConfig(text);
  const fieldsOf = (config, ids) => config.fields.filter((f) => ids.includes(f.id));
  const nameOf = (config, id) => config.fields.find((f) => f.id === id)?.name ?? id;
  const teamName = (config, id) => (id === ASKER ? text('server.asker') : config.teams.find((t) => t.id === id)?.name ?? id);
  const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${text('server.and')} ${names.at(-1)}`);
  const leadName = (team) => team.sampleName || text('server.sample.lead', { team: team.name });
  /** Teams as a screen gets them. A sample person's name, such as the Catering lead, is only for sample tickets. */
  const teamsFor = (config, sample) => (sample ? config.teams : config.teams.map(({ sampleName, ...team }) => team));

  // ---- email -------------------------------------------------------------------------------------

  const letter = ({ subject, lines, url }) => ({
    subject,
    body: lines.join('\n'),
    html: `${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}<p><a href="${escapeHtml(url)}">${escapeHtml(text('server.mail.open'))}</a></p>`,
  });

  function mailFor(config, { person, reason, changes, issue }) {
    const lines = changes.map((c) => fill(config.message, {
      person: person.name, field: nameOf(config, c.field), old: c.from || text('server.empty'), new: c.to || text('server.empty'), ticket: `${issue.key} ${issue.summary}`,
    }));
    if (reason) lines.push(text('server.mail.reason', { reason }));
    const subject = text('server.mail.subject', { ticket: issue.key, fields: listNames(changes.map((c) => nameOf(config, c.field))) });
    return letter({ subject, lines, url: issue.url });
  }

  /** One email per team, so one broken group does not silence the others. The result ('sent' or a reason) is stored, never thrown. */
  async function emailTeams(state, issue, teamIds) {
    const { change, config } = state;
    if (change.sample || !teamIds.length) return;
    const mail = mailFor(config, { person: change.by, reason: change.reason, changes: changesOf(change), issue });
    const sent = await Promise.all(teamIds.map(async (id) => {
      const groupId = config.teams.find((t) => t.id === id)?.groupId;
      if (!groupId) return [id, 'no-group'];
      try {
        await jira.notify(issue.id, { groupIds: [groupId] }, mail);
        return [id, 'sent'];
      } catch (error) {
        console.error(`Email to team ${id} failed: ${error.message}`);
        // Only the status is kept. Jira's own words stay in the log.
        return [id, error.params?.status === 403 ? 'mail-off' : 'other'];
      }
    }));
    state.mail = { ...state.mail, ...Object.fromEntries(sent) };
    await store.setMail(change.id, state.mail);
  }

  async function tellAsker({ change, config }, known, why) {
    if (change.sample || !change.by.accountId) return;
    try {
      const issue = known ?? (await jira.getIssue('app', change.issueId));
      const fields = listNames(Object.keys(change.to).map((id) => nameOf(config, id)));
      await jira.notify(change.issueId, { accountId: change.by.accountId }, letter({
        subject: text('server.stale.subject', { ticket: issue.key }), lines: [text(`server.${why}.body`, { fields, ticket: `${issue.key} ${issue.summary}` })], url: issue.url,
      }));
    } catch (error) {
      // History already says why the change stopped, so a lost email must not undo that.
      console.error(`Could not email the asker of ${change.id}: ${error.message}`);
    }
  }

  /** Who a change still waits for, in words for the person asking. */
  const waitingFor = (config, ids) => listNames(ids.map((id) => {
    if (id === BLOCKERS) return text('server.told.blockers');
    if (id === ASKER) return text('server.told.you');
    return teamName(config, id);
  }));

  /**
   * Emails the person asking how their change goes. step: confirmed (a team, others still waiting) | declined | done.
   * Never on a sample, never about their own answer, and once per step: a rerun finds the step claimed and sends nothing.
   * A lost email is logged, never thrown, as in tellAsker.
   */
  async function tellProgress({ change, config }, step, { by, team, note = '', left = [] }, known) {
    if (change.sample || !change.by.accountId || (by?.accountId && by.accountId === change.by.accountId)) return;
    try {
      if (!(await store.claimTold(change.id, step === 'confirmed' ? `confirmed:${team}` : step))) return;
      const issue = known?.key ? known : await jira.getIssue('app', change.issueId);
      const changes = changesOf(change);
      const words = {
        ticket: issue.key,
        fields: listNames(changes.map((c) => nameOf(config, c.field))),
        person: by?.name || text('server.someone'),
        team: teamName(config, team),
        note,
        waiting: waitingFor(config, left),
        now: listNames(changes.map((c) => text('server.told.now', { field: nameOf(config, c.field), value: c.to || text('server.empty') }))),
      };
      const body = step === 'declined' && !note ? 'bodyNoNote' : 'body';
      await jira.notify(change.issueId, { accountId: change.by.accountId }, letter({
        subject: text(`server.told.${step}.subject`, words), lines: [text(`server.told.${step}.${body}`, words)], url: issue.url,
      }));
    } catch (error) {
      console.error(`Could not tell the asker of ${change.id} (${step}): ${error.message}`);
    }
  }

  /** Why a team got no email, or null. Older records say 'failed'; a team we never got to because a run stopped counts as 'other'. */
  const mailProblem = ({ change, mail }, id) => {
    if (mail[id] === 'sent') return null;
    if (mail[id]) return MAIL_REASONS.includes(mail[id]) ? mail[id] : 'other';
    return now() - change.started > RESCUE_AFTER ? 'other' : null;
  };
  /** Teams whose email did not go out, grouped by why: [{ reason, teams: [teamId] }]. Samples never send email. */
  const unmailed = (state) => {
    if (state.change.sample) return [];
    const teams = teamsIn(state.change.needs);
    return MAIL_REASONS.map((reason) => ({ reason, teams: teams.filter((id) => mailProblem(state, id) === reason) })).filter((g) => g.teams.length);
  };
  /** The words for one group of unmailed teams, for history. */
  const mailNote = (config, { reason, teams }) => {
    const key = { 'no-group': teams.length === 1 ? 'noGroupOne' : 'noGroupMany', 'mail-off': 'mailOff' }[reason] ?? 'other';
    return text(`server.mail.${key}`, { teams: listNames(teams.map((id) => teamName(config, id))) });
  };

  // ---- loading a waiting change --------------------------------------------------------------------

  /** Reads the change again with everything that belongs to it. Null when it has ended. */
  async function load(waiting, rules = null) {
    const change = waiting && (await store.getWaiting(waiting.issueId));
    if (!change || change.id !== waiting.id) return null;
    const [config, extra, mail] = await Promise.all([rules ?? getConfig(change.projectId), store.getNeeds(change.id), store.getMail(change.id)]);
    const needs = { ...change.needs, ...extra };
    return { change: { ...change, needs }, config, mail, answers: await store.getAnswers(change.id, Object.keys(needs).filter((id) => id !== BLOCKERS)) };
  }

  /** The change in the shape the engine reads. Only yes answers count. */
  const forEngine = ({ change, answers }) => ({
    ...change,
    by: change.by.accountId,
    answers: Object.fromEntries(Object.entries(answers).filter(([, a]) => a.yes).map(([id, a]) => [id, a.person.accountId ?? a.person.name])),
  });

  // ---- moving a change forward ----------------------------------------------------------------------

  /** What should happen now, from values, rules and blockers read just now. */
  async function look(state) {
    // Every watched detail, not only the changed ones: a rule may look at a detail this change does not touch.
    // Still one read, with the same fields plan() reads when the change is asked.
    const issue = await jira.getIssue('app', state.change.issueId, state.config.fields);
    // In another project other teams and rules apply, so nobody there can answer this one.
    if (issue.projectId !== state.change.projectId) return { issue, kind: 'stale', moved: true };
    if (Object.values(state.answers).some((a) => !a.yes)) return { issue, kind: 'declined' };
    return { issue, ...settle({ change: forEngine(state), rules: state.config.rules, now: issue.values, openBlockers: openKeys(issue) }) };
  }

  /**
   * Checks a waiting change and finishes it when it can be finished.
   * kind: none | busy (another run is on it) | wait | saved | declined | cancelled | stale | failed (Jira did not save it)
   */
  async function advance(waiting, tries = 3, by = null) {
    const state = await load(waiting);
    if (!state) return { kind: 'none' };
    const { change } = state;

    const outcome = await store.getOutcome(change.id);
    const rescued = outcome && (await rescue(state, outcome));
    if (rescued) return rescued;

    const step = await look(state);
    if (step.kind === 'wait') {
      const added = Object.keys(step.change.needs).filter((id) => !change.needs[id]);
      if (added.length) {
        state.change = { ...change, needs: step.change.needs };
        await store.setNeeds(change.id, step.change.needs);
        await emailTeams(state, step.issue, added.filter(isTeam));
      }
      return { kind: 'wait', state, left: step.left };
    }
    const actor = by ? { by: { accountId: by.accountId ?? null, name: by.name ?? '' } } : {};
    if (step.kind !== 'save') return close(state, { kind: step.kind, ...(step.moved ? { moved: true } : {}), ...actor }, step.issue);

    if (!(await store.claimOutcome(change.id, { kind: 'saving', at: now(), ...actor }))) return { kind: 'busy' };
    // Only this run may save now. Read it all once more, because anything may have moved before we won.
    let fresh;
    let again;
    try {
      fresh = await load(waiting);
      again = fresh && (await look(fresh));
    } catch (error) {
      await store.releaseOutcome(change.id);
      throw error;
    }
    if (again?.kind === 'save') return write(fresh, again.issue, actor.by);
    await store.releaseOutcome(change.id);
    if (!fresh) return { kind: 'none' };
    return tries > 1 ? advance(waiting, tries - 1, by) : { kind: 'busy' };
  }

  async function write(state, issue, by) {
    const { change, config } = state;
    const items = diff(issue.values, change.to).map((c) => ({ field: config.fields.find((f) => f.id === c.field), value: c.to }));
    try {
      if (items.length) await jira.setFields(change.issueId, items);
    } catch (error) {
      // Refused: nothing was written, so let the next look try again.
      // Anything else may have been written. Keep the claim, and let a rescue read the ticket first.
      if (error.refused) await store.releaseOutcome(change.id);
      console.error(`Saving change ${change.id} failed: ${error.message}`);
      return { kind: 'failed', refused: Boolean(error.refused) };
    }
    return finish(state, { kind: 'saved', ...(by ? { by } : {}) }, issue);
  }

  /** Another run claimed this change. Finish its work if it stopped, or report busy. Null = carry on as normal. */
  async function rescue(state, outcome) {
    const { change, config } = state;
    const age = now() - outcome.at;
    if (age < FINISH_AFTER) return { kind: 'busy' };
    if (outcome.kind !== 'saving') return finish(state, outcome);
    const issue = await jira.getIssue('app', change.issueId, fieldsOf(config, Object.keys(change.to)));
    const missing = diff(issue.values, change.to);
    if (!missing.length) return finish(state, { kind: 'saved', ...(outcome.by ? { by: outcome.by } : {}) }, issue);
    if (age < RESCUE_AFTER || !(await store.claimRescue(change.id, Math.floor(now() / RESCUE_AFTER)))) return { kind: 'busy' };
    const untouched = !diff(issue.values, change.from).length;
    const halfSaved = !untouched && missing.every((c) => c.from === change.from[c.field]);
    if (!halfSaved) {
      await store.releaseOutcome(change.id);
      return null;
    }
    await store.setOutcome(change.id, { ...outcome, at: now() });
    return write(state, issue, outcome.by);
  }

  /** Ends a change without saving it. */
  async function close({ change }, ending, issue) {
    const outcome = { ...ending, at: now() };
    if (!(await store.claimOutcome(change.id, outcome))) return { kind: 'busy' };
    const fresh = await load(change);
    if (fresh) return finish(fresh, outcome, issue);
    await store.releaseOutcome(change.id);
    return { kind: 'none' };
  }

  /** The bookkeeping, once the outcome is certain. Safe to run twice. */
  async function finish(state, outcome, issue) {
    const { change, config, answers } = state;
    await store.putHistory(change.projectId, historyItem(state, outcome.kind, outcome.person, outcome.moved));
    if (outcome.kind === 'saved') await settleFields(change.issueId, change.to);
    if (outcome.kind === 'declined') {
      const [team, no] = Object.entries(answers).find(([, a]) => !a.yes);
      await store.setDeclined(change.issueId, {
        id: change.id, projectId: change.projectId, by: change.by, at: iso(no.at),
        team, teamName: teamName(config, team), person: no.person, reason: no.reason, changes: changesOf(change),
      });
    }
    if (outcome.kind === 'stale') await tellAsker(state, issue, outcome.moved ? 'moved' : 'stale');
    // The person asking hears how it ended: a decline, or a save that needed someone's confirm. Not a change that needed nobody.
    if (outcome.kind === 'declined') {
      const [team, no] = Object.entries(answers).find(([, a]) => !a.yes);
      await tellProgress(state, 'declined', { by: no.person, team, note: no.reason }, issue);
    }
    if (outcome.kind === 'saved' && Object.keys(change.needs).length) await tellProgress(state, 'done', { by: outcome.by }, issue);
    await store.clearWaiting(change, Object.keys(change.needs), { keepListed: outcome.kind === 'declined' });
    return { kind: outcome.kind, saved: { kind: Object.keys(change.needs).length ? 'confirmed' : 'now', changes: changesOf(change) } };
  }

  // ---- history ---------------------------------------------------------------------------------------

  function historyItem(state, kind, person, moved) {
    const { change, config, answers } = state;
    const list = Object.entries(answers).sort(([, a], [, b]) => a.at - b.at);
    const no = list.find(([, a]) => !a.yes)?.[1];
    const free = !Object.keys(change.needs).length;
    const status = { saved: free ? 'saved' : 'changed', stale: 'cancelled' }[kind] ?? kind;
    const note = { declined: no?.reason, stale: text(moved ? 'server.moved.note' : 'server.stale.note') }[kind] ?? change.reason;
    const missed = unmailed(state);
    const steps = [
      { at: change.at, code: 'asked', person: change.by, note: change.reason },
      ...missed.map((group) => ({ at: change.at, code: 'mailFailed', person: change.by, note: mailNote(config, group) })),
      ...list.map(([id, a]) => ({ at: iso(a.at), code: a.yes ? 'confirmed' : 'declined', person: a.person, note: a.yes ? teamName(config, id) : a.reason })),
    ];
    if (free && kind === 'saved') steps.length = 0;
    if (!['waiting', 'declined'].includes(kind)) steps.push({ at: iso(now()), code: status, person: person ?? change.by, note: kind === 'stale' ? note : '' });
    return {
      id: change.id, started: change.started, at: steps.at(-1).at, issueId: change.issueId,
      changes: changesOf(change).map((c) => ({ ...c, field: nameOf(config, c.field) })),
      status, by: change.by, answered: list.map(([, a]) => a.person), note, steps,
    };
  }

  function outsideHistory(outside, issueId, config, back) {
    const note = text('server.outside.note');
    const steps = [{ at: outside.at, code: 'outside', person: outside.person, note }];
    if (back) steps.push({ at: iso(now()), code: 'putback', person: back, note: '' });
    return {
      id: outside.id, started: outside.started, at: steps.at(-1).at, issueId,
      changes: outside.changes.map((c) => ({ ...c, field: nameOf(config, c.field) })),
      status: back ? 'putback' : 'outside', by: outside.person, answered: [], note, steps,
    };
  }

  async function getHistory({ projectId, max = 200 }) {
    const [ended, open] = await Promise.all([store.listHistory(projectId, max), store.listOpen(projectId)]);
    const config = await getConfig(projectId);
    const states = await inBatches(open.filter((r) => r.waiting), (r) => load(r.waiting, config));
    const live = states.filter(Boolean).map((s) => historyItem(s, 'waiting'));
    const all = [...live, ...ended.filter((e) => !live.some((l) => l.id === e.id))];
    // As the user: a ticket they cannot see leaves no trace here.
    const seen = await jira.getIssues('user', all.map((h) => h.issueId));
    const rows = all.filter((h) => seen.has(h.issueId))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .flatMap(({ id, issueId, changes, started, ...rest }) => {
        const { key, url } = seen.get(issueId);
        return changes.map((change, i) => ({ id: `${id}:${i}`, issue: { key, url }, change, ...rest }));
      });
    return { rows: rows.slice(0, max) };
  }

  // ---- who is asking ------------------------------------------------------------------------------------

  /**
   * Reads the ticket as the user and works out who they are. Every ticket call starts here.
   * real: Rovo is asking. The person is then always the one calling, even on a sample ticket.
   * The sample people ("Act as") belong to the panel's sample bar only.
   */
  async function open({ accountId, issueId, projectId, as, real = false }) {
    if (!accountId) fail('no-permission');
    if (!issueId) fail('not-found');
    const read = async () => {
      let config = projectId ? await getConfig(projectId) : null;
      let issue = await jira.getIssue('user', issueId, config?.fields);
      if (!config || issue.projectId !== String(projectId)) {
        config = await getConfig(issue.projectId);
        if (config.fields.length) issue = await jira.getIssue('user', issue.id, config.fields);
      }
      return { config, issue };
    };
    // Who is asking, and the sample mark, do not wait for the ticket. A key, not an id, has to wait: the mark is kept by id.
    const byId = /^\d+$/.test(String(issueId));
    const [{ config, issue }, me, early] = await Promise.all([read(), jira.me(), byId ? store.getSample(String(issueId)) : null]);
    const found = byId && issue.id === String(issueId) ? early : await store.getSample(issue.id);
    if (me.accountId !== accountId) fail('no-permission');
    // Our own list decides what a sample is. A mark on the ticket would not do: anyone who can edit can set one.
    const sample = found?.role === 'ticket' ? found : null;
    const acting = sample && !real ? (config.teams.find((t) => t.id === as) ?? null) : null;
    const person = sample && !real ? { accountId: null, name: acting ? leadName(acting) : sample.asker } : me;
    return { accountId, issue, config, sample, acting, person, real: Boolean(real) };
  }

  const reread = async (ctx) => ({ ...ctx, issue: await jira.getIssue('user', ctx.issue.id, ctx.config.fields) });

  /** The app saves with its own rights, so the person must hold the right to edit this ticket. */
  async function mustEdit(ctx) {
    if (!(await jira.can('EDIT_ISSUES', { issueId: ctx.issue.id }))) fail('no-permission');
  }

  /** Ids of the teams this person belongs to right now. An empty or missing group gives nobody. */
  async function teamsOf(accountId, config) {
    const real = config.teams.filter((t) => t.groupId);
    if (!real.length) return [];
    const groups = await jira.groupsOf(accountId);
    return real.filter((t) => groups.has(t.groupId)).map((t) => t.id);
  }
  /** On a sample ticket in the panel the person plays the sample people. Everywhere else they are themselves. */
  const persona = (ctx) => Boolean(ctx.sample) && !ctx.real;
  const myTeams = async (ctx) => (persona(ctx) ? (ctx.acting ? [ctx.acting.id] : []) : teamsOf(ctx.accountId, ctx.config));

  // ---- checks on what was typed -----------------------------------------------------------------------------

  function cleanNext(config, next) {
    if (!next || typeof next !== 'object' || Array.isArray(next)) fail('same');
    return Object.fromEntries(Object.entries(next).map(([id, raw]) => {
      const field = config.fields.find((f) => f.id === id);
      if (!field) fail('not-found', { field: id });
      const typed = ['string', 'number'].includes(typeof raw) ? String(raw).trim() : '';
      if (field.type === 'number' && typed && !/^-?\d+(\.\d+)?$/.test(typed)) fail('number', { field: field.name });
      if (field.type === 'date' && typed && !isDate(typed)) fail('jira-failed', { field: field.name, why: 'date' });
      if (typed.length > MAX_VALUE) fail('jira-failed', { field: field.name, why: 'long' });
      return [id, fromJira(field, typed)];
    }));
  }

  /** Values a person may pick, by field id: Priority gets the project's priorities. Empty when Jira does not say, so typing still works. */
  async function choicesFor(config, projectId) {
    const ids = config.fields.filter((f) => f.type === 'priority').map((f) => f.id);
    if (!ids.length) return {};
    const names = await jira.priorities(projectId).catch(() => []);
    return names.length ? Object.fromEntries(ids.map((id) => [id, names])) : {};
  }

  /** A value with a list must be on it. Case does not matter, and Jira gets the name as Jira writes it. */
  async function pickChoices(ctx, next) {
    const choices = await choicesFor(ctx.config, ctx.issue.projectId);
    return Object.fromEntries(Object.entries(next).map(([id, value]) => {
      const list = choices[id];
      if (!list || !value) return [id, value];
      const found = list.find((name) => name.toLowerCase() === value.toLowerCase());
      if (!found) fail('choice', { field: nameOf(ctx.config, id), choices: list });
      return [id, found];
    }));
  }

  /** Runs the engine on typed values: { from, to, needs }. seen = the values on the person's screen. Fails with same, empty, number, choice or stale. */
  async function plan(ctx, rawNext, seen) {
    const next = await pickChoices(ctx, cleanNext(ctx.config, rawNext));
    // Read as the app: a blocker this person cannot see still blocks.
    const issue = await jira.getIssue('app', ctx.issue.id, ctx.config.fields);
    if (seen && Object.keys(next).some((id) => Object.hasOwn(seen, id) && seen[id] !== issue.values[id])) fail('stale');
    const result = decide({ rules: ctx.config.rules, now: issue.values, next, by: ctx.person.accountId, hasBlockers: openKeys(issue).length > 0 });
    if (result.kind === 'same') fail('same');
    if (result.kind === 'invalid') fail(result.problems[0].code, { field: nameOf(ctx.config, result.problems[0].field) });
    const { from, to, needs = {} } = result.change ?? result;
    return { from, to, needs };
  }

  async function preview(ctx, { next, reason, seen }) {
    const { from, to, needs } = await plan(ctx, next, seen);
    const changes = changesOf({ from, to });
    const { subject, body } = mailFor(ctx.config, { person: ctx.person, reason: cleanReason(reason), changes, issue: ctx.issue });
    return { needs, notNeeded: ctx.config.teams.map((t) => t.id).filter((id) => !needs[id]), changes, mail: { subject, body } };
  }

  // ---- actions --------------------------------------------------------------------------------------------------

  async function propose(ctx, { next, reason, seen }) {
    if (ctx.acting) fail('no-permission'); // on a sample, only the asker asks
    await mustEdit(ctx);
    const old = await store.getWaiting(ctx.issue.id);
    if (old && !ENDED.includes((await advance(old)).kind)) fail('busy');
    if (await openOutside(ctx)) fail('busy');

    const { from, to, needs } = await plan(ctx, next, seen);
    const at = now();
    const change = {
      id: newId(), issueId: ctx.issue.id, projectId: ctx.issue.projectId, sample: Boolean(ctx.sample),
      by: ctx.person, at: iso(at), started: at, reason: cleanReason(reason), from, to, needs,
    };
    // A change that needs nobody takes the same road, so it gets the same guard and the same crash recovery.
    if (!(await store.createWaiting(change))) fail('busy');
    await store.clearDeclined(ctx.issue.id);

    const result = await advance(change, 3, ctx.person);
    if (result.kind === 'wait') await emailTeams(result.state, ctx.issue, teamsIn(needs));
    if (result.kind === 'failed' && !Object.keys(needs).length) {
      if (result.refused) await store.clearWaiting(change, []);
      fail('jira-failed');
    }
    if (result.kind === 'stale') fail('stale');
    return view(await reread(ctx), result);
  }

  /** changeId = the change that was on this person's screen, so nobody confirms a value they never saw. */
  async function answer(ctx, { changeId, teamId, yes, reason }) {
    const state = await load(await store.getWaiting(ctx.issue.id));
    const isAsker = teamId === ASKER;
    if (!state || typeof yes !== 'boolean' || !(isAsker || ctx.config.teams.some((t) => t.id === teamId))) fail('not-needed');
    if (isAsker && !yes) fail('not-needed'); // the person asking cancels instead
    if (state.change.id !== changeId || state.change.projectId !== ctx.issue.projectId) fail('stale');
    if (state.answers[teamId]) fail('already');
    if (ctx.sample) await mustEdit(ctx);
    if (isAsker && ctx.acting) fail('not-asker'); // on a sample, only the asker confirms for the asker
    if (isAsker && ctx.real && state.change.by.accountId !== ctx.accountId) fail('not-asker'); // Rovo: only for your own change
    const member = !isAsker && (await myTeams(ctx)).includes(teamId);
    if (ctx.sample && !isAsker && !member) fail('not-member');
    const members = member ? [ctx.accountId] : [];
    const options = { sample: Boolean(ctx.sample) };
    const said = yes
      ? confirm(forEngine(state), teamId, ctx.accountId, members, options)
      : decline(forEngine(state), teamId, ctx.accountId, members, reason, options);
    if (said.error) fail(said.error);

    const { id } = state.change;
    if (!(await store.addAnswer(id, teamId, { person: ctx.person, yes, reason: yes ? '' : cleanReason(reason), at: now() }))) fail('already');
    const result = await advance(state.change, 3, ctx.person);
    if (result.kind === 'none') await store.removeAnswer(id, teamId); // it had ended already
    if (result.kind === 'stale') fail('stale');
    // A confirm that leaves others to go: tell the person asking who said yes and who is still to answer.
    if (yes && result.kind === 'wait') await tellProgress(result.state, 'confirmed', { by: ctx.person, team: teamId, left: result.left }, ctx.issue);
    return view(await reread(ctx), result);
  }

  async function cancel(ctx) {
    const state = await load(await store.getWaiting(ctx.issue.id));
    if (!state) fail('not-needed');
    if (ctx.sample) await mustEdit(ctx);
    if (persona(ctx) ? ctx.acting : state.change.by.accountId !== ctx.accountId) fail('no-permission');
    const result = await close(state, { kind: 'cancelled', person: ctx.person });
    if (result.kind === 'busy') fail('busy');
    return view(await reread(ctx));
  }

  async function dismiss(ctx) {
    await mustEdit(ctx);
    await store.clearDeclined(ctx.issue.id);
    return view(ctx);
  }

  // ---- changes made outside the app --------------------------------------------------------------------------

  /** These values are right. Forgets that they were ever changed outside. */
  async function settleFields(issueId, values) {
    await store.addGood(issueId, values);
    const outside = await store.getOutside(issueId);
    if (!outside) return;
    const changes = outside.changes.filter((c) => !Object.hasOwn(values, c.field));
    if (!changes.length) await store.clearOutside(issueId);
    else if (changes.length < outside.changes.length) await store.setOutside(issueId, { ...outside, changes });
  }

  /** Outside changes to details the project still watches. One removed on the Rules page no longer counts. */
  const watchedOutside = (outside, config) => (outside?.changes ?? []).filter((c) => config.fields.some((f) => f.id === c.field));

  /**
   * The outside change still to be dealt with. Clears one whose old values are back, for example after a put back that stopped half way,
   * and one that only names details no longer watched.
   */
  async function openOutside({ issue, config }) {
    const outside = await store.getOutside(issue.id);
    if (!outside) return null;
    const changes = watchedOutside(outside, config);
    if (changes.some((c) => c.from !== (issue.values[c.field] ?? ''))) return { ...outside, changes };
    await store.clearOutside(issue.id);
    return null;
  }

  /** For the status tag and the Done check: the stored outside change, if it names a detail still watched. Reads Jira only when one is stored. */
  async function storedOutside(issueId, projectId) {
    const outside = await store.getOutside(issueId);
    if (!outside) return null;
    const project = projectId ?? (await jira.getIssue('app', issueId)).projectId;
    return watchedOutside(outside, await getConfig(project)).length ? outside : null;
  }

  /**
   * items: [{ field, from, to }] for watched fields, log = the number of this entry in the change log. issue is read as the app, after the change.
   * Jira reports late, twice, or in the wrong order. So the value now is compared with the last good value, not with the step before it.
   */
  async function recordOutside({ issue, config, items, person, log }) {
    const [before, good] = await Promise.all([store.getOutside(issue.id), store.getGood(issue.id)]);
    const flagged = new Map((before?.changes ?? []).map((c) => [c.field, c]));
    const settled = {};
    for (const { field, from, to } of items) {
      const live = issue.values[field];
      const flag = flagged.get(field);
      // An older step can arrive last. It then shows where the flagged value came from.
      const isOlder = flag && flag.from === to && flag.from !== live && !(log > flag.log);
      const base = good[field] ?? (flag && !isOlder ? flag.from : from);
      // Inside the rules nobody had to be asked, so there is nothing to report.
      const needs = live === base ? {} : check(config.rules, { ...issue.values, [field]: base }, issue.values, openKeys(issue).length > 0);
      if (Object.keys(needs).length) flagged.set(field, { field, from: base, to: live, log: flag?.from === base ? flag.log : log });
      else settled[field] = live;
    }
    if (Object.keys(settled).length) await settleFields(issue.id, settled);
    const changes = [...flagged.values()].filter((c) => !Object.hasOwn(settled, c.field));
    // The same event twice, or a step on the way: what is flagged stays as it was, with the person who did it.
    const isNew = changes.some((c) => !before?.changes.some((b) => b.field === c.field && b.from === c.from && b.to === c.to));
    if (!isNew) return;
    const at = now();
    const outside = { id: before?.id ?? newId(), started: before?.started ?? at, at: iso(at), person, changes };
    await store.setOutside(issue.id, outside);
    await store.putHistory(issue.projectId, outsideHistory(outside, issue.id, config));
  }

  async function putBack(ctx, { ask }) {
    if (ctx.acting) fail('no-permission');
    await mustEdit(ctx);
    const outside = await store.getOutside(ctx.issue.id);
    if (!outside) fail('not-needed');
    const known = outside.changes.filter((c) => ctx.config.fields.some((f) => f.id === c.field));
    const wanted = Object.fromEntries(known.map((c) => [c.field, ctx.issue.values[c.field]]));
    if (ask === true) {
      if (await store.getWaiting(ctx.issue.id)) fail('busy');
      const empty = known.find((c) => !wanted[c.field]);
      if (empty) fail('empty', { field: nameOf(ctx.config, empty.field) });
    }
    const old = Object.fromEntries(known.map((c) => [c.field, c.from]));
    const items = diff(ctx.issue.values, old).map((c) => ({ field: ctx.config.fields.find((f) => f.id === c.field), value: c.to }));
    if (items.length) await jira.setFields(ctx.issue.id, items);
    await store.addGood(ctx.issue.id, old);
    await store.putHistory(ctx.issue.projectId, outsideHistory(outside, ctx.issue.id, ctx.config, ctx.person));
    await store.clearOutside(ctx.issue.id);
    const fresh = await reread(ctx);
    return ask === true && items.length ? propose(fresh, { next: wanted }) : view(fresh);
  }

  // ---- what the screens show -----------------------------------------------------------------------------------

  const actAs = (asker, config) => [
    { as: '', name: asker, label: text('server.sample.asks') },
    ...config.teams.map((t) => ({ as: t.id, name: leadName(t), label: t.name })),
  ];
  const answerable = (teams, left, state, accountId, sample) => teams
    .filter((id) => left.includes(id) && !mayAnswer(forEngine(state), id, accountId, [accountId], { sample }));

  /**
   * TicketView. result is what advance() returned in this same request, if it ran.
   * known holds what this request has read already, so it is not read twice: state (the loaded waiting change, or null), outside, teams, declined.
   */
  async function view(ctx, result = {}, known = {}) {
    const { issue, config, accountId } = ctx;
    const sample = Boolean(ctx.sample);
    // The rules were read when the ticket was opened. A change from another project reads its own.
    const loadHere = (waiting) => load(waiting, waiting?.projectId === issue.projectId ? config : null);
    const [state, declined, outside, teams, canRemoveSamples, choices] = await Promise.all([
      Object.hasOwn(known, 'state') ? known.state : store.getWaiting(issue.id).then(loadHere),
      Object.hasOwn(known, 'declined') ? known.declined : store.getDeclined(issue.id),
      Object.hasOwn(known, 'outside') ? known.outside : store.getOutside(issue.id),
      known.teams ?? myTeams(ctx),
      // Only a sample asks Jira this, with the same check as removeSamples.
      sample ? jira.isAdmin(issue.projectId) : false,
      choicesFor(config, issue.projectId),
    ]);
    const left = !state ? [] : result.left ?? remaining(forEngine(state), openKeys(await jira.getIssue('app', issue.id)));
    const by = state?.change.by;
    const outsideNow = watchedOutside(outside, config).map((c) => ({ ...c, to: issue.values[c.field] ?? '' })).filter((c) => c.from !== c.to);
    return {
      issue: headOf(issue),
      sample,
      canRemoveSamples,
      people: sample ? actAs(ctx.sample.asker, config) : [],
      asker: by ?? (sample ? { accountId: null, name: ctx.sample.asker } : ctx.person),
      me: {
        teams,
        canAnswer: state ? answerable([...teams, ...((persona(ctx) ? !ctx.acting : by?.accountId === accountId) ? [ASKER] : [])], left, state, accountId, sample) : [],
        isAsker: persona(ctx) ? !ctx.acting : !by || by.accountId === accountId,
      },
      config: { fields: config.fields, teams: teamsFor(config, sample), rules: config.rules, buttons: config.buttons },
      values: issue.values,
      choices,
      blockers: issue.blockers.map(({ key, summary, url, done }) => ({ key, summary, url, done })),
      waiting: state && {
        id: state.change.id, by, at: state.change.at, reason: state.change.reason, changes: changesOf(state.change), needs: state.change.needs,
        answers: Object.fromEntries(Object.entries(state.answers).filter(([, a]) => a.yes).map(([id, a]) => [id, a.person])),
        left,
        mailFailed: unmailed(state),
        problem: result.kind === 'failed' ? 'jira-failed' : null,
      },
      declined: declined ? { team: declined.team, person: declined.person, reason: declined.reason, changes: declined.changes } : null,
      outside: outsideNow.length ? { person: outside.person, at: outside.at, changes: outsideNow } : null,
      saved: result.kind === 'saved' ? result.saved : null,
    };
  }

  /** advance() for screens: a failed check must not stop the screen from opening, so it is reported as 'failed'. */
  async function tryAdvance(waiting) {
    try {
      return await advance(waiting);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      console.error(`Checking change ${waiting.id} failed: ${error.message}`);
      return { kind: 'failed' };
    }
  }

  /** The ticket for the panel. Looking also finishes anything that is ready. act: false only reads. */
  async function getTicket(ctx, { act = true } = {}) {
    if (!act) return view(ctx);
    // Independent reads, side by side. The view then uses them instead of reading them again.
    const [outside, waiting, teams, declined] = await Promise.all([openOutside(ctx), store.getWaiting(ctx.issue.id), myTeams(ctx), store.getDeclined(ctx.issue.id)]);
    if (!waiting) return view(ctx, {}, { state: null, outside, teams, declined });
    const result = await tryAdvance(waiting);
    // Still waiting: advance() has just read the change with everything that belongs to it.
    if (result.kind === 'wait') return view(ctx, result, { state: result.state, outside, teams, declined });
    return view(ENDED.includes(result.kind) ? await reread(ctx) : ctx, result, { teams });
  }

  async function getOverview({ accountId, projectId, as, act = true }) {
    if (!accountId) fail('no-permission');
    const [config, open, samples] = await Promise.all([getConfig(projectId), store.listOpen(projectId), store.listSamples(projectId)]);
    const ids = open.map((r) => r.issueId);
    const [seen, all, mine] = await Promise.all([
      jira.getIssues('user', ids), jira.getIssues('app', ids), open.length ? teamsOf(accountId, config) : [],
    ]);
    const acting = config.teams.filter((t) => t.id === as).map((t) => t.id);
    const label = (issue, id) => ({ id, label: id === BLOCKERS ? openKeys(issue).join(', ') : teamName(config, id) });

    const rows = await inBatches(open.filter((r) => seen.has(r.issueId)), async ({ issueId, waiting, declined }) => {
      const issue = seen.get(issueId);
      const head = { issue: headOf(issue), teams: teamsFor(config, false) };
      if (!waiting) {
        return { ...head, by: declined.by, at: declined.at, state: 'declined', changes: declined.changes, left: [{ id: declined.team, label: declined.teamName }], canAnswer: [] };
      }
      const state = await load(waiting, config);
      if (!state) return null;
      const left = remaining(forEngine(state), openKeys(all.get(issueId) ?? issue));
      // Jira can tell us minutes late that a blocker is done, so finish what is ready right here.
      if (act && !left.length && ENDED.includes((await tryAdvance(waiting)).kind)) return null;
      const sample = (await store.getSample(issueId))?.role === 'ticket';
      return {
        ...head, by: waiting.by, at: waiting.at, state: 'waiting', changes: changesOf(waiting), changeId: waiting.id,
        left: left.map((id) => label(issue, id)),
        canAnswer: answerable([...(sample ? acting : mine), ...((sample ? !as : waiting.by.accountId === accountId) ? [ASKER] : [])], left, state, accountId, sample),
      };
    });
    const askers = samples.filter((s) => s.sample.role === 'ticket').map((s) => s.sample);
    return {
      rows: rows.filter(Boolean).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
      hasSamples: askers.length > 0,
      // Only with samples does this ask Jira, with the same check as removeSamples and the ticket panel.
      canRemoveSamples: askers.length > 0 ? await jira.isAdmin(projectId) : false,
      people: askers.length ? actAs((askers.find((s) => s.main) ?? askers[0]).asker, config) : [],
    };
  }

  /** What waiting changes still hold on to: { teams: { teamId: issueId }, fields: { fieldId: issueId } }. */
  async function inUse(projectId) {
    const used = { teams: {}, fields: {} };
    const [config, open] = await Promise.all([getConfig(projectId), store.listOpen(projectId)]);
    for (const state of await inBatches(open.filter((r) => r.waiting), (r) => load(r.waiting, config))) {
      if (!state) continue;
      for (const id of teamsIn(state.change.needs)) if (!state.answers[id]) used.teams[id] ??= state.change.issueId;
      for (const id of Object.keys(state.change.to)) used.fields[id] ??= state.change.issueId;
    }
    return used;
  }

  /** Is an open ticket blocking this one? Counts the ones this person cannot see, and does not name them. */
  const isBlocked = async (issueId) => openKeys(await jira.getIssue('app', issueId)).length > 0;

  /** How many are still open on a ticket, for the status tag. Null when nothing is waiting. */
  async function openLeft(issueId) {
    const state = await load(await store.getWaiting(issueId));
    return state && remaining(forEngine(state), openKeys(await jira.getIssue('app', issueId))).length;
  }

  return { open, getTicket, preview, propose, answer, cancel, dismiss, putBack, getOverview, getHistory, inUse, openLeft, isBlocked, storedOutside, advance, recordOutside, getConfig, view, reread, mustEdit };
}
