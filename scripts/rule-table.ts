// Rewrites the rule table in README.md. Run: node scripts/rule-table.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { rules } from '../src/engine/index.ts';

const rows = rules.map((r) => `| \`${r.id}\` | ${r.about.replace(/\|/g, '\\|')} | ${r.docs.map((d) => `[${d.label}](${d.url})`).join(', ')} |`);
const table = `<!-- rules:start -->\nThere are ${rules.length} rules.\n\n| Rule | What it looks for | Kubernetes docs |\n|---|---|---|\n${rows.join('\n')}\n<!-- rules:end -->`;
const readme = readFileSync('README.md', 'utf8');
writeFileSync('README.md', readme.replace(/<!-- rules:start -->[\s\S]*<!-- rules:end -->/, () => table));
