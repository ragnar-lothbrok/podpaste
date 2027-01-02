import { build } from 'esbuild';
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { rules } from '../src/engine/index.ts';

const licence = `/*! podpaste, MIT licence. Includes the "yaml" package, ISC licence, copyright Eemeli Aro. */`;
rmSync('dist', { recursive: true, force: true });
rmSync('_site', { recursive: true, force: true });
mkdirSync('_site');

await build({ entryPoints: ['src/cli.ts'], bundle: true, platform: 'neutral', external: ['node:*'], target: 'node20', format: 'esm', outfile: 'dist/podpaste.mjs', banner: { js: `#!/usr/bin/env node\n${licence}` } });
chmodSync('dist/podpaste.mjs', 0o755);
// The engine on its own, for use in other programs. The package exports this file.
await build({ entryPoints: ['src/engine/index.ts'], bundle: true, platform: 'neutral', target: 'node20', format: 'esm', outfile: 'dist/engine.mjs', banner: { js: licence } });

const order = ['oom-killed.txt', 'exit-137-liveness.txt', 'image-denied.txt', 'image-and-memory.yaml', 'unschedulable.txt', 'missing-secret-key.txt', 'init-and-logs.txt', 'command-finished.txt', 'events-table.txt', 'job-gave-up.txt', 'rollout-and-pods.txt', 'claim-and-pod.txt', 'service-without-pods.txt', 'python-crash.txt'];
const samples = Object.fromEntries(order.filter((f) => readdirSync('samples').includes(f)).map((f) => [f, readFileSync(`samples/${f}`, 'utf8')]));
await build({ entryPoints: ['src/web/app.ts'], bundle: true, minify: true, target: 'es2022', format: 'esm', outfile: '_site/app.js', banner: { js: licence }, define: { SAMPLES: JSON.stringify(samples) } });
for (const f of ['theme.css', 'style.css', 'icon.svg', 'preview.png']) cpSync(`src/web/${f}`, `_site/${f}`);
// The rules are written into the page, so they can be read and searched without a script.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
writeFileSync('_site/index.html', readFileSync('src/web/index.html', 'utf8')
  .replace('<!-- rule-count -->', String(rules.length))
  .replace('<!-- rules -->', () => rules.map((r) => `\n      <div><dt>${esc(r.title)}</dt><dd>${esc(r.about)}</dd></div>`).join('')));
const home = 'https://ragnar-lothbrok.github.io/podpaste/';
writeFileSync('_site/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'docs/', 'docs/reference.html', 'docs/rules.html'].map((p) => `  <url><loc>${home}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
writeFileSync('_site/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${home}sitemap.xml\n`);
cpSync('dist/podpaste.mjs', '_site/podpaste.mjs');
// The docs are plain files, published next to the tool at /docs/.
cpSync('docs', '_site/docs', { recursive: true });
writeFileSync('_site/.nojekyll', '');

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.xml': 'application/xml', '.json': 'application/json' };
  const port = Number(process.env.PORT ?? 4378);
  createServer((req, res) => {
    const path = normalize(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html');
    try { const body = readFileSync(join('_site', path)); res.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/plain' }).end(body); } catch { res.writeHead(404).end('Not found'); }
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
}
