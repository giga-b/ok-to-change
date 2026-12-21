// Plain helpers behind t(). No imports, so node can test them.

/** Reads "a.b.c" from nested objects. Returns undefined when any step is missing. */
export function lookup(strings, key) {
  return String(key).split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), strings);
}

/** Replaces {name} with params.name. A placeholder with no value stays as written, so the gap is easy to spot. */
export function fill(text, params = {}) {
  return text.replace(/\{(\w+)\}/g, (whole, name) => (params[name] === undefined || params[name] === null ? whole : String(params[name])));
}

/** "A", "A and B", "A, B and C". */
export function joinNames(list, and) {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${and} ${list[list.length - 1]}`;
}
