// Bundles entry files without writing them. Catches bad imports and syntax before a deploy.
// With no arguments it checks every src/ui/*.jsx, so it can never check nothing.
import { build } from 'esbuild';
import { readdirSync } from 'node:fs';

const given = process.argv.slice(2);
const entryPoints = given.length ? given : readdirSync('src/ui').filter((name) => name.endsWith('.jsx')).map((name) => `src/ui/${name}`);
if (!entryPoints.length) throw new Error('No entry files to check.');
await build({ entryPoints, bundle: true, write: false, outdir: 'out', format: 'esm', platform: 'browser', jsx: 'automatic', loader: { '.js': 'jsx' }, logLevel: 'error' });
console.log('Bundles:', entryPoints.join(', '));
