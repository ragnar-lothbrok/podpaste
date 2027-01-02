import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

// Packs the tool as npm would, unpacks it in an empty folder outside the project, and uses it from there.
const folder = mkdtempSync(join(tmpdir(), 'podpaste-pack-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const run = (file: string, args: string[], cwd = folder) => execFileSync(file, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

run(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.types.json'], '.');
const [pack] = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', folder], '.')) as { filename: string; files: { path: string }[] }[];
const home = join(folder, 'node_modules', 'podpaste');
mkdirSync(home, { recursive: true });
run('tar', ['-xzf', join(folder, pack.filename), '-C', home, '--strip-components', '1']);
const sample = resolve('samples/oom-killed.txt');

test('the package holds the built files, and no tests or samples', () => {
  const files = pack.files.map((f) => f.path);
  for (const f of ['dist/podpaste.mjs', 'dist/engine.mjs', 'dist/types/index.d.ts', 'README.md', 'LICENSE', 'package.json']) assert.ok(files.includes(f), f);
  assert.ok(files.every((f) => /^(dist\/|README\.md|LICENSE|CHANGELOG\.md|package\.json)/.test(f)), files.join(' '));
});

test('the command of the package runs without anything else installed', () => {
  const meta = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')) as { bin: Record<string, string>; dependencies?: object };
  assert.equal(meta.dependencies, undefined);
  const r = spawnSync(process.execPath, [join(home, meta.bin.podpaste), sample], { cwd: folder, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1\. Container was killed for running out of memory/);
});

test('another program can import the engine and check its types', () => {
  writeFileSync(join(folder, 'use.mts'), `import { analyze, renderMarkdown, type Report } from 'podpaste';
const report: Report = analyze('0/3 nodes are available: 3 Insufficient cpu.');
const title: string = report.findings[0]!.title;
// @ts-expect-error a report has no such field, so this shows that the types are really read
report.nothing;
console.log(title, renderMarkdown(report).length > 0);
`);
  writeFileSync(join(folder, 'use.mjs'), `import { analyze } from 'podpaste'; console.log(analyze('0/3 nodes are available: 3 Insufficient cpu.').findings[0].rule);`);
  assert.equal(run(process.execPath, ['use.mjs']).trim(), 'unschedulable-resources');
  for (const how of [['--module', 'nodenext'], ['--module', 'esnext', '--moduleResolution', 'bundler']]) {
    const r = spawnSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'es2022', ...how, 'use.mts'], { cwd: folder, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout);
  }
  assert.ok(!existsSync(join(home, 'src')));
});
