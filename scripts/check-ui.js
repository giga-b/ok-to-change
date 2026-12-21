// Bundles one or more entry files without writing them. Catches bad imports and syntax before a deploy.
import { build } from 'esbuild';

const entryPoints = process.argv.slice(2);
await build({ entryPoints, bundle: true, write: false, outdir: 'out', format: 'esm', platform: 'browser', jsx: 'automatic', loader: { '.js': 'jsx' }, logLevel: 'error' });
console.log('Bundles:', entryPoints.join(', '));
