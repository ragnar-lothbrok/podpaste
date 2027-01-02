// Writes the docs site in docs/ and the rule table in README.md. Run: npm run docs
// The page text is in scripts/pages.ts. The rule list and the example report come from the code.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { analyze, rules } from '../src/engine/index.ts';
import { diagramFiles } from './diagrams.ts';
import { index, reference } from './pages.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const between = (text: string, name: string, body: string) =>
  text.replace(new RegExp(`<!-- ${name}:start -->[\\s\\S]*<!-- ${name}:end -->`), () => `<!-- ${name}:start -->\n${body}\n<!-- ${name}:end -->`);

const GROUPS: [string, RegExp][] = [
  ['Exits and crashes', /^(oom|exit|command|start-|exec|dependency|crash)/],
  ['Image pulls', /^image/],
  ['ConfigMaps and Secrets', /^(configmap|secret|config-key)/],
  ['Probes', /^(liveness|readiness|startup)/],
  ['Scheduling', /^unschedulable/],
  ['Jobs, CronJobs and rollouts', /^(job|cronjob|rollout|deployment)/],
  ['Application logs', /^log-/],
  ['Init containers, volumes, eviction, security and the rest', /./],
];

const page = (title: string, current: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${title} - podpaste docs</title>
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="docs.css">
</head>
<body>
<header>
  <a class="brand" href="index.html">podpaste <span>docs</span></a>
  <nav aria-label="Docs">
${[['index.html', 'Overview'], ['index.html#run-locally', 'Run it locally'], ['reference.html', 'Reference'], ['rules.html', 'Rules'], ['../', 'Open the tool'], ['https://github.com/ragnar-lothbrok/podpaste', 'GitHub']]
    .map(([href, label]) => `    <a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('\n')}
  </nav>
</header>
<main>
${body}
</main>
<footer><p>MIT licence. The rules can be wrong or incomplete, so confirm before you change anything in a cluster.</p></footer>
</body>
</html>
`;

function rulesPage(): string {
  const left = new Set(rules);
  const sections = GROUPS.map(([name, re]) => {
    const mine = [...left].filter((r) => re.test(r.id));
    mine.forEach((r) => left.delete(r));
    const rows = mine.map((r) => `    <tr id="${r.id}"><td><code>${r.id}</code></td><td><strong>${esc(r.title)}</strong><br>${esc(r.about)}</td><td>${r.docs.map((d) => `<a href="${d.url}" rel="noopener noreferrer">${esc(d.label)}</a>`).join('<br>')}</td></tr>`);
    return `<h2>${name} <span class="count">${mine.length}</span></h2>\n<div class="scroll"><table>\n  <thead><tr><th>Rule id</th><th>What it reports and what it looks for</th><th>Kubernetes docs</th></tr></thead>\n  <tbody>\n${rows.join('\n')}\n  </tbody>\n</table></div>`;
  });
  return page('Rules', 'rules.html', `<h1>Rules</h1>
<p class="lead">podpaste has ${rules.length} rules. Each one looks for wording that Kubernetes itself prints, quotes the lines it found, and links the documentation its meaning comes from.</p>
<p>The rule id appears at the end of every answer and as <code>rule</code> in the JSON report. This page is generated from the rule definitions, so it always matches the code.</p>
${sections.join('\n')}`);
}

/** Every generated file, by path. The tests compare this with what is on disk. */
export function generated(): Record<string, string> {
  const rows = rules.map((r) => `| \`${r.id}\` | ${r.about.replace(/\|/g, '\\|')} | ${r.docs.map((d) => `[${d.label}](${d.url})`).join(', ')} |`);
  const table = `There are ${rules.length} rules.\n\n| Rule | What it looks for | Kubernetes docs |\n|---|---|---|\n${rows.join('\n')}`;
  const report = analyze(readFileSync('samples/missing-secret-key.txt', 'utf8'));
  const example = `<pre><code>${esc(JSON.stringify(report, null, 2))}</code></pre>`;
  return {
    ...diagramFiles(),
    'README.md': between(readFileSync('README.md', 'utf8'), 'rules', table).replace(/^- \d+ rules for the common failures/m, `- ${rules.length} rules for the common failures`),
    'docs/rules.html': rulesPage(),
    'docs/index.html': page('Overview', 'index.html', index(rules.length)),
    'docs/reference.html': page('Reference', 'reference.html', between(reference, 'example', example)),
  };
}

if (import.meta.main) {
  mkdirSync('docs/diagrams', { recursive: true });
  for (const [path, text] of Object.entries(generated())) writeFileSync(path, text);
}
