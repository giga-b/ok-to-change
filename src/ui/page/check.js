// What the "Check the record" button says, from verifyHistory's answer. Keys and params only; the screen adds the words.

/** The short tag under a row: #seq and the first 8 characters of its hash. Null for a row not in the record. */
export const chainTag = (row) => (row.seq && typeof row.hash === 'string' ? { seq: row.seq, hash: row.hash.slice(0, 8) } : null);

/** result = { ok, checked, unchained, capped, brokenAt }. when(at) turns a time into words. Returns [{ tone, key, params }]. */
export function checkLines(result, when) {
  const lines = [];
  if (result.ok) {
    lines.push(result.checked
      ? { tone: 'good', key: result.checked === 1 ? 'page.history.check.okOne' : 'page.history.check.ok', params: { count: result.checked } }
      : { tone: 'info', key: 'page.history.check.empty', params: {} });
  } else {
    const b = result.brokenAt;
    lines.push(b.seq
      ? { tone: 'bad', key: 'page.history.check.broken', params: { seq: b.seq, when: b.at ? when(b.at) : '?' } }
      : { tone: 'bad', key: 'page.history.check.slipped', params: { when: b.at ? when(b.at) : '?' } });
  }
  if (result.unchained) lines.push({ tone: 'quiet', key: result.unchained === 1 ? 'page.history.check.unchainedOne' : 'page.history.check.unchained', params: { count: result.unchained } });
  if (result.capped) lines.push({ tone: 'quiet', key: 'page.history.check.capped', params: { count: result.checked } });
  return lines;
}
