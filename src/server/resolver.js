// Every call the screens can make, and the place where the server parts are put together.
import api, { getAppContext, i18n } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { createChanges } from './changes.js';
import { createDone } from './done.js';
import { AppError, createJira, fail } from './jira.js';
import { findLinks, forgeApi } from './links.js';
import { createSample } from './sample.js';
import { moduleId, syncScreen } from './screen.js';
import { createSetup } from './setup.js';
import { createStore } from './store.js';
import { createTag } from './tag.js';
import { createWatch } from './watch.js';

const isIssue = (v) => typeof v === 'string' && /^(\d{1,20}|[A-Za-z]\w*-\d{1,20})$/.test(v);

/** Joins the parts. Tests pass fakes for kvs, request, syncScreen and links. */
export function createServer({ kvs: storage, beginsWith, request, typeId, text, syncScreen: sync, links, newId = randomUUID, now = Date.now }) {
  const store = createStore({ kvs: storage, beginsWith, newId });
  const jira = createJira({ request, typeId });
  const changes = createChanges({ store, jira, text, newId, now });
  const watch = createWatch({ store, jira, changes, text, now });
  const setup = createSetup({ store, jira, text, changes, syncScreen: sync, now });
  const sample = createSample({ store, jira, text, changes, setup, syncScreen: sync, newId, now });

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

  const calls = {
    getTicket: async (req) => {
      let ctx = await ticket(req);
      // A late or lost event must not hide an outside edit, so the panel looks for itself. If that fails, the event still comes.
      let caught = false;
      try { caught = await watch.catchUp(ctx); } catch (error) { console.error(`Catching up on ${ctx.issue.id} failed: ${error.message}`); }
      // Catching up may have saved or ended a waiting change, so show the values as they are now.
      if (caught) ctx = await ticket(req);
      return changes.getTicket(ctx);
    },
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
    getRules: async (req) => setup.getRules(await project(req)),
    saveRules: async (req) => setup.saveRules(await project(req), req.payload.config),
    addField: async (req) => setup.addField(await project(req), req.payload.name),
    findGroups: async (req) => {
      await setup.mustAdmin(await project(req));
      return jira.findGroups(typeof req.payload.query === 'string' ? req.payload.query.slice(0, 100) : '');
    },
    listFields: async (req) => jira.listFields(await project(req)),
    getHistory: async (req) => changes.getHistory({ projectId: await project(req) }),
    addSamples: async (req) => sample.addSamples(await project(req), req.payload.template),
    removeSamples: async (req) => sample.removeSamples(await project(req)),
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
    checkDone: createDone({ store, changes, text }),
    // For Rovo. These only read: they never finish a change.
    getTicketView: async ({ accountId, issueKey }) => {
      const ctx = await changes.open({ accountId, issueId: isIssue(issueKey) ? issueKey : null });
      const [view, isBlocked] = await Promise.all([changes.getTicket(ctx, { act: false }), changes.isBlocked(ctx.issue.id)]);
      return { ...view, isBlocked };
    },
    getOverview: async ({ accountId, projectKey }) => changes.getOverview({ accountId, projectId: (await jira.getProject(projectKey)).id, act: false }),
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
    text: (key, params = {}) => translate(key).replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(params, k) ? String(params[k]) : all)),
    syncScreen,
    links: (question) => findLinks({ api: forgeApi(), ...question }),
  });
}

export const CALLS = [
  'getTicket', 'preview', 'propose', 'answer', 'cancel', 'putBack', 'dismiss', 'sampleFinishBlocker', 'sampleChangeOutside', 'getLinks',
  'getOverview', 'getRules', 'saveRules', 'addField', 'findGroups', 'listFields', 'getHistory', 'addSamples', 'removeSamples', 'getTips', 'setTips',
];

/** defineCalls(new Resolver()).getDefinitions() is the resolver handler. */
export function defineCalls(resolver) {
  for (const name of CALLS) resolver.define(name, async (req) => answerCall((await live()).calls, name, req));
  return resolver;
}
export const statusTag = async (payload) => (await live()).statusTag(payload);
export const ticketChanged = async (event) => (await live()).ticketChanged(event);
export const checkDone = async (args) => (await live()).checkDone(args);
export const getTicketView = async (question) => (await live()).getTicketView(question);
export const getOverview = async (question) => (await live()).getOverview(question);
