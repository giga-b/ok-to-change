// All app storage. kvs.get is strictly consistent, kvs.query is eventually consistent (Forge "Key-Value Store" page),
// so lists only point at records and every record is read again with get before it is used.
// Limits: value 240 KiB, key 500 characters of [a-zA-Z0-9:._\s-#], page size below 100.
import { GENESIS, MAX_CHECK, nextLink } from './trail.js';

const PAGE = 50;
const LAST = 9_999_999_999_999;
const HANDLED = 100; // change log ids kept per ticket

const key = {
  config: (project) => `config:${project}`,
  configVersion: (project, version) => `config-version:${project}:${version}`,
  waiting: (issue) => `waiting:${issue}`,
  declined: (issue) => `declined:${issue}`,
  outside: (issue) => `outside:${issue}`,
  good: (issue) => `good:${issue}`,
  handled: (issue) => `handled:${issue}`,
  sample: (issue) => `sample:${issue}`,
  answer: (change, team) => `answer:${change}:${team}`,
  needs: (change) => `needs:${change}`,
  mail: (change) => `mail:${change}`,
  outcome: (change) => `outcome:${change}`,
  open: (project, change) => `open:${project}:${change}`,
  samples: (project, issue) => `samples:${project}:${issue}`,
  chain: (project, seq) => `chain:${project}:${String(seq).padStart(10, '0')}`,
  chainHead: (project) => `chain-head:${project}`,
  history: (project, at, id) => `history:${project}:${String(LAST - at).padStart(13, '0')}:${id}`,
  tips: (account) => `tips:${account}`,
  cameFrom: (account) => `came-from:${account}`,
  whatIf: (account, issue) => `whatif:${account}:${issue}`,
  rovoUsed: (account) => `rovo-used:${account}`,
  demo: 'demo-project',
};

