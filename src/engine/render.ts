import type { Finding, Related, Report } from './types.ts';

const pad = (text: string, by: number) => text.split('\n').map((l) => ' '.repeat(by) + l).join('\n');

export interface Paint { bold(s: string): string; dim(s: string): string; warn(s: string): string }
const plain: Paint = { bold: (s) => s, dim: (s) => s, warn: (s) => s };

export const CHANGES = 'CHANGES THE CLUSTER';

/** What a finding is about, for example "pod web-1, container app". */
export const place = (f: Related & { container?: string }) => [f.object, f.pod && `pod ${f.pod}`, f.container && `container ${f.container}`].filter(Boolean).join(', ');

/** One line of the pod summary. */
export interface SummaryRow { name: string; label: string; namespace?: string; status?: string; state: 'finding' | 'unexplained' | 'healthy'; top?: string; findings: number }

/** The summary is shown without being asked for from this many pods on. */
export const SUMMARY_FROM = 4;

/** One row per named pod: pods with findings first, then pods that are not healthy and not explained, then healthy ones. */
export function podSummary(r: Report): SummaryRow[] {
  const order = { finding: 0, unexplained: 1, healthy: 2 } as const;
  // The namespace is only worth showing when there is more than one.
  const many = new Set(r.pods.map((p) => p.namespace).filter(Boolean)).size > 1;
  return r.pods.map((p): SummaryRow => ({
    name: p.name ?? '', label: many && p.namespace ? `${p.namespace}/${p.name}` : p.name ?? '', namespace: p.namespace, status: p.status, top: p.top, findings: p.findings,
    state: p.findings ? 'finding' : p.healthyNow ? 'healthy' : 'unexplained',
  })).sort((a, b) => order[a.state] - order[b.state]);
}

function summaryText(r: Report, paint: Paint): string[] {
  const rows = podSummary(r);
  const count = (state: SummaryRow['state']) => rows.filter((x) => x.state === state).length;
  const shown = rows.filter((x) => x.state !== 'healthy');
  const width = Math.min(48, Math.max(0, ...shown.map((x) => x.label.length)));
  const status = Math.max(0, ...shown.map((x) => (x.status ?? '').length));
  const out = [paint.bold(`Pods: ${rows.length} named, ${count('finding')} with findings, ${count('unexplained')} not healthy and not explained, ${count('healthy')} healthy`)];
  for (const x of shown) {
    const what = x.top ? `${x.top}${x.findings > 1 ? ` (+${x.findings - 1} more)` : ''}` : 'no rule matched';
    out.push(`  ${x.label.padEnd(width)}  ${(x.status ?? '').padEnd(status)}  ${what}`.trimEnd());
  }
  const other = r.findings.filter((f) => !f.pod);
  for (const f of other) out.push(`  ${(f.object ?? 'not tied to a pod').padEnd(width)}  ${''.padEnd(status)}  ${f.title}`);
  out.push('');
  return out;
}

/** Plain text report, for the terminal and for pasting into a ticket. `summaryOnly` leaves out the details of each finding. */
export function renderText(r: Report, paint: Paint = plain, opts: { summaryOnly?: boolean } = {}): string {
  const out: string[] = [];
  const many = new Set(r.detected.map((d) => d.source)).size > 1;
  if (r.detected.length) {
    out.push(`Read: ${r.detected.map((d) => `${d.kind} (${many ? `${d.source} ` : ''}lines ${d.from}-${d.to}${d.note ? `, ${d.note}` : ''})`).join(', ')}`, '');
  }
  if (opts.summaryOnly || r.pods.length >= SUMMARY_FROM) out.push(...summaryText(r, paint));
  if (opts.summaryOnly) {
    if (r.findings.length) out.push(`${r.findings.length} finding${r.findings.length > 1 ? 's' : ''} in all. Run again without --summary for the evidence, commands and fixes.`);
    else out.push(paint.bold('No rule matched.'));
    for (const n of r.notes) out.push(`Note: ${n}`);
    return `${out.join('\n').trimEnd()}\n`;
  }
  if (!r.findings.length) out.push(paint.bold('No rule matched.'), '');
  r.findings.forEach((f, i) => {
    out.push(paint.bold(`${i + 1}. ${f.title}`));
    const where = place(f);
    if (where) out.push(`   ${where}`);
    out.push(`   ${f.role === 'cause' ? 'Likely cause' : 'Clue, not a full answer'}. Confidence: ${f.confidence.level}. ${f.confidence.reason}`, '', pad(f.explanation, 3), '', ...(f.explainedBy ? ['   Explained by:', ...f.explainedBy.map((x) => `   - ${place(x)}: ${x.title}`), ''] : []), '   Evidence:');
    for (const e of f.evidence) out.push(`   ${paint.dim(`${many ? `${e.source}:` : 'line '}${e.line} |`)} ${e.text}`);
    if (f.next.length) {
      out.push('', '   To confirm:');
      for (const c of f.next) out.push(`   $ ${c.run}`, `     ${c.why}${c.changesCluster ? ` ${paint.warn(`[${CHANGES}]`)}` : ''}`);
    }
    if (f.fixes.length) {
      out.push('', '   Possible fixes:');
      for (const x of f.fixes) {
        const tag = x.changesCluster ? ` ${paint.warn(x.kind === 'yaml' ? `[${CHANGES} when applied]` : `[${CHANGES}]`)}` : '';
        out.push(`   ${x.why}${tag}`, pad(x.body, 5));
      }
    }
    out.push('', `   Docs: ${f.docs.map((d) => d.url).join('\n         ')}`, '', `   ${paint.dim(`rule: ${f.rule}`)}`, '');
  });
  if (r.askFor.length) {
    out.push(paint.bold('What to paste next:'));
    for (const c of r.askFor) out.push(`  $ ${c.run}`, `    ${c.why}`);
    out.push('');
  }
  for (const n of r.notes) out.push(`Note: ${n}`);
  return `${out.join('\n').trimEnd()}\n`;
}

