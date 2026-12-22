// Every call the screens can make, and the place where the server parts are put together.
import api, { getAppContext, i18n } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { createChanges } from './changes.js';
import { createConfluence } from './confluence.js';
import { createDone } from './done.js';
import { AppError, createJira, fail } from './jira.js';
import { findLinks, forgeApi } from './links.js';
import { accountOf } from './rovo.js';
import { answerSetup, createRovoSetup } from './rovo-setup.js';
import { createRovoTicket } from './rovo-ticket.js';
import { createSample } from './sample.js';
import { moduleId, syncScreen } from './screen.js';
import { createSetup } from './setup.js';
import { createStart } from './start.js';
import { createStore } from './store.js';
import { createTag } from './tag.js';
import { verify } from './trail.js';
import { createWatch } from './watch.js';

const isIssue = (v) => typeof v === 'string' && /^(\d{1,20}|[A-Za-z]\w*-\d{1,20})$/.test(v);

/** Joins the parts. Tests pass fakes for kvs, request, syncScreen, links, pages and log. */
/** Where Jira shows the Get started page, built from this app's own ids as Forge gives them at run time. */
export const startUrl = (app) => (app?.appId && app?.environmentId ? `/jira/settings/apps/get-started/${app.appId}/${app.environmentId}` : null);

