import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generated } from '../scripts/docs.ts';
import { analyze, maskReport, rules, VERSION } from '../src/engine/index.ts';

const read = (path: string) => readFileSync(path, 'utf8');
const pages = readdirSync('docs').filter((f) => f.endsWith('.html'));

test('generated docs are up to date (run: npm run docs)', () => {
  for (const [path, text] of Object.entries(generated())) assert.equal(read(path), text, `${path} is out of date`);
});

test('the rules page lists every rule', () => {
  const html = read('docs/rules.html');
  for (const r of rules) assert.ok(html.includes(`<tr id="${r.id}">`), r.id);
  assert.equal(html.match(/<tr id="/g)!.length, rules.length);
});

test('the reference names every command line option and export', async () => {
  const html = read('docs/reference.html');
  const help = spawnSync(process.execPath, ['src/cli.ts', '--help'], { encoding: 'utf8' }).stdout;
  for (const [, option] of help.matchAll(/^  (--[a-z-]+)/gm)) assert.ok(html.includes(`<code>${option}</code>`), option);
  const engine = await import('../src/engine/index.ts');
  for (const name of Object.keys(engine)) if (!['CHANGES', 'MASK_NOTICE'].includes(name)) assert.ok(html.includes(`<code>${name}`), `export ${name}`);
});

test('the version is the same everywhere', () => {
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
  const lock = JSON.parse(read('package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version], [VERSION, VERSION]);
});

/** A small checker for the parts of JSON Schema that the report schema uses. */
function check(value: unknown, schema: any, root: any, path: string, seen: Set<string>): void {
  if (schema.$ref) return check(value, root.$defs[schema.$ref.split('/').pop()], root, path, seen);
  if ('const' in schema) return assert.equal(value, schema.const, path);
  if (schema.enum) return assert.ok(schema.enum.includes(value), `${path}: ${String(value)}`);
  if (schema.type === 'array') {
    assert.ok(Array.isArray(value), path);
    return (value as unknown[]).forEach((v, i) => check(v, schema.items, root, `${path}[${i}]`, seen));
  }
  if (schema.type === 'object') {
    assert.equal(typeof value, 'object', path);
    const o = value as Record<string, unknown>;
    for (const key of schema.required) assert.ok(o[key] !== undefined, `${path}.${key} is required`);
    for (const [key, v] of Object.entries(o)) {
      if (v === undefined) continue;
      assert.ok(schema.properties[key], `${path}.${key} is not in the schema`);
      seen.add(`${path.replace(/\[\d+\]/g, '[]')}.${key}`);
      check(v, schema.properties[key], root, `${path}.${key}`, seen);
    }
    return;
  }
  assert.equal(schema.type === 'integer' ? Number.isInteger(value) && 'integer' : typeof value, schema.type, path);
  if (schema.minimum !== undefined) assert.ok((value as number) >= schema.minimum, path);
}

test('real reports match docs/report.schema.json, and every field in it is used', () => {
  const schema = JSON.parse(read('docs/report.schema.json'));
  const seen = new Set<string>();
  const texts = readdirSync('samples').map((f) => read(`samples/${f}`));
  texts.push('hello', 'apiVersion: v1\nkind: Service\nmetadata:\n  name: api\n');
  for (const text of texts) {
    const report = analyze(text);
    check(JSON.parse(JSON.stringify(report)), schema, schema, 'report', seen);
    check(JSON.parse(JSON.stringify(maskReport(report, text))), schema, schema, 'report', seen);
  }
  const all = new Set<string>();
  const walk = (node: any, path: string): void => {
    if (node.$ref) return walk(schema.$defs[node.$ref.split('/').pop()], path);
    if (node.type === 'array') return walk(node.items, `${path}[]`);
    for (const [key, prop] of Object.entries(node.properties ?? {})) { all.add(`${path}.${key}`); walk(prop, `${path}.${key}`); }
  };
  walk(schema, 'report');
  assert.deepEqual([...seen].sort(), [...all].sort());
  const html = read('docs/reference.html');
  for (const key of [...Object.keys(schema.properties), ...Object.keys(schema.$defs.finding.properties)]) assert.ok(html.includes(`<code>${key}</code>`), `reference lacks ${key}`);
});

test('docs pages load nothing from other sites and their links resolve', () => {
  assert.ok(pages.length >= 3);
  for (const file of pages) {
    const html = read(`docs/${file}`);
    assert.doesNotMatch(html, /<script|<iframe|@import|<link(?! rel="canonical")[^>]+href="https?:|<img[^>]+src="https?:|url\(/, file);
    for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
      if (/^https:\/\//.test(href)) continue;
      const [path, anchor] = href.split('#');
      if (path === '../' || path === '../icon.svg' || path === '../theme.css') continue;
      const target = path || file;
      assert.ok(existsSync(`docs/${target}`), `${file}: ${href}`);
      if (anchor) assert.ok(read(`docs/${target}`).includes(`id="${anchor}"`), `${file}: ${href}`);
    }
  }
});

test('docs and guides follow the writing rules', () => {
  for (const file of ['README.md', 'CONTRIBUTING.md', ...pages.map((p) => `docs/${p}`)]) {
    const text = read(file);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${file}: email address`);
    assert.doesNotMatch(text, /\/Users\/|\/home\/[a-z]/, `${file}: local path`);
  }
});

test('"Run it locally" has the same commands in the README and on the docs page', () => {
  const readme = /\n## Run it locally\n([\s\S]*?)\n## /.exec(read('README.md'));
  const html = /<h2 id="run-locally">Run it locally<\/h2>([\s\S]*?)<h2/.exec(read('docs/index.html'));
  assert.ok(readme && html, 'both have the section');
  const decode = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const lines = (blocks: string[]) => blocks.flatMap((b) => b.split('\n').map((l) => l.trim()).filter(Boolean));
  const fromReadme = lines([...readme[1].matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]));
  const fromDocs = lines([...html[1].matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => decode(m[1])));
  assert.ok(fromReadme.length >= 6);
  assert.deepEqual(fromDocs, fromReadme);
  // The address and the first answer that the steps promise are the real ones.
  const port = /process\.env\.PORT \?\? (\d+)/.exec(read('scripts/build.mjs'))![1];
  const first = `1. ${analyze(read('samples/oom-killed.txt')).findings[0].title}`;
  for (const text of [readme[1], decode(html[1])]) {
    assert.ok(text.includes(`http://localhost:${port}`), 'address');
    assert.ok(text.includes(first), 'first answer');
  }
  for (const [, script] of fromReadme.join('\n').matchAll(/npm run (\w+)/g)) assert.ok(JSON.parse(read('package.json')).scripts[script], script);
  assert.match(read('README.md').slice(0, 1200), /\(#run-it-locally\)/);
  assert.match(read('docs/index.html'), /href="index\.html#run-locally"/);
});

test('the data model diagram shows types and fields that exist, and every box has a place for its arrows', async () => {
  const { dataModel, diagrams } = await import('../scripts/diagrams.ts');
  const source = read('src/engine/types.ts') + read('src/engine/context.ts');
  for (const b of dataModel.boxes) {
    const body = new RegExp(`export interface ${b.title} \\{([\\s\\S]*?)\\}\\n\\n|export interface ${b.title} \\{([\\s\\S]*?)\\n\\}`).exec(`${source}\n\n`);
    assert.ok(body, `no type ${b.title}`);
    for (const f of b.lines!) assert.match(body[1] ?? body[2], new RegExp(`\\b${f}\\??\\s*[:(]`), `${b.title}.${f}`);
  }
  for (const [name, d] of Object.entries(diagrams)) {
    const ids = d.boxes.map((b) => b.id);
    assert.equal(new Set(ids).size, ids.length, name);
    for (const e of d.edges) assert.ok(ids.includes(e.from[0]) && ids.includes(e.to[0]), `${name}: ${e.from[0]} to ${e.to[0]}`);
  }
});

test('links and pictures in the README and CONTRIBUTING resolve', () => {
  for (const file of ['README.md', 'CONTRIBUTING.md']) {
    const text = read(file).replace(/```[\s\S]*?```/g, '');
    const anchors = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s/g, '-'));
    for (const [, href] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(href)) continue;
      if (href.startsWith('#')) assert.ok(anchors.includes(href.slice(1)), `${file}: ${href}`);
      else assert.ok(existsSync(href.split('#')[0]), `${file}: ${href}`);
    }
  }
});
