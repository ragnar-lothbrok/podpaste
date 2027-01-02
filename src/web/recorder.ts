// What the recorder panel shows: one warning light per area, and a tape of what happened to the pod.
// No page code in here, so it can be tested without a browser.
import { parse } from '../engine/index.ts';
import type { Finding, Pod, Report } from '../engine/types.ts';

/** The warning lights. Every rule belongs to exactly one, and a test checks that. */
export const LAMPS: [name: string, rules: RegExp, about: string][] = [
  ['Memory', /^(oom-killed|log-runtime-out-of-memory)$/, 'memory limits'],
  ['Crash', /^(exit-\d+|exit-other|exit-windows|command-finished|crash-loop-no-detail|log-code-missing|log-unhandled-error)$/, 'exit codes and errors in the log'],
  ['Start', /^(start-|exec-format)/, 'the start command'],
  ['Image', /^(image-|windows-)/, 'image pulls and Windows versions'],
  ['Config', /^(configmap|secret|config-key)-|^log-setting-missing$/, 'ConfigMaps, Secrets and settings'],
  ['Probe', /^(liveness|readiness|startup)-/, 'health probes'],
  ['Init', /^init-/, 'init containers'],
  ['Node', /^(unschedulable-|node-|evicted$|quota-exceeded$)/, 'nodes, scheduling, quota and eviction'],
  ['Volume', /^volume-/, 'volumes and volume claims'],
  ['Network', /^(dependency-unreachable|pod-network-failed|log-port-in-use)$|^(service|ingress)-/, 'connections, ports, Services and Ingress'],
  ['Security', /^(run-as-non-root|pod-security-blocked|permission-denied-in-log|log-login-refused|log-certificate-rejected)$/, 'security settings, logins and certificates'],
  ['Workload', /^(job|cronjob|rollout|deployment|set|autoscaler)-/, 'Jobs, rollouts, sets and autoscalers'],
];

export interface Lamp { name: string; about: string; state: 'off' | 'clue' | 'cause'; finding: number }

/** A light shows the first finding of its area. A cause outranks a clue. */
export function lamps(r: Report): Lamp[] {
  return LAMPS.map(([name, re, about]) => {
    const mine = r.findings.map((f, i) => ({ f, i })).filter(({ f }) => re.test(f.rule));
    const hit = mine.find(({ f }) => f.role === 'cause') ?? mine[0];
    return { name, about, state: hit?.f.role ?? 'off', finding: hit?.i ?? -1 };
  });
}

/** One mark on the tape. `line` is the line of the text it was read from. */
export interface Mark { when: string; what: string; bad: boolean; key: boolean; line: number }
export interface Tape { who: string; marks: Mark[]; earlier: number }

const MAX = 6;
const UNIT: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, y: 31536000 };
const AGE = /(?:^|\s)((?:\d+[smhdy])+)(?: \(x(\d+) over (?:\d+[smhdy])+\))?(?=\s|$)/;
const seconds = (age: string) => [...age.matchAll(/(\d+)([smhdy])/g)].reduce((n, [, v, u]) => n + Number(v) * UNIT[u], 0);
const span = (s: number) => (s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);

/** Reads the last run, the events with an age and the state now, for the pod or object of the first finding. */
export function tape(text: string, r: Report): Tape | undefined {
  const { lines, pods } = parse([{ name: 'text', text }]);
  const first: Finding | undefined = r.findings[0];
  const same = (p: Pod) => p.namespace === first?.namespace;
  const pod = (first && (pods.find((p) => same(p) && (first.object ? p.object === first.object : p.name === first.pod)))) ?? pods.find((p) => p.containers.length || p.events.length);
  if (!pod) return undefined;
  const key = new Set(first?.evidence.map((e) => e.line));
  const mark = (at: [number, number], when: string, what: string, bad: boolean): Mark => ({ when, what, bad, line: lines[at[0]].n, key: bad && lines.slice(at[0], at[1] + 1).some((l) => key.has(l.n)) });
  const marks: Mark[] = [];

  const c = pod.containers.find((x) => x.name === first?.container) ?? pod.containers.find((x) => x.lastState ?? x.state);
  const ended = [c?.state, c?.lastState].find((s) => s?.kind === 'terminated');
  if (ended) {
    // The times stand next to the exit code, a few lines further down.
    const near = lines.slice(ended.span[0], ended.span[0] + 8);
    const own = near.map((l) => l.text).join('\n');
    const time = (k: string) => Date.parse(new RegExp(`${k}(?:At)?["']?:\\s*["']?([^"'\\n]+)`, 'i').exec(own)?.[1] ?? '');
    const ran = (time('finished') - time('started')) / 1000;
    const exit = ended.exitCode?.value;
    const from = near.find((l) => /started(?:At)?["']?:/i.test(l.text));
    if (ran >= 0 && from) marks.push({ when: 'Last run', what: 'Started', bad: false, key: false, line: from.n });
    marks.push(mark(ended.span, ran >= 0 ? `${span(ran)} later` : 'Last run', `${exit === undefined ? 'ended' : `exit code ${exit}`}${ended.reason && ended.reason.value !== 'Error' ? `, ${ended.reason.value}` : ''}`, exit !== 0));
  }

  const timed = pod.events.flatMap((e) => {
    const found = AGE.exec(lines[e.span[0]].text);
    return found && e.reason ? [{ e, age: found[1], count: Number(found[2] ?? 1) }] : [];
  }).sort((a, b) => seconds(b.age) - seconds(a.age));
  for (const { e, age, count } of timed.slice(-MAX)) marks.push(mark(e.span, `${age} ago`, `${e.reason}${count > 1 ? ` ×${count}` : ''}`, e.type === 'Warning' || e.reason === 'Killing'));

  const now = c?.state?.kind === 'terminated' ? undefined : c?.state;
  const word = now?.reason?.value ?? pod.tableStatus?.value ?? now?.kind;
  const at = now?.span ?? pod.tableStatus?.span;
  if (word && at) {
    const times = c?.restarts?.value ?? 0;
    const fine = now?.kind === 'running' ? c?.ready?.value !== false : /^(running|completed)$/i.test(word);
    marks.push(mark(at, 'Now', `${word}${times ? `, ${times} restart${times > 1 ? 's' : ''}` : ''}`, !fine));
  }
  // An object that is not a pod says how it stands in its conditions, which have no age.
  const failed = pod.object ? pod.events.filter((e) => e.type === 'Warning' && e.reason && !timed.some((t) => t.e === e)).at(-1) : undefined;
  if (failed) marks.push(mark(failed.span, 'Now', failed.reason, true));
  // A Service or a claim may have neither, so the status line the finding rests on is the mark.
  if (!marks.length && pod.object) for (const f of pod.settings ?? []) if (key.has(lines[f.span[0]].n)) {
    const value = f.value.replace(/:$/, ': none');
    marks.push(mark(f.span, 'Now', value.length > 48 ? `${value.slice(0, 47)}…` : value, !/^(Selector|Type|StorageClass|Reference|Max replicas):/.test(value)));
  }
  return marks.length ? { who: pod.object ?? pod.name ?? 'this pod', marks, earlier: Math.max(0, timed.length - MAX) } : undefined;
}
