// Sample tickets. Our own list in app storage says what a sample is. The mark on the ticket is a second lock:
// a ticket is deleted only when it is on the list and carries the mark.
import { check } from '../engine/engine.js';
import { fail } from './jira.js';
import { TEMPLATES } from './setup.js';

const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

export function createSample({ store, jira, text, changes, setup, syncScreen, newId, now = Date.now }) {
  const personOf = (id) => ({ accountId: null, name: text(`server.sample.person.${id}`) });

  async function addTicket(project, name, def, { config, fieldIds }) {
    const word = (key) => text(`server.template.${name}.ticket.${def.key}.${key}`);
    const value = (v) => setup.valueOf(name, v);
    const make = async (summary, info, items) => {
      const issue = await jira.createSample(project, summary, items);
      await store.addSample(project.id, issue.id, { template: name, ...info });
      return issue;
    };
    const by = personOf(def.asker);
    const blocker = await make(word('blocker'), { role: 'blocker' });
    const values = Object.fromEntries(Object.entries(def.values).map(([key, v]) => [fieldIds[key], value(v)]));
    const items = config.fields.filter((f) => f.id in values).map((field) => ({ field, value: values[field.id] }));
    // Jira's own fields go in with the new ticket where Jira lets them, so it never shows a first value being changed.
    const ticket = await make(word('title'), { role: 'ticket', main: Boolean(def.main), asker: by.name, blockerId: blocker.id, fieldIds }, items);
    await jira.linkBlocker(blocker.key, ticket.key);
    const rest = items.filter((i) => !ticket.set.includes(i.field.id));
    if (rest.length) await jira.setFields(ticket.id, rest);
    if (def.blockerDone) await jira.finishIssue(blocker.id);

    for (const past of def.past ?? []) await store.putHistory(project.id, pastItem(past, { by, ticket, value, config, fieldIds }));
    if (!def.pending) return;
    const field = fieldIds[def.pending.field];
    const to = { [field]: value(def.pending.to) };
    const needs = check(config.rules, values, { ...values, ...to }, !def.blockerDone);
    if (!Object.keys(needs).length) return; // the admin has changed the rules, so nobody would be asked
    const started = now() - def.pending.hours * HOUR;
    await store.createWaiting({
      id: newId(), issueId: ticket.id, projectId: project.id, sample: true, by, at: iso(started), started, reason: '', from: { [field]: values[field] }, to, needs,
    });
  }

  function pastItem(past, { by, ticket, value, config, fieldIds }) {
    const at = now() - past.days * 24 * HOUR;
    const team = config.teams.find((t) => t.id === past.team);
    const person = team && { accountId: null, name: team.sampleName ?? team.name };
    const status = !past.team ? 'saved' : past.yes ? 'changed' : 'declined';
    const note = status === 'declined' ? text('server.sample.pastNo') : '';
    const steps = [];
    if (person) {
      steps.push({ at: iso(at - 2 * HOUR), code: 'asked', person: by, note: '' });
      steps.push({ at: iso(at), code: past.yes ? 'confirmed' : 'declined', person, note: past.yes ? team.name : note });
    }
    if (status !== 'declined') steps.push({ at: iso(at), code: status, person: by, note: '' });
    return {
      // seeded: made up with the samples, so the Get started steps do not count it as a change someone tried.
      id: newId(), started: at, at: iso(at), issueId: ticket.id, status, by, answered: person ? [person] : [], note, steps, seeded: true,
      changes: [{ field: config.fields.find((f) => f.id === fieldIds[past.field]).name, from: value(past.from), to: value(past.to) }],
    };
  }

  async function addSamples(projectId, name) {
    await setup.mustAdmin(projectId);
    if (typeof name !== 'string' || !Object.hasOwn(TEMPLATES, name)) fail('not-found');
    if ((await store.listSamples(projectId)).some((s) => s.sample.template === name)) fail('already');
    const project = await jira.getProject(projectId);
    const ready = await setup.ensureTemplate(project, name);
    const { tickets } = TEMPLATES[name];
    const done = await Promise.allSettled(tickets.map((def) => addTicket(project, name, def, ready)));
    const failed = done.find((d) => d.status === 'rejected');
    // What was made is on the list already, so "remove" can clean up after a half finished add.
    if (failed) throw failed.reason;
    await syncScreen(projectId, ready.config.fields);
    return { added: tickets.length, notes: ready.notes };
  }

  async function removeSamples(projectId) {
    await setup.mustAdmin(projectId);
    const samples = await store.listSamples(projectId);
    const done = await Promise.allSettled(samples.map(async ({ issueId, sample }) => {
      const marked = await jira.isMarkedSample(issueId);
      if (marked) await jira.deleteIssue(issueId);
      const waiting = await store.getWaiting(issueId);
      if (waiting) await store.clearWaiting(waiting, Object.keys(waiting.needs));
      await store.clearDeclined(issueId);
      await store.removeSample(projectId, issueId);
      return marked && sample.role === 'ticket';
    }));
    const failed = done.find((d) => d.status === 'rejected');
    if (failed) throw failed.reason;
    return { removed: done.filter((d) => d.value).length };
  }

  async function mustSample(ctx) {
    if (!ctx.sample) fail('not-sample');
    await changes.mustEdit(ctx);
  }

  async function finishBlocker(ctx) {
    await mustSample(ctx);
    const { blockerId } = ctx.sample;
    if ((await store.getSample(blockerId))?.role !== 'blocker') fail('not-found');
    await jira.finishIssue(blockerId);
    return changes.getTicket(await changes.reread(ctx));
  }

  async function changeOutside(ctx) {
    await mustSample(ctx);
    const { outside } = TEMPLATES[ctx.sample.template];
    const field = ctx.config.fields.find((f) => f.id === ctx.sample.fieldIds[outside.field]);
    if (!field) fail('not-found');
    const from = ctx.issue.values[field.id];
    const value = setup.valueOf(ctx.sample.template, outside.value);
    if (from === value) fail('same');
    await jira.setFields(ctx.issue.id, [{ field, value }]);
    const issue = await jira.getIssue('app', ctx.issue.id, ctx.config.fields);
    // This event comes from the app itself, so the Jira trigger skips it. Report it here.
    await changes.recordOutside({ issue, config: ctx.config, items: [{ field: field.id, from }], person: personOf('ian') });
    return changes.getTicket(await changes.reread(ctx));
  }

  return { addSamples, removeSamples, finishBlocker, changeOutside };
}
