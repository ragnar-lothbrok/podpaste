import { isAbout } from './same.ts';
import type { Finding, Pod, Related } from './types.ts';

/** Findings about an object that only say that its pods have a problem. */
const ABOUT_ITS_PODS = /^(job-backoff-limit|rollout-stuck|deployment-unavailable|set-pods-missing|service-no-endpoints)$/;
const MOST = 3;

const sameSpace = (a?: string, b?: string) => !a || !b || a === b;
const selects = (selector: string | undefined, labels: Record<string, string> | undefined) => {
  const pairs = (selector ?? '').split(',').map((x) => x.trim().split('='));
  return !!labels && pairs.length > 0 && pairs.every(([k, v]) => !!k && v !== undefined && labels[k] === v);
};

/** Whether the pod was made by this object. The owner decides when the text has it, otherwise the usual form of the name. */
export function madeBy(pod: Pod, object: string, namespace?: string): boolean {
  const [kind, name] = object.split('/');
  if (!pod.name || !name || !sameSpace(pod.namespace, namespace)) return false;
  const [ownerKind, owner] = (pod.owner?.value ?? '').split('/');
  const rest = (text: string) => (text.startsWith(`${name}-`) ? text.slice(name.length + 1) : undefined);
  if (ownerKind && owner) {
    if (kind === 'deployment') return ownerKind === 'ReplicaSet' && /^[a-z0-9]{1,10}$/.test(rest(owner) ?? '');
    return ownerKind.toLowerCase() === kind && owner === name;
  }
  const tail = rest(pod.name) ?? '';
  const form: Record<string, RegExp> = { deployment: /^[a-z0-9]{6,10}-[a-z0-9]{5}$/, statefulset: /^\d+$/, replicaset: /^[a-z0-9]{5}$/, daemonset: /^[a-z0-9]{5}$/, job: /^(\d+-)?[a-z0-9]{5}$/ };
  return !!form[kind]?.test(tail);
}

/** Links a finding to the ones that explain it, when both are in the same text. A cause is shown before what it explains. */
export function relate(findings: Finding[], pods: Pod[]): void {
  const objects = new Map<string, Pod>();
  for (const p of pods) if (p.object) objects.set(`${p.namespace ?? ''} ${p.object}`, p);
  const claims = findings.filter((f) => f.rule === 'volume-claim-pending' && f.role === 'cause');
  const services = findings.filter((f) => /^service-/.test(f.rule));
  const link = (f: Finding, by: Finding[]) => {
    const seen = new Set<string>();
    // Ten pods with the same problem are one explanation.
    const list = by.filter((x) => x !== f && !seen.has(x.rule + x.title) && seen.add(x.rule + x.title)).slice(0, MOST);
    if (list.length) f.explainedBy = list.map((x): Related => ({ rule: x.rule, title: x.title, pod: x.pod, object: x.object, namespace: x.namespace }));
  };
  for (const f of findings) {
    if (f.object && ABOUT_ITS_PODS.test(f.rule)) {
      const settings = objects.get(`${f.namespace ?? ''} ${f.object}`)?.settings;
      const selector = settings?.find((s) => s.value.startsWith('Selector: '))?.value.slice(10);
      const mine = pods.filter((p) => p.name && (f.object!.startsWith('service/') ? sameSpace(p.namespace, f.namespace) && selects(selector, p.labels) : madeBy(p, f.object!, f.namespace)));
      link(f, mine.flatMap((p) => findings.find((x) => isAbout(x, p)) ?? []));
    } else if (f.pod && f.rule === 'unschedulable-volume') {
      const near = claims.filter((c) => sameSpace(c.namespace, f.namespace));
      // The pod does not name its claim here, so with several claims only one named after the pod counts.
      link(f, near.length === 1 ? near : near.filter((c) => c.object!.endsWith(`-${f.pod}`)));
    } else if (f.rule === 'dependency-unreachable') {
      const text = f.evidence.map((e) => e.text).join('\n');
      link(f, services.filter((s) => {
        const [, name] = s.object?.split('/') ?? [];
        return !!name && sameSpace(s.namespace, f.namespace) && new RegExp(`(?<![\\w.-])${name.replace(/[^a-z0-9-]/g, '\\$&')}(?=[.:\\s"']|$)`).test(text);
      }));
    }
  }
  const at = (r: Related) => findings.findIndex((x) => x.rule === r.rule && x.title === r.title && x.pod === r.pod && x.object === r.object && x.namespace === r.namespace);
  for (const f of findings.filter((x) => x.explainedBy)) for (const r of f.explainedBy!) {
    const from = at(r);
    const to = findings.indexOf(f);
    if (from > to && findings[from].role === 'cause') findings.splice(to, 0, ...findings.splice(from, 1));
  }
}
