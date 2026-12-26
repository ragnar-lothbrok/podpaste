import type { Report } from './types.ts';

const pad = (text: string, by: number) => text.split('\n').map((l) => ' '.repeat(by) + l).join('\n');

export interface Paint { bold(s: string): string; dim(s: string): string; warn(s: string): string }
const plain: Paint = { bold: (s) => s, dim: (s) => s, warn: (s) => s };

export const CHANGES = 'CHANGES THE CLUSTER';

/** Plain text report, for the terminal and for pasting into a ticket. */
export function renderText(r: Report, paint: Paint = plain): string {
  const out: string[] = [];
  const many = new Set(r.detected.map((d) => d.source)).size > 1;
  if (r.detected.length) {
    out.push(`Read: ${r.detected.map((d) => `${d.kind} (${many ? `${d.source} ` : ''}lines ${d.from}-${d.to}${d.note ? `, ${d.note}` : ''})`).join(', ')}`, '');
  }
  if (!r.findings.length) out.push(paint.bold('No rule matched.'), '');
  r.findings.forEach((f, i) => {
    out.push(paint.bold(`${i + 1}. ${f.title}`));
    const where = [f.pod && `pod ${f.pod}`, f.container && `container ${f.container}`].filter(Boolean).join(', ');
    if (where) out.push(`   ${where}`);
    out.push(`   ${f.role === 'cause' ? 'Likely cause' : 'Clue, not a full answer'}. Confidence: ${f.confidence.level}. ${f.confidence.reason}`, '', pad(f.explanation, 3), '', '   Evidence:');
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