export function createServer({ kvs: storage, beginsWith, request, typeId, text, syncScreen: sync, links, pages, app = null, newId = randomUUID, now = Date.now, log = console.log }) {
  // One server per request, so this counts the Jira calls of one request. Only for the timing line in the log.
  let jiraCalls = 0;
  const counted = (...args) => { jiraCalls += 1; return request(...args); };
  const store = createStore({ kvs: storage, beginsWith, newId, now });
  const jira = createJira({ request: counted, typeId });
  const changes = createChanges({ store, jira, text, newId, now });
  const watch = createWatch({ store, jira, changes, text, now });
  const setup = createSetup({ store, jira, text, changes, syncScreen: sync, now });
  const done = createDone({ store, changes, text });
  const sample = createSample({ store, jira, text, changes, setup, syncScreen: sync, newId, now });
  const confluence = createConfluence({ store, jira, changes, text, pages });
  const start = createStart({ store, jira, sample, text });

  /** The ticket comes from Jira's own context. Only the page, which has none, may name one, and it is read as the user. */
  function ticket({ payload, context }) {
    const { issue, project } = context.extension ?? {};
    const issueId = issue?.id ?? (isIssue(payload.issueId) ? payload.issueId : null);
    return changes.open({ accountId: context.accountId, issueId, projectId: project?.id, as: payload.as });
  }
  /** The id of the project on screen, only when this person can see it. */
  async function project({ context }) {
    if (!context.accountId) fail('no-permission');
    const id = context.extension?.project?.id;
    if (!id) fail('not-found');
    return (await jira.getProject(id)).id;
  }
  /** The same, or the project named in the payload when there is no project on screen. Read as the user either way. */
  async function projectOrKey(req) {
    const key = req.payload.projectKey;
    if (req.context.extension?.project?.id || typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(key)) return project(req);
    if (!req.context.accountId) fail('no-permission');
    return (await jira.getProject(key)).id;
  }
  /** Walks the History hash chain. Same right as reading History: the person can see the project. */
  async function verifyHistory(req) {
    const result = verify(await store.readTrail(await projectOrKey(req)));
    const at = result.brokenAt?.at;
    return { ...result, brokenAt: result.brokenAt && { ...result.brokenAt, at: typeof at === 'number' ? new Date(at).toISOString() : at } };
  }

  /** A late or lost event must not hide an outside edit, so the panel looks for itself. If that fails, the event still comes. */
  async function catchUp(ctx) {
    try {
      return await watch.catchUp(ctx);
    } catch (error) {
      console.error(`Catching up on ${ctx.issue.id} failed: ${error.message}`);
      return false;
    }
  }
  /** One line per panel load, to see in the logs how long it took. */
  async function timed(name, work) {
    const started = Date.now();
    const { line, value } = await work();
    log(`${name} ${line} took ${Date.now() - started} ms with ${jiraCalls} Jira calls`);
    return value;
  }

  const calls = {
    /** payload.quick: show the ticket without catching up first. The panel then calls catchUp, so its first look comes sooner. */
    getTicket: (req) => timed('getTicket', async () => {
      let ctx = await ticket(req);
      const quick = req.payload.quick === true;
      const caught = !quick && (await catchUp(ctx));
      // Catching up may have saved or ended a waiting change, so show the values as they are now.
      if (caught) ctx = await changes.reread(ctx);
      return { line: `${ctx.issue.id}${quick ? ' (quick)' : ''}${caught ? ' (caught up)' : ''}`, value: await changes.getTicket(ctx) };
    }),
    /** Catches up on the ticket's latest edits. { changed: false }, or { changed: true, view } with the ticket as it is now. */
    catchUp: (req) => timed('catchUp', async () => {
      const ctx = await ticket(req);
      if (!(await catchUp(ctx))) return { line: `${ctx.issue.id} (nothing new)`, value: { changed: false } };
      return { line: `${ctx.issue.id} (changed)`, value: { changed: true, view: await changes.getTicket(await changes.reread(ctx)) } };
    }),
    preview: async (req) => changes.preview(await ticket(req), req.payload),
    propose: async (req) => changes.propose(await ticket(req), req.payload),
    answer: async (req) => changes.answer(await ticket(req), req.payload),
    cancel: async (req) => changes.cancel(await ticket(req)),
    putBack: async (req) => changes.putBack(await ticket(req), req.payload),
    dismiss: async (req) => changes.dismiss(await ticket(req)),
    sampleFinishBlocker: async (req) => sample.finishBlocker(await ticket(req)),
    sampleChangeOutside: async (req) => sample.changeOutside(await ticket(req)),
    getLinks: async (req) => {
      const { issue, config } = await ticket(req);
      const wanted = Array.isArray(req.payload.fields) ? req.payload.fields : [];
      return { items: await links({ issueId: issue.id, values: issue.values, fields: config.fields.filter((f) => wanted.includes(f.id)) }) };
    },
    getOverview: async (req) => changes.getOverview({ accountId: req.context.accountId, projectId: await project(req), as: req.payload.as }),
    // The setup calls also take a project key, for the Get started page. Each one checks the person's own rights.
    getRules: async (req) => setup.getRules(await projectOrKey(req)),
    /** What kind of project this is: software, business or service_desk. Only for what the page shows. */
    projectInfo: async (req) => {
      if (!req.context.accountId) fail('no-permission');
      const id = req.context.extension?.project?.id;
      if (!id) fail('not-found');
      return { type: (await jira.getProject(id)).type };
    },
    saveRules: async (req) => setup.saveRules(await projectOrKey(req), req.payload.config),
    addField: async (req) => setup.addField(await projectOrKey(req), req.payload.name),
    findGroups: async (req) => {
      await setup.mustAdmin(await projectOrKey(req));
      return jira.findGroups(typeof req.payload.query === 'string' ? req.payload.query.slice(0, 100) : '');
    },
    listFields: async (req) => jira.listFields(await projectOrKey(req)),
    getHistory: async (req) => changes.getHistory({ projectId: await project(req) }),
    verifyHistory,
    addSamples: async (req) => sample.addSamples(await project(req), req.payload.template),
    removeSamples: async (req) => sample.removeSamples(await project(req)),
    // Confluence, read only. The page comes from Confluence's own context when it is there. Either way it is read as the user.
    pageStatus: ({ payload, context }) => confluence.forPage({ accountId: context.accountId, pageId: context.extension?.content?.id ?? payload.pageId }),
    macroStatus: ({ payload, context }) => confluence.forTarget({ accountId: context.accountId, target: payload.target }),
    // The Get started page, which has no project on screen: projects to pick, and the ones already set up.
    getStarted: ({ context }) => start.getStarted(context.accountId),
    // The getting-started steps, done or not, for the project on screen or the one picked on Get started.
    getProgress: async (req) => start.progress(await projectOrKey(req), req.context.accountId),
    // The demo project on Get started: made with a template and sample tickets, or its setup and tickets taken away.
    makeDemo: (req) => start.makeDemo(req.context.accountId, req.payload.template),
    removeDemo: (req) => start.removeDemo(req.context.accountId),
    // A link to Get started, only for Jira admins: only they may open it. Manage apps no longer shows it.
    startLink: async ({ context }) => {
      const url = startUrl(app);
      return { url: url && context.accountId && (await jira.isJiraAdmin()) ? url : null };
    },
    // Open Get started was pressed on a project page: Get started opens on that project.
    startFrom: async (req) => {
      await store.noteCameFrom(req.context.accountId, await project(req));
      return { noted: true };
    },
    getTips: async ({ context }) => ({ hidden: context.accountId ? await store.getTips(context.accountId) : [] }),
    setTips: async ({ payload, context }) => {
      if (!context.accountId) fail('no-permission');
      const sent = Array.isArray(payload.hidden) ? payload.hidden : [];
      const hidden = [...new Set(sent)].filter((s) => typeof s === 'string' && /^\w{1,20}$/.test(s)).slice(0, 20);
      await store.setTips(context.accountId, hidden);
      return { hidden };
    },
  };

  return {
    calls,
    ticketChanged: watch.ticketChanged,
    statusTag: createTag({ store, changes, text }),
    checkDone: done,
    // For Rovo. These only read: they never finish a change.
    /** Someone used Ok to Change in Rovo: the optional fifth Get started step. One read, and one write the first time. */
    noteRovo: async (accountId) => {
      try {
        if (accountId) await store.noteRovoUsed(accountId);
      } catch (error) {
        console.error(`Noting Rovo use failed: ${error.message}`);
      }
    },
    getTicketView: async ({ accountId, issueKey }) => {
      const ctx = await changes.open({ accountId, issueId: isIssue(issueKey) ? issueKey : null, real: true });
      const [view, isBlocked] = await Promise.all([changes.getTicket(ctx, { act: false }), changes.isBlocked(ctx.issue.id)]);
      return { ...view, isBlocked };
    },
    getOverview: async ({ accountId, projectKey }) => changes.getOverview({ accountId, projectId: (await jira.getProject(projectKey)).id, act: false }),
    // For Rovo: reads and changes a project's setup. Changes go through setup.saveRules, like the Rules page.
    rovoSetup: createRovoSetup({ setup, jira, changes, sample, newId, store, now }),
    // For Rovo: lists, and asking, answering, cancelling and finishing, through the same paths as the panel.
    rovoTicket: createRovoTicket({ changes, jira, store, checkDone: done, now }),
    // For Rovo: a what-if that could go ahead is noted, so propose-change knows the person saw what it would do.
    noteWhatIf: ({ accountId, issueId, field, value }) => store.noteWhatIf(accountId, issueId, { field, value, at: now() }),
  };
}

