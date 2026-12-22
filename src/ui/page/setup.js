// What the whole project page shares: the kind of project, and a way to say the setup changed so other tabs load again.
import { createContext, useContext } from 'react';

export const SetupContext = createContext({ type: '', changed: () => {} });
export const useSetup = () => useContext(SetupContext);

/** The sample set to offer first: IT service desk in a service project, Event booking anywhere else. */
export const firstTemplate = (type) => (type === 'service_desk' ? 'itsm' : 'event');
