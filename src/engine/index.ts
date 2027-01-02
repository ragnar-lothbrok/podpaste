import { Context, type Match, type Rule } from './context.ts';
import { parse, podIsHealthy } from './parse.ts';
import { relate } from './relate.ts';
import { rules } from './rules/index.ts';
import { isAbout } from './same.ts';
import type { Command, Evidence, Finding, Input, Line, Pod, Report, Span } from './types.ts';

export * from './types.ts';
export type { Context, Match, Rule } from './context.ts';
export { parse } from './parse.ts';
export { Masker, maskReport, MASK_NOTICE } from './mask.ts';
export { renderText, renderMarkdown, place, podSummary, SUMMARY_FROM, CHANGES, type Paint, type SummaryRow } from './render.ts';
export { isAbout, rules };

export const NAME = 'podpaste';
export const VERSION = '0.3.0';

const LEVELS = { high: 0, medium: 1, low: 2 } as const;

/** Reads pasted kubectl output and returns what it explains. Runs offline and has no side effects. */
export function analyze(input: string | Input[], ruleSet: Rule[] = rules): Report {
  const inputs = typeof input === 'string' ? [{ name: 'input', text: input }] : input;
  const { lines, detected, pods } = parse(inputs);
  const findings: Finding[] = [];
  const contexts = pods.map((p) => new Context(p, lines));

  for (const ctx of contexts) {
    for (const rule of ruleSet) for (const match of rule.check(ctx)) findings.push(finding(rule, match, ctx, lines));
  }
  findings.sort((a, b) => (a.role === b.role ? 0 : a.role === 'cause' ? -1 : 1) || LEVELS[a.confidence.level] - LEVELS[b.confidence.level]);

  relate(findings, pods);

  const notes: string[] = [];
  const named = pods.filter((p) => p.name);
  const key = (namespace?: string, name?: string) => `${namespace ?? ''}/${name ?? ''}`;
  const byPod = new Map<string, Finding[]>();
  for (const f of findings) if (f.pod) { const k = key(f.namespace, f.pod); const list = byPod.get(k); if (list) list.push(f); else byPod.set(k, [f]); }
  const about = (p: Pod) => byPod.get(key(p.namespace, p.name)) ?? [];
  if (named.some((p) => about(p).length && podIsHealthy(p))) notes.push('A pod here is running and ready now, so its findings describe an earlier problem.');
  if (contexts.some((c) => c.pod.containers.length > 1 && c.pod.logs.some((l) => !l.container))) notes.push('Logs do not say which container they came from. Check that quoted log lines belong to the container named in the finding.');

  return {
    tool: NAME, version: VERSION, detected,
    pods: named.map((p) => {
      const mine = about(p);
      return { name: p.name, namespace: p.namespace, status: p.tableStatus?.value ?? p.phase?.value, healthyNow: podIsHealthy(p), findings: mine.length, top: mine[0]?.title };
    }),
    findings, askFor: askFor(contexts, findings, detected.map((d) => d.kind)), notes,
  };
}

/** The part of a report that is about one pod, with the findings that explain it. The name can have a namespace in front, as in `shop/web-1`. */
export function onlyPod(report: Report, wanted: string): Report | undefined {
  const [name, namespace] = wanted.split('/').reverse();
  const pods = report.pods.filter((p) => p.name === name && (!namespace || p.namespace === namespace));
  if (!pods.length) return undefined;
  const mine = report.findings.filter((f) => pods.some((p) => isAbout(f, p)));
  const why = mine.flatMap((f) => f.explainedBy ?? []);
  const findings = report.findings.filter((f) => mine.includes(f) || why.some((r) => r.rule === f.rule && r.pod === f.pod && r.object === f.object && r.namespace === f.namespace));
  return { ...report, pods, findings };
}

function finding(rule: Rule, m: Match, ctx: Context, lines: Line[]): Finding {
  return {
    rule: rule.id, title: m.title ?? rule.title, role: m.role ?? 'cause',
    ...(m.workload ?? (ctx.pod.object ? { object: ctx.pod.object, namespace: ctx.pod.namespace } : { pod: ctx.pod.name, namespace: ctx.pod.namespace })), container: m.container,
    explanation: m.explanation, confidence: { level: m.confidence[0], reason: m.confidence[1] },
    evidence: quote(m.evidence, lines), next: m.next ?? [], fixes: m.fixes ?? [], docs: rule.docs,
  };
}

/** Evidence is copied from the input as it is, never rewritten. */
function quote(spans: (Span | undefined)[], lines: Line[]): Evidence[] {
  const at = new Set<number>();
  for (const s of spans) if (s) for (let i = s[0]; i <= Math.min(s[1], s[0] + 11); i++) at.add(i);
  return [...at].sort((a, b) => a - b).map((i) => ({ source: lines[i].source, line: lines[i].n, text: lines[i].text }));
}

function askFor(contexts: Context[], findings: Finding[], kinds: string[]): Command[] {
  if (findings.some((f) => f.role === 'cause' && f.confidence.level !== 'low')) return [];
  const ctx = contexts.find((c) => !c.healthy && !c.pod.object) ?? contexts.find((c) => !c.healthy) ?? contexts[0];
  const ref = ctx?.ref ?? '<pod> -n <namespace>';
  const ns = ctx?.ns ?? '<namespace>';
  const add = (run: string, why: string): Command => ({ run, why, changesCluster: false });
  const out: Command[] = [];
  if (!kinds.includes('describe')) out.push(add(`kubectl describe pod ${ref}`, 'The best single thing to paste: state, exit codes and events.'));
  if (!kinds.includes('logs')) out.push(add(`kubectl logs ${ref} --previous`, 'The log of the run that failed. Leave out --previous if the container never restarted.'));
  if (!kinds.includes('yaml') && !kinds.includes('json')) out.push(add(`kubectl get pod ${ref} -o yaml`, 'Holds status messages that describe leaves out.'));
  if (!kinds.includes('events')) out.push(add(`kubectl get events -n ${ns} --sort-by=.lastTimestamp`, 'Shows problems on other objects, such as a ReplicaSet that cannot create the pod.'));
  return out;
}
