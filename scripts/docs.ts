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

const HOME = 'https://ragnar-lothbrok.github.io/podpaste/';
const page = (title: string, description: string, current: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${HOME}docs/${current.replace('index.html', '')}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="podpaste">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${HOME}docs/${current.replace('index.html', '')}">
<meta property="og:image" content="${HOME}preview.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The podpaste recorder panel: one cause line, twelve warning lights and a timeline of the crash">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${HOME}preview.png">
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../theme.css">
<link rel="stylesheet" href="docs.css">
</head>
<body>
<header class="case">
  <div>
  <a class="brand" href="index.html"><img src="../icon.svg" alt="" width="32" height="32">podpaste <span>docs</span></a>
  <nav aria-label="Docs">
${[['index.html', 'Overview'], ['index.html#run-locally', 'Run it locally'], ['reference.html', 'Reference'], ['rules.html', 'Rules'], ['../', 'Open the tool'], ['https://github.com/ragnar-lothbrok/podpaste', 'GitHub']]
    .map(([href, label]) => `    <a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('\n')}
  </nav>
    <fieldset class="theme"><legend>Colours</legend>
      <label><input type="radio" name="theme" id="theme-auto" autocomplete="off" checked>Auto</label>
      <label><input type="radio" name="theme" id="theme-light" autocomplete="off">Light</label>
      <label><input type="radio" name="theme" id="theme-dark" autocomplete="off">Dark</label>
    </fieldset>
  </div>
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
  return page(`Kubernetes pod errors explained: ${rules.length} rules | podpaste`, 'Every Kubernetes pod failure that podpaste recognises, from CrashLoopBackOff and OOMKilled to image pulls and probes, with links to the official docs.', 'rules.html', `<h1>Kubernetes pod errors and their rules</h1>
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
    'docs/index.html': page('Kubernetes pod troubleshooting guide | podpaste docs', 'How to find out why a Kubernetes pod is failing from kubectl output alone: what podpaste reads, how it decides, an example answer and a local set-up.', 'index.html', index(rules.length)),
    'docs/reference.html': page('kubectl output analyzer: CLI and JSON report | podpaste', 'Reference for podpaste: command line options, exit codes for CI, input formats, the JSON report fields and the TypeScript engine you can call yourself.', 'reference.html', between(reference, 'example', example)),
  };
}

if (import.meta.main) {
  mkdirSync('docs/diagrams', { recursive: true });
  for (const [path, text] of Object.entries(generated())) writeFileSync(path, text);
}
