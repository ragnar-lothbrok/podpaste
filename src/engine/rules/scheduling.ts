import { look, safe, yaml, type Context, type Match, type Message, type Rule } from '../context.ts';
import { docs } from '../docs.ts';
import type { Level } from '../types.ts';

/** The latest scheduler message, cut before the preemption part, which repeats the node count. */
function unscheduled(ctx: Context): { m: Message; text: string; total: number } | undefined {
  if (ctx.isScheduled()) return undefined;
  const m = ctx.last((x) => /\d+\/\d+ nodes are available/.test(x.text) || x.reason === 'FailedScheduling');
  if (!m) return undefined;
  return { m, text: m.text.split(/\s*preemption: /)[0], total: Number(/\d+\/(\d+) nodes/.exec(m.text)?.[1] ?? 0) };
}

function weigh(count: number, total: number, m: Message): [Level, string] {
  if (m.loose) return ['medium', 'The scheduler names this reason, but the message was pasted without its event row, so it may be out of date.'];
  if (!total || !count || count >= total) return ['high', 'The scheduler names this reason, and it applies to every node it counted.'];
  return ['medium', `The scheduler names this reason for ${count} of ${total} nodes. The others are ruled out by something else in the same message.`];
}

const sum = (text: string, re: RegExp) => [...text.matchAll(re)].reduce((n, x) => n + Number(x[1]), 0);

function rule(base: Omit<Rule, 'check'>, build: (ctx: Context, s: { m: Message; text: string; total: number }) => (Omit<Match, 'evidence' | 'confidence'> & { count: number; confidence?: Match['confidence'] }) | undefined): Rule {
  return {
    ...base,
    check: (ctx) => {
      const s = unscheduled(ctx);
      const b = s && build(ctx, s);
      if (!s || !b) return [];
      const { count, ...rest } = b;
      return [{ ...rest, confidence: b.confidence ?? weigh(count, s.total, s.m), evidence: [s.m.span] }];
    },
  };
}

