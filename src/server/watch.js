// Jira tells us a ticket changed (sometimes minutes late, and possibly twice). Opening the ticket also catches up on its last edits. Two things matter:
// a watched detail changed without the app, and a blocking ticket became done. A move to another project ends a waiting change.
import { fromJira } from './jira.js';

const idOf = (item) => item.fieldId ?? item.field;

const CATCH_UP = 30 * 60_000; // edits this recent are checked again when the ticket is opened

export function createWatch({ store, jira, changes, text, now = Date.now }) {
  async function ticketChanged(event) {
    if (event.selfGenerated) return; // our own save
    const items = event.changelog?.items ?? [];
    const status = items.some((item) => idOf(item) === 'status');
    const moved = items.some((item) => idOf(item) === 'project');
    const projectId = event.issue.fields?.project?.id;
    let config = projectId ? await changes.getConfig(projectId) : null;
    if (config && !status && !moved && !items.some((i) => config.fields.some((f) => f.id === idOf(i)))) return;

    let issue = await jira.getIssue('app', event.issue.id, config?.fields);
    if (!config || issue.projectId !== String(projectId)) {
      config = await changes.getConfig(issue.projectId);
      issue = await jira.getIssue('app', event.issue.id, config.fields);
    }

    const watched = items.flatMap((item) => {
      const field = config.fields.find((f) => f.id === idOf(item));
      return field ? [{ field: field.id, from: fromJira(field, item.from ?? item.fromString), to: fromJira(field, item.to ?? (Object.hasOwn(item, 'toString') ? item.toString : null)) }] : [];
    });
    const again = new Set(moved ? [issue.id] : []);
    if (watched.length) {
      // Without a name the change still has to be flagged.
      const nobody = { accountId: event.atlassianId ?? null, name: text('server.someone') };
      const person = event.atlassianId ? await jira.person(event.atlassianId).catch(() => nobody) : nobody;
      await changes.recordOutside({ issue, config, items: watched, person, log: Number(event.changelog.id) || undefined });
      again.add(issue.id); // a change waiting on this value is now out of date
    }
    if (status && issue.done) issue.blocks.forEach((id) => again.add(id));

    const done = await Promise.allSettled([...again].map(async (id) => {
      const waiting = await store.getWaiting(id);
      if (waiting) await changes.advance(waiting);
    }));
    const failed = done.find((d) => d.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** Reads the ticket's latest edits from Jira's change log, so an outside edit shows the moment someone opens the ticket. */
  async function catchUp({ issue, config }) {
    if (!config.fields.length) return;
    const recent = await jira.recentChanges(issue.id, config.fields.map((f) => f.id), now() - CATCH_UP);
    for (const h of recent) {
      await ticketChanged({ issue: { id: issue.id, fields: { project: { id: issue.projectId } } }, changelog: { id: h.id, items: h.items }, atlassianId: h.accountId ?? undefined });
    }
  }

  return { ticketChanged, catchUp };
}
