// jira:workflowValidator function. Refuses the move while a change is waiting or was made without asking.
// It reads app storage, not a property on the ticket, because anyone who can edit a ticket can clear a property.
export function createDone({ store, text }) {
  return async function checkDone({ issue }) {
    if (!issue?.id) return { result: true }; // the ticket is only just being created
    const id = String(issue.id);
    if (await store.getWaiting(id)) return { result: false, errorMessage: text('server.done.waiting') };
    if (await store.getOutside(id)) return { result: false, errorMessage: text('server.done.outside') };
    return { result: true };
  };
}
