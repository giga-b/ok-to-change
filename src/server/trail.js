// The hash chain behind History. Tamper-evident, not tamper-proof: anyone who can rewrite all of the app's storage
// could rebuild the whole chain. What it does catch is a change to part of it: an entry edited, deleted or slipped in.
//
// Every history write adds one link: chain:{project}:{seq} = { seq, prev, id, itemHash, at, hash }.
// hash = SHA-256 of the canonical JSON of { seq, prev, id, itemHash, at }, so it covers the entry's content, its place and the link before it.
// The entry itself carries { seq, prev, hash } of its newest link. An entry can be written again (put back, a finish run twice);
// each write adds a link, and the entry on show must match the newest link for its id.
import { createHash } from 'node:crypto';

export const GENESIS = '0'.repeat(64);
export const CHAIN_FIELDS = ['seq', 'prev', 'hash'];
export const MAX_CHECK = 2000;

/** JSON with keys sorted at every level, so the same content always gives the same text. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** The entry without its chain fields: what was recorded. */
export const content = (entry) => Object.fromEntries(Object.entries(entry).filter(([k]) => !CHAIN_FIELDS.includes(k)));
export const itemHashOf = (entry) => sha256(canonical(content(entry)));
export const linkHashOf = ({ seq, prev, id, itemHash, at }) => sha256(canonical({ seq, prev, id, itemHash, at }));

/** The next link after head ({ seq, hash }). */
export function nextLink(head, item, at) {
  const link = { seq: head.seq + 1, prev: head.hash, id: item.id, itemHash: itemHashOf(item), at };
  return { ...link, hash: linkHashOf(link) };
}

/**
 * Walks the chain and the entries on show. links: every chain link, entries: every history entry, head: { seq, hash } or null.
 * Returns { ok, checked, unchained, capped, brokenAt: { seq, id, at } | null }, brokenAt being the first place that does not match.
 */
export function verify({ links, entries, head, capped = false }) {
  const breaks = [];
  const broken = (seq, id) => breaks.push({ seq, id });
  const bySeq = new Map();
  for (const link of links) {
    if (bySeq.has(link.seq)) broken(link.seq, link.id); // two links with one number: a fork or an insert
    else bySeq.set(link.seq, link);
  }
  const last = Math.max(0, ...bySeq.keys());

  // 1. The chain itself: numbered 1, 2, 3 ... with no gap, each pointing at the one before, each hash right.
  const newest = new Map(); // id -> newest link
  let prev = GENESIS;
  for (let seq = 1; seq <= last; seq += 1) {
    const link = bySeq.get(seq);
    if (!link) { broken(seq, null); prev = null; continue; } // deleted
    if ((prev !== null && link.prev !== prev) || linkHashOf(link) !== link.hash) broken(seq, link.id);
    prev = link.hash;
    newest.set(link.id, link);
  }
  // The head is written after each link, so it may lag by one write, but never be ahead.
  if (head && head.seq > last) broken(last + 1, null);

  // 2. What History shows must be what was recorded.
  const since = bySeq.get(1)?.at ?? null;
  const shown = new Set();
  let unchained = 0;
  for (const entry of entries) {
    if (entry.seq === undefined) {
      // Written before the chain started. One started after it is not in the record, so it was slipped in.
      if (since !== null && entry.started >= since) broken(null, entry.id);
      else unchained += 1;
      continue;
    }
    shown.add(entry.id);
    const link = newest.get(entry.id);
    if (!link || link.itemHash !== itemHashOf(entry)) broken(entry.seq, entry.id);
  }
  // 3. Every recorded entry is still there.
  for (const link of newest.values()) if (!shown.has(link.id)) broken(link.seq, link.id);

  const entryOf = new Map(entries.map((e) => [e.id, e]));
  const first = breaks.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity))[0];
  const brokenAt = first ? { seq: first.seq, id: first.id, at: entryOf.get(first.id)?.at ?? bySeq.get(first.seq)?.at ?? null } : null;
  return { ok: !brokenAt, checked: bySeq.size, unchained, capped, brokenAt };
}