/** Angle brackets would be read as HTML, and the other characters as formatting. */
const plainMd = (text: string) => text.replace(/[\\`*_<[\]|]/g, '\\$&');
/** The fence is always longer than any run of backticks inside, so pasted text cannot end the block. */
function fenced(body: string, kind = ''): string {
  const fence = '`'.repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${kind}\n${body}\n${fence}`;
}

/** The report as Markdown, for a ticket or a pull request. */
export function renderMarkdown(r: Report): string {
  const out: string[] = [`# ${r.tool}: ${r.findings[0] ? `why ${plainMd(r.findings[0].object ?? (r.findings[0].pod ? `pod ${r.findings[0].pod}` : 'this pod'))} is failing` : 'no rule matched'}`, ''];
  const many = new Set(r.detected.map((d) => d.source)).size > 1;
  const cell = (text = '') => plainMd(text).replace(/\s+/g, ' ');
  if (r.pods.length >= SUMMARY_FROM) {
    const rows = podSummary(r);
    out.push('| Pod | Status | First finding |', '|---|---|---|', ...rows.filter((x) => x.state !== 'healthy').map((x) => `| ${cell(x.label)} | ${cell(x.status)} | ${x.top ? cell(x.top) : 'no rule matched'} |`), '');
    const healthy = rows.filter((x) => x.state === 'healthy').length;
    if (healthy) out.push(`Healthy: ${healthy} of ${rows.length}.`, '');
  }
  r.findings.forEach((f: Finding, i) => {
    out.push(`## ${i + 1}. ${plainMd(f.title)}`, '');
    if (place(f)) out.push(`**Where:** ${plainMd(place(f))}  `);
    out.push(`**${f.role === 'cause' ? 'Likely cause' : 'Clue, not a full answer'}**, confidence ${f.confidence.level}. ${plainMd(f.confidence.reason)}`, '', plainMd(f.explanation), '');
    if (f.explainedBy) out.push('**Explained by**', '', ...f.explainedBy.map((x) => `- ${plainMd(`${place(x)}: ${x.title}`)}`), '');
    out.push('**Evidence**', '', fenced(f.evidence.map((e) => `${many ? `${e.source}:` : ''}${e.line} | ${e.text}`).join('\n'), 'text'), '');
    if (f.next.length) out.push('**To confirm**', '', ...f.next.flatMap((c) => [`${plainMd(c.why)}${c.changesCluster ? ` **${CHANGES}**` : ''}`, '', fenced(c.run, 'bash'), '']));
    if (f.fixes.length) out.push('**Possible fixes**', '', ...f.fixes.flatMap((x) => [`${plainMd(x.why)}${x.changesCluster ? ` **${CHANGES}${x.kind === 'yaml' ? ' when applied' : ''}**` : ''}`, '', fenced(x.body, x.kind === 'yaml' ? 'yaml' : 'bash'), '']));
    out.push(`Docs: ${f.docs.map((d) => `[${d.label}](${d.url})`).join(', ')}`, '');
  });
  if (r.askFor.length) out.push('## What to paste next', '', ...r.askFor.flatMap((c) => [plainMd(c.why), '', fenced(c.run, 'bash'), '']));
  for (const n of r.notes) out.push(`_${plainMd(n)}_`, '');
  return `${out.join('\n').trimEnd()}\n`;
}