/** Runs one call and turns any error into { ok: false, error: { code } }. */
export async function answerCall(calls, name, req) {
  try {
    return { ok: true, data: await calls[name]({ payload: req.payload ?? {}, context: req.context ?? {} }) };
  } catch (error) {
    // Forge shows its own "allow access" prompt for this one, but only when it is not caught.
    if (error.name === 'NEEDS_AUTHENTICATION_ERR') throw error;
    if (!(error instanceof AppError)) console.error(`${name} failed:`, error);
    const { code, params } = error instanceof AppError ? error : { code: 'jira-failed' };
    return { ok: false, error: { code, ...(params ? { params } : {}) } };
  }
}

// ---- the real thing, on Forge -------------------------------------------------------------------------

/** One server per request. Forge can reuse a running function for another site, so nothing is kept between requests. */
async function live() {
  const translate = await i18n.createTranslationFunction('en-US');
  const { appAri, environmentAri } = getAppContext();
  return createServer({
    kvs,
    beginsWith: WhereConditions.beginsWith,
    request: (who, path, options) => (who === 'user' ? api.asUser() : api.asApp()).requestJira(path, options),
    typeId: moduleId({ appId: appAri.appId, environmentId: environmentAri.environmentId }, 'protected-text'),
    app: { appId: appAri.appId, environmentId: environmentAri.environmentId },
    text: (key, params = {}) => translate(key).replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(params, k) ? String(params[k]) : all)),
    syncScreen,
    links: (question) => findLinks({ api: forgeApi(), ...question }),
    pages: forgeApi,
  });
}

export const CALLS = [
  'getTicket', 'catchUp', 'preview', 'propose', 'answer', 'cancel', 'putBack', 'dismiss', 'sampleFinishBlocker', 'sampleChangeOutside', 'getLinks',
  'getOverview', 'getRules', 'saveRules', 'addField', 'findGroups', 'listFields', 'getHistory', 'addSamples', 'removeSamples', 'getTips', 'setTips',
  'verifyHistory', 'pageStatus', 'macroStatus', 'projectInfo', 'getStarted', 'getProgress', 'startLink', 'startFrom', 'makeDemo', 'removeDemo',
];

/** defineCalls(new Resolver()).getDefinitions() is the resolver handler. */
export function defineCalls(resolver) {
  for (const name of CALLS) resolver.define(name, async (req) => answerCall((await live()).calls, name, req));
  return resolver;
}
export const statusTag = async (payload) => (await live()).statusTag(payload);
export const ticketChanged = async (event) => (await live()).ticketChanged(event);
export const checkDone = async (args) => (await live()).checkDone(args);
/** Rovo calls only. Each one also marks that this person has used Rovo, for the Get started steps. */
const forRovo = async (accountId, work) => {
  const server = await live();
  const [result] = await Promise.all([work(server), server.noteRovo(accountId)]);
  return result;
};
export const getTicketView = (question) => forRovo(question.accountId, (s) => s.getTicketView(question));
export const getOverview = (question) => forRovo(question.accountId, (s) => s.getOverview(question));
export const noteWhatIf = async (note) => (await live()).noteWhatIf(note);
export const runSetup = (name, payload, context) => forRovo(accountOf(context ?? {}), (s) => answerSetup(s.rovoSetup, name, payload, context));
export const runTicket = (name, payload, context) => forRovo(accountOf(context ?? {}), (s) => answerSetup(s.rovoTicket, name, payload, context, 'ticket.error.failed'));