export function createStore({ kvs, beginsWith, newId, now = Date.now }) {
  /** Writes only when the key is free. True when this call won. */
  async function claim(name, value, options = {}) {
    const claimId = newId();
    try {
      await kvs.set(name, { ...value, claimId }, { ...options, keyPolicy: 'FAIL_IF_EXISTS' });
      return true;
    } catch (error) {
      // The docs do not name the "already exists" error, so the stored value decides who won.
      const found = await kvs.get(name);
      if (found === undefined) throw error;
      return found.claimId === claimId;
    }
  }

  async function list(prefix, max) {
    const out = [];
    let cursor;
    do {
      let query = kvs.query().where('key', beginsWith(prefix)).limit(PAGE);
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      out.push(...page.results.map((r) => r.value));
      cursor = page.nextCursor;
    } while (cursor && out.length < max);
    return out.slice(0, max);
  }

  const remove = (names) => Promise.all(names.map((name) => kvs.delete(name)));

  return {
    // ---- rules, one per project -------------------------------------------------------------
    async getConfig(project) {
      let config = await kvs.get(key.config(project));
      // A save writes its version key first. If it stopped half way, finish it here.
      for (;;) {
        const next = await kvs.get(key.configVersion(project, (config?.version ?? 0) + 1));
        if (!next) return config ?? null;
        config = next.config;
        await kvs.set(key.config(project), config);
      }
    },
    /** Every project with saved rules: [{ projectId, config }]. The list may lag a moment behind a save. */
    async listConfigs(max = 100) {
      const out = [];
      let cursor;
      do {
        let query = kvs.query().where('key', beginsWith('config:')).limit(PAGE);
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        out.push(...page.results.map((r) => ({ projectId: r.key.slice('config:'.length), config: r.value })));
        cursor = page.nextCursor;
      } while (cursor && out.length < max);
      return out.slice(0, max);
    },
    /** Saves version + 1. False when somebody else saved that version first. */
    async saveConfig(project, config) {
      const version = config.version + 1;
      const next = { ...config, version };
      const won = await claim(key.configVersion(project, version), { config: next }, { ttl: { unit: 'DAYS', value: 30 } });
      if (!won) return null;
      await kvs.set(key.config(project), next);
      return next;
    },

    // ---- the one waiting change per ticket --------------------------------------------------
    getWaiting: (issue) => kvs.get(key.waiting(issue)),
    async createWaiting(change) {
      // The list entry goes first: an entry without a change is ignored, a change without an entry would be invisible.
      await kvs.set(key.open(change.projectId, change.id), { issueId: change.issueId, changeId: change.id });
      const won = await claim(key.waiting(change.issueId), change);
      if (!won) await kvs.delete(key.open(change.projectId, change.id));
      return won;
    },
    /** Clears a finished change. keepListed leaves it in the project list, for a declined one. */
    async clearWaiting(change, needIds, { keepListed = false } = {}) {
      const current = await kvs.get(key.waiting(change.issueId));
      if (current?.id === change.id) await kvs.delete(key.waiting(change.issueId));
      await remove([
        ...needIds.map((id) => key.answer(change.id, id)),
        key.needs(change.id), key.mail(change.id),
        ...(keepListed ? [] : [key.open(change.projectId, change.id)]),
      ]);
      await kvs.delete(key.outcome(change.id));
    },

    async getAnswers(change, teamIds) {
      const found = await Promise.all(teamIds.map((id) => kvs.get(key.answer(change, id))));
      return Object.fromEntries(teamIds.map((id, i) => [id, found[i]]).filter(([, a]) => a));
    },
    addAnswer: (change, team, answer) => claim(key.answer(change, team), answer),
    removeAnswer: (change, team) => kvs.delete(key.answer(change, team)),

    getNeeds: async (change) => (await kvs.get(key.needs(change))) ?? {},
    setNeeds: (change, needs) => kvs.set(key.needs(change), needs),
    getMail: async (change) => (await kvs.get(key.mail(change))) ?? {},
    setMail: (change, mail) => kvs.set(key.mail(change), mail),

    // ---- how a change ends. Only the winner of this key may save, decline or cancel ----------
    getOutcome: (change) => kvs.get(key.outcome(change)),
    claimOutcome: (change, outcome) => claim(key.outcome(change), outcome),
    setOutcome: (change, outcome) => kvs.set(key.outcome(change), outcome),
    releaseOutcome: (change) => kvs.delete(key.outcome(change)),
    /** One email to the person asking per step of a change (a team's confirm, the decline, the save). True when this call won. */
    claimTold: (change, step) => claim(`told:${change}:${step}`, {}, { ttl: { unit: 'DAYS', value: 30 } }),
    /** One rescuer per minute may take over a save that stopped half way. */
    claimRescue: (change, minute) => claim(`rescue:${change}:${minute}`, {}, { ttl: { unit: 'HOURS', value: 1 } }),

    // ---- other facts about a ticket ----------------------------------------------------------
    getDeclined: (issue) => kvs.get(key.declined(issue)),
    setDeclined: (issue, declined) => kvs.set(key.declined(issue), declined),
    async clearDeclined(issue) {
      const declined = await kvs.get(key.declined(issue));
      if (!declined) return;
      await remove([key.declined(issue), key.open(declined.projectId, declined.id)]);
    },
    getOutside: (issue) => kvs.get(key.outside(issue)),
    setOutside: (issue, outside) => kvs.set(key.outside(issue), outside),
    clearOutside: (issue) => kvs.delete(key.outside(issue)),
    /** The last value of each detail that was saved here or needed nobody. A late Jira event is compared with it. */
    getGood: async (issue) => (await kvs.get(key.good(issue))) ?? {},
    async addGood(issue, values) {
      const before = (await kvs.get(key.good(issue))) ?? {};
      await kvs.set(key.good(issue), { ...before, ...values }, { ttl: { unit: 'DAYS', value: 7 } });
    },

    /** Every open item in a project: [{ issueId, waiting | null, declined | null }]. */
    async listOpen(project, max = 500) {
      const entries = await list(`open:${project}:`, max);
      const rows = await Promise.all(entries.map(async ({ issueId, changeId }) => {
        const [waiting, declined] = await Promise.all([kvs.get(key.waiting(issueId)), kvs.get(key.declined(issueId))]);
        return { issueId, waiting: waiting?.id === changeId ? waiting : null, declined: declined?.id === changeId ? declined : null };
      }));
      return rows.filter((r) => r.waiting || r.declined);
    },

    /** Change log entries of a ticket that were already checked, so opening it does not check them again. */
    getHandled: async (issue) => (await kvs.get(key.handled(issue)))?.ids ?? [],
    async addHandled(issue, ids) {
      const before = (await kvs.get(key.handled(issue)))?.ids ?? [];
      // A list, not only the highest id: Jira can send a later edit before an earlier one.
      const all = [...new Set([...ids, ...before])].sort((a, b) => b - a).slice(0, HANDLED);
      // The panel looks back 30 minutes, so an hour is plenty.
      await kvs.set(key.handled(issue), { ids: all }, { ttl: { unit: 'HOURS', value: 1 } });
    },

    // ---- history ----------------------------------------------------------------------------
    /**
     * started is in the key, so the same item written twice stays one row. Newest first when listed.
     * Every write also adds a link to the project's hash chain (see trail.js). The link is claimed first, so two writes
     * at once cannot take the same number: the loser reads the winner's link and takes the next one.
     * If a run stops between the link and the entry, the check reports that entry as missing.
     */
    async putHistory(project, item) {
      let head = (await kvs.get(key.chainHead(project))) ?? { seq: 0, hash: GENESIS };
      for (;;) {
        // The head is a shortcut and may lag behind. A link already past it moves it on.
        const ahead = await kvs.get(key.chain(project, head.seq + 1));
        if (ahead) { head = { seq: ahead.seq, hash: ahead.hash }; continue; }
        const link = nextLink(head, item, now());
        if (await claim(key.chain(project, link.seq), link)) {
          await kvs.set(key.history(project, item.started, item.id), { ...item, seq: link.seq, prev: link.prev, hash: link.hash });
          await kvs.set(key.chainHead(project), { seq: link.seq, hash: link.hash });
          return link;
        }
      }
    },
    /** Everything the check reads, up to max of each. capped: there was more. */
    async readTrail(project, max = MAX_CHECK) {
      const [links, entries, head] = await Promise.all([list(`chain:${project}:`, max + 1), list(`history:${project}:`, max + 1), kvs.get(key.chainHead(project))]);
      return { links: links.slice(0, max), entries: entries.slice(0, max), head: head ?? null, capped: links.length > max || entries.length > max };
    },
    listHistory: (project, max = 200) => list(`history:${project}:`, max),

    // ---- sample tickets. This list, not the ticket, decides what a sample is -------------------
    getSample: async (issue) => (await kvs.get(key.sample(issue))) ?? null,
    async addSample(project, issue, sample) {
      await kvs.set(key.samples(project, issue), { issueId: issue });
      await kvs.set(key.sample(issue), sample);
    },
    removeSample: (project, issue) => remove([key.sample(issue), key.samples(project, issue), key.outside(issue), key.good(issue)]),
    async listSamples(project) {
      const ids = await list(`samples:${project}:`, 200);
      const found = await Promise.all(ids.map(async ({ issueId }) => ({ issueId, sample: await kvs.get(key.sample(issueId)) })));
      return found.filter((s) => s.sample);
    },

    // ---- tips, per person --------------------------------------------------------------------
    getTips: async (account) => (await kvs.get(key.tips(account))) ?? [],
    setTips: (account, hidden) => kvs.set(key.tips(account), hidden),
    // The project someone opened Get started from, so it opens on that project. Kept for an hour.
    noteCameFrom: (account, projectId) => kvs.set(key.cameFrom(account), { projectId }, { ttl: { value: 1, unit: 'HOURS' } }),
    getCameFrom: async (account) => (await kvs.get(key.cameFrom(account)))?.projectId ?? null,

    // ---- Rovo: the last what-if per person and ticket, and whether a person has used Rovo ----------
    // Kvs drops an expired key late (up to 48 hours), so the reader checks the time in the value too.
    noteWhatIf: (account, issue, note) => kvs.set(key.whatIf(account, issue), note, { ttl: { value: 1, unit: 'HOURS' } }),
    getWhatIf: async (account, issue) => (await kvs.get(key.whatIf(account, issue))) ?? null,
    clearWhatIf: (account, issue) => kvs.delete(key.whatIf(account, issue)),
    // ---- the demo project Get started makes, one per site: { projectId, key } -------------------------
    getDemo: async () => (await kvs.get(key.demo)) ?? null,
    setDemo: (demo) => kvs.set(key.demo, demo),
    hasUsedRovo: async (account) => Boolean(await kvs.get(key.rovoUsed(account))),
    async noteRovoUsed(account) {
      if (!(await kvs.get(key.rovoUsed(account)))) await kvs.set(key.rovoUsed(account), { at: now() });
    },
  };
}
