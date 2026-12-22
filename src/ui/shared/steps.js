// The getting-started steps, shared by the Get started page and the project page's first view.
// Whether each one is done comes from the server (getProgress), from what is really saved.
export const STEPS = ['open', 'template', 'groups', 'try', 'rovo'];
export const OPTIONAL = ['rovo'];

/** The step to do next: the first one not done, an optional one only when every other is done. Null when all are done. */
export function nextStep(done = {}) {
  return STEPS.find((k) => !done[k] && !OPTIONAL.includes(k)) ?? STEPS.find((k) => !done[k]) ?? null;
}

/** Each step with its number and state: done, now (the next to do) or next. */
export function stepStates(done = {}) {
  const now = nextStep(done);
  return STEPS.map((key, i) => ({ key, n: i + 1, state: done[key] ? 'done' : key === now ? 'now' : 'next', optional: OPTIONAL.includes(key) }));
}

/** How many are done, out of all of them. keys: the steps, such as Get started's own five. */
export const doneCount = (done = {}, keys = STEPS) => keys.filter((k) => done[k]).length;

/** Every project to pick from, set up or not, by name. */
export function pickable({ setUp = [], others = [] } = {}) {
  return [...setUp, ...others].map((p) => ({ label: `${p.name} (${p.key})`, value: p.key })).sort((a, b) => a.label.localeCompare(b.label));
}

/** The project to show first: the one they came from, or one that is set up, so its progress means something, or else the first one. */
export function firstPick({ setUp = [], from = null } = {}, options = []) {
  return options.find((o) => o.value === from) ?? options.find((o) => o.value === setUp[0]?.key) ?? options[0] ?? null;
}

// While Rovo works in the side panel, the steps are read again every few seconds: for a few minutes after the page
// opens, and for longer after Ask Rovo is pressed. Never once every step is done, and never for ever.
export const POLL_MS = 5_000;
export const POLL_AFTER_LOAD_MS = 5 * 60_000;
export const POLL_AFTER_ASK_MS = 10 * 60_000;

/** Read the steps again now? now, loadedAt and askedAt (0 for never) in ms; done as from getProgress, over keys. */
export function shouldPoll({ now, loadedAt, askedAt = 0, done, keys = STEPS }) {
  if (!done || doneCount(done, keys) === keys.length) return false;
  return now - loadedAt < POLL_AFTER_LOAD_MS || (askedAt > 0 && now - askedAt < POLL_AFTER_ASK_MS);
}

/** The steps done in after that were not done in before. */
export const newlyDone = (before, after) => STEPS.filter((k) => after?.[k] && !before?.[k]);
