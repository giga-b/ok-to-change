// t(key, params): plain English from locales/parts/en/*.json.
// shared.json is always loaded. Each entry file adds its own part once: addStrings(ticketJson).
import shared from '../../../locales/parts/en/shared.json';
import { fill, joinNames, lookup } from './format.js';

const strings = { ...shared };

export function addStrings(part) {
  Object.assign(strings, part);
}

export const has = (key) => typeof lookup(strings, key) === 'string';

export function t(key, params) {
  const text = lookup(strings, key);
  return typeof text === 'string' ? fill(text, params) : key;
}

/** "A, B and C" in the current words. */
export const names = (list) => joinNames(list, t('shared.and'));