export const schedulingRules: Rule[] = [
  rule({
    id: 'unschedulable-resources', title: 'No node has enough free room for this pod',
    about: 'Insufficient CPU, memory or another resource, or too many pods on a node.', docs: [docs.resources, docs.debugPods],
  }, (_ctx, { text }) => {
    const kinds = [...text.matchAll(/(\d+) Insufficient ([\w./-]+[\w])/g)];
    const full = sum(text, /(\d+) Too many pods/g);
    if (!kinds.length && !full) return undefined;
    const what = [...new Set(kinds.map((k) => k[2])), ...(full ? ['pod slots'] : [])].join(' and ');
    return {
      count: Math.max(full, ...kinds.map((k) => Number(k[1]))),
      explanation: `The scheduler could not find a node with enough ${what}. It compares the requests of the pod with what other pods have already reserved, not with what is really in use. A node can look idle and still be full.`,
      next: [look('kubectl describe nodes', 'The "Allocated resources" part of each node shows what is reserved.'), look(`kubectl get pod ${_ctx.ref} -o jsonpath='{.spec.containers[*].resources.requests}'`, 'Shows what this pod asks for.')],
      fixes: [yaml('resources:\n  requests:\n    cpu: "250m"\n    memory: "256Mi"', 'Lower the requests if they are higher than real use. The numbers are examples. If they are right, the cluster needs more or larger nodes.')],
    };
  }),
  rule({
    id: 'unschedulable-taint', title: 'Nodes have taints this pod does not tolerate',
    about: 'Untolerated taints, in the old and new wording.', docs: [docs.taints],
  }, (_ctx, { text, total, m }) => {
    const hits = [...text.matchAll(/(\d+) node\(s\) had (?:untolerated )?taint \{([^:}]+): ?([^}]*)\}/g)];
    const old = sum(text, /(\d+) node\(s\) had taints that the pod didn't tolerate/g);
    if (!hits.length && !old) return undefined;
    const count = hits.reduce((n, h) => n + Number(h[1]), 0) + old;
    const keys = hits.map((h) => h[2].trim());
    const only = (re: RegExp) => keys.length > 0 && keys.every((k) => re.test(k));
    const control = only(/^node-role\.kubernetes\.io\/(control-plane|master)$/) && total > count;
    const sick = only(/^node\.kubernetes\.io\//);
    // Never suggest tolerating a control plane taint or one that Kubernetes put on a sick node.
    const pick = hits.find((h) => !/^node(-role)?\.kubernetes\.io\//.test(h[2].trim()));
    const [key, value] = [pick?.[2].trim(), pick?.[3].trim()];
    return {
      count, role: control ? 'clue' : 'cause',
      confidence: control ? ['low', `The taint is real, but it covers ${count} of ${total} nodes and is there by design.`] : weigh(count, total, m),
      explanation: control
        ? 'Some nodes are reserved for the control plane. That is normal, and rarely what you want to change. Look at why the other nodes in the message were ruled out.'
        : sick ? `Kubernetes put this taint on the node itself (${keys.join(', ')}) because the node has a problem or was cordoned. Repair the node rather than adding a toleration.`
          : `A taint keeps pods away from a node unless they carry a matching toleration${keys.length ? `. Here the taint is ${keys.join(', ')}` : ''}. Add a toleration only if this pod is meant to run on those nodes.`,
      next: [look("kubectl get nodes -o custom-columns='NAME:.metadata.name,TAINTS:.spec.taints'", 'Lists the taints on each node.'), ...(sick ? [look('kubectl describe nodes', 'The Conditions part shows what is wrong with the node.')] : [])],
      fixes: control || sick || (keys.length > 0 && !pick) ? [] : [yaml(`tolerations:\n  - key: "${/^[\w./-]+$/.test(key ?? '') ? key : '<key>'}"\n    operator: "${value ? 'Equal' : 'Exists'}"${value ? `\n    value: "${/^[\w.-]+$/.test(value) ? value : '<value>'}"` : ''}\n    effect: "<effect shown on the node>"`, 'Lets the pod run on the tainted nodes. It does not steer the pod to them: use nodeSelector for that.')],
    };
  }),
  rule({
    id: 'unschedulable-node-affinity', title: 'No node matches the node selector or node affinity',
    about: 'nodeSelector or node affinity matches no usable node.', docs: [docs.assign],
  }, (ctx, { text }) => {
    const count = sum(text, /(\d+) node\(s\) didn't match (?:Pod's node affinity(?:\/selector)?|node selector|scheduler-enforced node affinity)/g);
    if (!count) return undefined;
    return {
      count,
      explanation: 'The pod asks for nodes with certain labels, and those nodes do not have them. Look for a typing mistake in the label, a label that was never put on the nodes, or a node pool with no nodes.',
      next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.nodeSelector}{.spec.affinity.nodeAffinity}'`, 'Shows which labels the pod asks for.'), look('kubectl get nodes --show-labels', 'Shows which labels the nodes have.')],
      fixes: [yaml('nodeSelector:\n  <label>: <value that a node really has>', 'Correct the selector in the workload. If the label belongs on the node, add it in your node pool settings so that new nodes get it too.')],
    };
  }),
  rule({
    id: 'unschedulable-pod-affinity', title: 'Rules about other pods leave no node to use',
    about: 'Pod affinity, anti-affinity or topology spread rules.', docs: [docs.assign, docs.spread],
  }, (ctx, { text }) => {
    const count = sum(text, /(\d+) node\(s\) (?:didn't match pod (?:anti-)?affinity|didn't satisfy existing pods anti-affinity|didn't match pod topology spread)/g);
    if (!count) return undefined;
    return {
      count,
      explanation: 'The pod must sit near, or away from, certain other pods, and no node satisfies that. A common case is anti-affinity that allows one replica per node when there are more replicas than nodes.',
      next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.affinity}{.spec.topologySpreadConstraints}'`, 'Shows the rules.'), look(`kubectl get pods -n ${ctx.ns} -o wide`, 'Shows where the other pods run.')],
      fixes: [yaml('affinity:\n  podAntiAffinity:\n    preferredDuringSchedulingIgnoredDuringExecution:\n      - weight: 100\n        podAffinityTerm:\n          topologyKey: kubernetes.io/hostname\n          labelSelector:\n            matchLabels:\n              app: <app>', 'A preferred rule spreads pods when it can, instead of refusing to run them. Use it only if sharing a node is acceptable.')],
    };
  }),
  rule({
    id: 'unschedulable-volume', title: 'The pod is waiting for a volume that is not ready',
    about: 'Unbound or missing volume claims, or a volume tied to another zone or node.', docs: [docs.pv],
  }, (ctx, { m }) => {
    const unbound = /unbound immediate PersistentVolumeClaims/.test(m.text);
    const gone = /persistentvolumeclaim "([^"]+)" not found/.exec(m.text)?.[1];
    const conflict = sum(m.text, /(\d+) node\(s\) had volume node affinity conflict/g);
    const noPv = sum(m.text, /(\d+) node\(s\) didn't find available persistent volumes to bind/g);
    if (!unbound && !gone && !conflict && !noPv) return undefined;
    return {
      count: conflict || noPv,
      explanation: gone ? `The pod uses a volume claim called "${gone}" that does not exist in its namespace.`
        : unbound ? 'The pod uses a volume claim that has no volume yet. The storage class may not exist, there may be no default class, or the storage driver may have failed to create the volume.'
          : conflict ? 'The volume exists, but it can only be used from another node or zone, and the pod cannot run there. Cloud disks usually belong to one zone.'
            : 'No existing volume fits the claim. Check the size, access mode and storage class.',
      next: [look(`kubectl get pvc -n ${ctx.ns}`, 'Shows whether the claim is Pending and which class it uses.'), look(`kubectl describe pvc ${safe(gone, '<claim>')} -n ${ctx.ns}`, 'The events at the end say why no volume was made.'), look('kubectl get storageclass', 'Shows the classes, and which one is the default.')],
      fixes: conflict ? [] : [yaml('apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: <claim>\nspec:\n  accessModes: ["ReadWriteOnce"]\n  storageClassName: <a class that exists>\n  resources:\n    requests:\n      storage: 10Gi', 'Create the claim if it is missing. The class of an existing claim cannot be edited, so check with whoever owns the data before you replace one.')],
    };
  }),
  rule({
    id: 'unschedulable-host-port', title: 'The host port is already taken on the nodes',
    about: 'A hostPort clashes with another pod.', docs: [docs.assign, docs.debugPods],
  }, (ctx, { text }) => {
    const count = sum(text, /(\d+) node\(s\) didn't have free ports/g);
    if (!count) return undefined;
    return {
      count,
      explanation: 'The pod asks for a fixed port on the node (hostPort), and another pod already uses it there. Only one pod per node can hold a given host port.',
      next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.containers[*].ports}'`, 'Shows the host port.')],
      fixes: [yaml('ports:\n  - containerPort: 8080\n    # no hostPort: use a Service to reach the pod', 'Most applications do not need hostPort.')],
    };
  }),
];
