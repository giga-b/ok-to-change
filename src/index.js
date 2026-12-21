// What Forge runs. Every name here is a handler in manifest.yml.
import Resolver from '@forge/resolver';
import { createRovoActions } from './server/rovo.js';
import { defineCalls, getOverview, getTicketView } from './server/resolver.js';

export const resolver = defineCalls(new Resolver()).getDefinitions();
export { checkDone, statusTag, ticketChanged } from './server/resolver.js';

const rovo = createRovoActions({ getTicketView, getOverview });
export const whatIf = rovo.whatIf;
export const whatsWaiting = rovo.whatsWaiting;
