// First-time tips, remembered per person on the server (getTips / setTips). One shared copy for every component.
import { useEffect, useState } from 'react';
import { call } from './call.js';

export const SCREENS = ['ticket', 'overview', 'rules', 'history'];

let state = { hidden: [], loaded: false };
let started = false;
const listeners = new Set();

function publish(next) {
  state = next;
  listeners.forEach((listener) => listener(state));
}

async function load() {
  if (started) return;
  started = true;
  const reply = await call('getTips', {});
  publish({ hidden: reply.ok && Array.isArray(reply.data?.hidden) ? reply.data.hidden : [], loaded: true });
}

async function save(hidden) {
  publish({ ...state, hidden });
  await call('setTips', { hidden });
}

export function useTips() {
  const [snap, setSnap] = useState(state);
  useEffect(() => {
    listeners.add(setSnap);
    setSnap(state);
    load();
    return () => listeners.delete(setSnap);
  }, []);
  return {
    loaded: snap.loaded,
    hidden: snap.hidden,
    isHidden: (screen) => snap.hidden.includes(screen),
    hide: (screen) => save([...new Set([...state.hidden, screen])]),
    hideAll: () => save([...SCREENS]),
    showAll: () => save([]),
  };
}
