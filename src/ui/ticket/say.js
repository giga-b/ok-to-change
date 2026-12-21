// Turns what model.js returns ({ key, params } or { text }) into words. Params may hold more of the same.
import { t } from '../shared/text.js';

export function say(part) {
  if (!part) return '';
  if (part.text !== undefined) return part.text;
  const params = Object.fromEntries(Object.entries(part.params ?? {}).map(([name, value]) => [name, value && typeof value === 'object' ? say(value) : value]));
  return t(part.key, params);
}
