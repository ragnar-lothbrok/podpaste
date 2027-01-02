import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { analyze, rules } from '../src/engine/index.ts';
import { lamps, LAMPS, tape } from '../src/web/recorder.ts';

const sample = (name: string) => readFileSync(`samples/${name}`, 'utf8');
const marks = (text: string) => tape(text, analyze(text))?.marks.map((m) => `${m.when}: ${m.what}${m.key ? ' *' : ''}`);

test('every rule belongs to exactly one warning light, and every light has a rule', () => {
  for (const r of rules) assert.equal(LAMPS.filter(([, re]) => re.test(r.id)).length, 1, r.id);
  for (const [name, re] of LAMPS) assert.ok(rules.some((r) => re.test(r.id)), name);
});

test('a light shows a cause before a clue, and the rest stay off', () => {
  const r = analyze(sample('exit-137-liveness.txt'));
  const lit = lamps(r).filter((l) => l.state !== 'off');
  assert.deepEqual(lit.map((l) => [l.name, l.state]), [['Crash', 'clue'], ['Probe', 'cause']]);
  for (const l of lit) assert.equal(r.findings[l.finding].role, l.state);
  const clue = { ...r.findings[0], role: 'clue' as const };
  assert.deepEqual(lamps({ ...r, findings: [clue, r.findings[0]] }).find((l) => l.name === 'Probe'), { name: 'Probe', about: 'health probes', state: 'cause', finding: 1 });
});

test('the tape has the last run, the events by age and the state now', () => {
  assert.deepEqual(marks(sample('exit-137-liveness.txt')), ['Last run: Started', '7 s later: exit code 137 *', '8s ago: Unhealthy ×3 *', '8s ago: Killing *', 'Now: CrashLoopBackOff, 5 restarts']);
  assert.deepEqual(marks(sample('image-and-memory.yaml'))!.slice(0, 2), ['Last run: Started', '7 s later: exit code 137, OOMKilled *']);
  assert.deepEqual(marks(sample('healthy.txt')), ['59s ago: Scheduled', '59s ago: Started', 'Now: running']);
  assert.deepEqual(marks(sample('job-gave-up.txt')), ['59s ago: SuccessfulCreate', '12s ago: BackoffLimitExceeded ×3 *']);
  assert.deepEqual(marks(sample('rollout-and-pods.txt')), ['59s ago: ScalingReplicaSet', 'Now: ProgressDeadlineExceeded *']);
});

test('the tape is about the pod of the first finding, and its marks point at real lines', () => {
  for (const f of readdirSync('samples')) {
    const text = sample(f);
    const r = analyze(text);
    const t = tape(text, r)!;
    assert.equal(t.who, r.findings[0] ? r.findings[0].object ?? r.findings[0].pod : 'api-6d5f9c7b8-m2xkq', f);
    const lines = text.split('\n');
    for (const m of t.marks) assert.ok(lines[m.line - 1].trim(), `${f} line ${m.line}`);
  }
});

test('a long list of events keeps the newest, oldest first, and says how many are left out', () => {
  const rows = ['9s', '3m', '5s', '2h', '1m30s', '40s', '2d', '20s'].map((age) => `shop        ${age.padEnd(11)} Warning   Failed   pod/web-0   Error: secret "db" not found`);
  const text = ['NAMESPACE   LAST SEEN   TYPE      REASON   OBJECT      MESSAGE', ...rows].join('\n');
  const t = tape(text, analyze(text))!;
  assert.equal(t.earlier, 2);
  assert.deepEqual(t.marks.map((m) => m.when), ['3m ago', '1m30s ago', '40s ago', '20s ago', '9s ago', '5s ago']);
});

test('text without a run, an event or a state gives no tape', () => {
  for (const text of ['hello', 'ModuleNotFoundError: No module named \'x\'']) assert.equal(tape(text, analyze(text)), undefined, text);
});

test('every page has its own title, description, address and preview picture', () => {
  const pages = { '': 'src/web/index.html', ...Object.fromEntries(readdirSync('docs').filter((f) => f.endsWith('.html')).map((f) => [`docs/${f.replace('index.html', '')}`, `docs/${f}`])) };
  const seen = new Set<string>();
  for (const [path, file] of Object.entries(pages)) {
    const html = readFileSync(file, 'utf8');
    const title = /<title>(.*)<\/title>/.exec(html)![1];
    const description = /<meta name="description" content="([^"]*)"/.exec(html)![1];
    assert.ok(title.length <= 60, `${file}: title has ${title.length} characters`);
    assert.ok(description.length >= 120 && description.length <= 155, `${file}: description has ${description.length} characters`);
    for (const t of [title, description]) { assert.ok(!seen.has(t), t); seen.add(t); }
    assert.ok(html.includes(`<link rel="canonical" href="https://ragnar-lothbrok.github.io/podpaste/${path}">`), `${file}: canonical`);
    for (const tag of ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card', 'twitter:image']) assert.ok(html.includes(`="${tag}" content="`), `${file}: ${tag}`);
    assert.match(html, /<html lang="en">/);
    assert.equal(html.match(/<h1/g)!.length, 1, `${file}: one h1`);
    for (const id of ['theme-auto', 'theme-light', 'theme-dark']) assert.ok(html.includes(`id="${id}"`), `${file}: ${id}`);
    for (const [img] of html.matchAll(/<img[^>]*>/g)) assert.match(img, / alt="/, file);
    const levels = [...html.matchAll(/<h([1-4])/g)].map((m) => Number(m[1]));
    levels.reduce((a, b) => { assert.ok(b <= a + 1, `${file}: h${a} then h${b}`); return b; });
  }
  const png = readFileSync('src/web/preview.png');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});

test('the structured data is valid and the same as the page says', () => {
  const html = readFileSync('src/web/index.html', 'utf8');
  const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]);
  assert.deepEqual([data['@type'], data.url, data.offers.price], ['WebApplication', 'https://ragnar-lothbrok.github.io/podpaste/', '0']);
  for (const claim of ['aggregateRating', 'review', 'interactionStatistic']) assert.equal(data[claim], undefined);
});

test('the built site lists its pages for search engines, and the rules are in the page text', { skip: !existsSync('_site/sitemap.xml') && 'run npm run build first' }, () => {
  const map = readFileSync('_site/sitemap.xml', 'utf8');
  for (const [, url] of map.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const path = url.replace('https://ragnar-lothbrok.github.io/podpaste/', '');
    assert.ok(existsSync(`_site/${path.replace(/^$|\/$/, (m) => `${m}index.html`)}`), url);
  }
  assert.match(readFileSync('_site/robots.txt', 'utf8'), /Sitemap: https:.*sitemap\.xml/);
  assert.equal(readFileSync('_site/index.html', 'utf8').match(/<dt>/g)!.length, rules.length);
});

test('a Service without pods shows its own status lines on the tape', () => {
  const text = sample('service-without-pods.txt');
  assert.deepEqual(tape(text, analyze(text))!.marks.map((m) => [m.when, m.what, m.bad]), [['Now', 'Selector: app=web,tier=front', false], ['Now', 'Endpoints: none', true]]);
});
