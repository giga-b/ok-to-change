// Joins locales/parts/<lang>/*.json into the one file per language that Forge needs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const LANGS = { en: 'en-US', es: 'es-ES' };
const root = new URL('../locales/', import.meta.url);
for (const lang of readdirSync(new URL('parts/', root))) {
  const all = {};
  for (const file of readdirSync(new URL(`parts/${lang}/`, root)).sort()) {
    for (const [key, value] of Object.entries(JSON.parse(readFileSync(new URL(`parts/${lang}/${file}`, root), 'utf8')))) {
      if (all[key]) throw new Error(`Two files define "${key}"`);
      all[key] = value;
    }
  }
  mkdirSync(root, { recursive: true });
  writeFileSync(new URL(`${LANGS[lang]}.json`, root), JSON.stringify(all, null, 2) + '\n');
}
