// Preview dev server: bundles preview/main.js with esbuild and serves it next to dist/poetry.
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from './static-server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const port = Number(process.env.PORT || 4317);
const host = process.env.HOST || '127.0.0.1';
const out = join(here, '.out');

await build({ entryPoints: [join(here, 'main.js')], bundle: true, outfile: join(out, 'app.js'), format: 'iife', target: 'es2019', sourcemap: true, logLevel: 'warning' });

if (!existsSync(join(root, 'dist', 'poetry', 'v1', 'manifest.json'))) {
  console.warn('dist/poetry/v1 is missing: run `npm run build:data` first.');
}

const server = createStaticServer({
  mounts: {
    '/poetry/': join(root, 'dist', 'poetry'),
    '/app/': out,
    '/': join(here, 'public'),
  },
});

server.listen(port, host, () => console.log(`preview: http://${host}:${port}/`));
