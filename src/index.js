// What Forge runs. Every name here is a handler in manifest.yml.
import Resolver from '@forge/resolver';
import { createRovoActions } from './server/rovo.js';
import { defineCalls, getOverview, getTicketView, runSetup } from './server/resolver.js';

export const resolver = defineCalls(new Resolver()).getDefinitions();
export { checkDone, statusTag, ticketChanged } from './server/resolver.js';

const rovo = createRovoActions({ getTicketView, getOverview });
export const whatIf = rovo.whatIf;
export const whatsWaiting = rovo.whatsWaiting;

// Setup by chat. Each one checks who is asking and saves the way the Rules page does.
export const getSetup = (payload, context) => runSetup('getSetup', payload, context);
export const addRule = (payload, context) => runSetup('addRule', payload, context);
export const changeRule = (payload, context) => runSetup('changeRule', payload, context);
export const addTeam = (payload, context) => runSetup('addTeam', payload, context);
export const changeTeam = (payload, context) => runSetup('changeTeam', payload, context);
export const addDetail = (payload, context) => runSetup('addDetail', payload, context);
export const changeDetail = (payload, context) => runSetup('changeDetail', payload, context);
export const removeItem = (payload, context) => runSetup('removeItem', payload, context);
export const changeMessage = (payload, context) => runSetup('changeMessage', payload, context);
