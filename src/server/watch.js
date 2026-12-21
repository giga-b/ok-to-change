// Jira tells us a ticket changed (sometimes minutes late, and possibly twice). Opening the ticket also catches up on its last edits. Two things matter:
// a watched detail changed without the app, and a blocking ticket became done. A move to another project ends a waiting change.
import { fromJira } from './jira.js';

const idOf = (item) => item.fieldId ?? item.field;

const CATCH_UP = 30 * 60_000; // edits this recent are checked again when the ticket is opened

export function createWatch({ store, jira, changes, text, now = Date.now }) {
  /**
   * Handles one change log entry. people caches who is who for one catch-up. rules = the project's rules, when the caller has them already.
   * Returns the ticket id when a watched detail changed.
   */
  async function handle(event, people = new Map(), rules = null) {
    if (event.selfGenerated) return null; // our own save
    const items = event.changelog?.items ?? [];
    const status = items.some((item) => idOf(item) === 'status');
    const moved = items.some((item) => idOf(item) === 'project');
    const projectId = event.issue.fields?.project?.id;
    let config = rules ?? (projectId ? await changes.getConfig(projectId) : null);
    if (config && !status && !moved && !items.some((i) => config.fields.some((f) => f.id === idOf(i)))) return null;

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
      const by = event.atlassianId;
      if (by && !people.has(by)) people.set(by, jira.person(by).catch(() => nobody));
      const person = by ? await people.get(by) : nobody;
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
    return watched.length ? issue.id : null;
  }

  async function ticketChanged(event) {
    const issueId = await handle(event);
    // Opening the ticket then skips this entry.
    const log = Number(event.changelog?.id);
    if (issueId && log) await store.addHandled(issueId, [log]);
  }

  /**
   * Reads the ticket's latest edits from Jira's change log, so an outside edit shows the moment someone opens the ticket.
   * Entries already handled are skipped. True when it handled any, so the caller reads the ticket again.
   */
  async function catchUp({ issue, config }) {
    if (!config.fields.length) return false;
    const recent = await jira.recentChanges(issue.id, config.fields.map((f) => f.id), now() - CATCH_UP);
    if (!recent.length) return false;
    const handled = await store.getHandled(issue.id);
    const fresh = recent.filter((h) => !handled.includes(h.id));
    if (!fresh.length) return false;
    const people = new Map();
    for (const h of fresh) {
      await handle({ issue: { id: issue.id, fields: { project: { id: issue.projectId } } }, changelog: { id: h.id, items: h.items }, atlassianId: h.accountId ?? undefined }, people, config);
    }
    await store.addHandled(issue.id, fresh.map((h) => h.id));
    return true;
  }

  return { ticketChanged, catchUp };
}
