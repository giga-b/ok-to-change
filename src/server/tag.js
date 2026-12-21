// The status tag on the ticket (dynamicProperties of jira:issueContext). Same order as the panel: outside, waiting, declined.
export function createTag({ store, changes, text }) {
  const tag = (label, type) => ({ status: { type: 'lozenge', value: { label, type } } });
  return async function statusTag(payload) {
    const id = String(payload.extension.issue.id);
    // A detail removed on the Rules page no longer counts.
    if (await changes.storedOutside(id, payload.extension.project?.id)) return tag(text('server.tag.outside'), 'removed');
    const left = await changes.openLeft(id);
    if (left !== null) return tag(text('server.tag.waiting', { count: left }), 'moved');
    if (await store.getDeclined(id)) return tag(text('server.tag.declined'), 'removed');
    return tag(text('server.tag.idle'), 'default');
  };
}
