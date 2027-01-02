import { change, look, safe, yaml, type Context, type Match, type Message, type Rule } from '../context.ts';
import { docs } from '../docs.ts';
import type { Fact } from '../types.ts';

/** The object a rule looks at. `is` gives its name when it is one of these kinds. */
const is = (ctx: Context, ...kinds: string[]): string | undefined => {
  const [kind, name] = ctx.pod.object?.split('/') ?? [];
  return kinds.includes(kind) ? safe(name, `<${kind}>`) : undefined;
};
const setting = (ctx: Context, label: string): Fact | undefined => ctx.pod.settings?.find((s) => s.value.startsWith(`${label}:`));
const value = (f: Fact | undefined) => f?.value.replace(/^[^:]+:\s*/, '');
const message = (ctx: Context, test: (m: Message) => boolean) => ctx.last((m) => !!m.event && test(m));
/** A label selector goes into a command, so only plain ones are allowed through. */
const selector = (v: string | undefined) => (v && /^[\w./-]+=[\w.-]*(,[\w./-]+=[\w.-]*)*$/.test(v) ? v : undefined);

/** How many pods an object wants and has, from whichever lines the text holds. */
function counts(ctx: Context): { want: number; have: number; at: Fact[] } | undefined {
  const all = ctx.pod.settings ?? [];
  const num = (re: RegExp) => { const s = all.find((x) => re.test(x.value)); return s && { s, n: Number(re.exec(s.value)![1]) }; };
  const want = num(/^Replicas: (\d+) desired/) ?? num(/^Replicas: \d+ current \/ (\d+) desired/) ?? num(/^Desired(?: Number of Nodes Scheduled)?: (\d+)/);
  // A manifest that was never applied has a wish and no status.
  if (!want || (want.s.value.startsWith('Desired: ') && !num(/^(?:Total|Ready): (\d+)/))) return undefined;
  const have = num(/^Number of Nodes Scheduled with Available Pods: (\d+)/) ?? num(/^Ready: (\d+)/) ?? num(/^Pods Status: (\d+) Running/);
  // YAML leaves the ready count out when it is zero.
  return { want: want.n, have: have?.n ?? 0, at: [want.s, ...(have ? [have.s] : [])] };
}

export const objectRules: Rule[] = [
  {
    id: 'service-no-endpoints',
    title: 'The Service has no ready pod to send traffic to',
    about: 'A Service whose Endpoints are empty.',
    docs: [docs.debugService, docs.service],
    check: (ctx) => {
      const name = is(ctx, 'service');
      const ends = setting(ctx, 'Endpoints');
      if (!name || !ends || !/^(<none>|<unset>)?$/.test(value(ends)!) || /ExternalName/.test(value(setting(ctx, 'Type')) ?? '')) return [];
      const select = value(setting(ctx, 'Selector'));
      const none = !select || select === '<none>';
      const labels = selector(select);
      return [{
        explanation: none
          ? 'Calls to this Service fail, because it has no selector. Kubernetes then adds no pods on its own, and someone has to keep the EndpointSlice by hand. If that is not the plan, the selector is missing.'
          : 'Calls to this Service fail or hang, because no pod stands behind it. Either no pod has the labels in the selector, or the pods that have them are not ready. A difference of one letter between the selector and the pod labels is the most common reason.',
        confidence: none ? ['medium', 'The Service has no addresses and no selector. Some are set up like this on purpose.'] : ['high', 'The Service itself lists no addresses.'],
        evidence: [setting(ctx, 'Selector')?.span, ends.span],
        next: none ? [look(`kubectl get endpointslices -n ${ctx.ns} -l kubernetes.io/service-name=${name}`, 'Shows whether someone keeps the addresses by hand.')] : [
          look(`kubectl get pods -n ${ctx.ns} -l ${labels ? `'${labels}'` : '<selector>'}`, 'No pods listed: the labels do not match. Pods listed with 0/1: they are not ready, so paste one of them.'),
          look(`kubectl get pods -n ${ctx.ns} --show-labels`, 'Compare these labels with the selector.'),
        ],
      }];
    },
  },
  {
    id: 'service-load-balancer-pending',
    title: 'The Service is still waiting for its load balancer',
    about: 'A Service of type LoadBalancer without an external address.',
    docs: [docs.service],
    check: (ctx) => {
      const name = is(ctx, 'service');
      const type = setting(ctx, 'Type');
      if (!name || value(type) !== 'LoadBalancer') return [];
      const ip = setting(ctx, 'External IP');
      // describe has a line for the address only when there is one, and always has the Selector line.
      if (ip ? value(ip) !== '<pending>' : !setting(ctx, 'Selector') || setting(ctx, 'LoadBalancer Ingress')) return [];
      const said = message(ctx, (m) => /SyncLoadBalancerFailed|CreatingLoadBalancerFailed/.test(m.reason));
      return [{
        role: said ? 'cause' : 'clue',
        explanation: said
          ? 'Something in the cluster tried to make the load balancer and failed. The quoted event has its answer, often a limit, a missing right or a network that does not exist.'
          : 'Kubernetes does not make load balancers itself. A cloud provider or a tool such as MetalLB has to do it, usually within a few minutes. If this lasts, the cluster has nothing that does it, which is normal for a local cluster.',
        confidence: said ? ['high', 'An event gives the reason.'] : ['medium', 'The address is missing now, but a new Service looks the same for the first minutes.'],
        evidence: [type?.span, ip?.span, said?.span],
        next: [look(`kubectl describe service ${name} -n ${ctx.ns}`, 'The events say whether anything tried to make the load balancer.')],
        fixes: said ? [] : [change(`kubectl patch service ${name} -n ${ctx.ns} -p '{"spec":{"type":"NodePort"}}'`, 'Without a load balancer: opens a port on every node instead. Check that this is allowed where the cluster runs.')],
      }];
    },
  },
  {
    id: 'ingress-backend-missing',
    title: 'The Ingress points to a Service that cannot answer',
    about: 'An Ingress rule whose Service is missing or has no ready pods.',
    docs: [docs.ingress, docs.debugService],
    check: (ctx) => {
      if (!is(ctx, 'ingress')) return [];
      // Older versions of kubectl always complain about this default, also when all is well.
      const bad = (ctx.pod.settings ?? []).filter((s) => !s.value.includes('default-http-backend') && (/<error: |\s\S+:\S+ \((?:<none>)?\)$/.test(s.value)));
      if (!bad.length) return [];
      const missing = bad.map((s) => /<error: (?:services|endpoints) "([^"]+)" not found>/.exec(s.value)?.[1]).find(Boolean);
      const service = safe(missing ?? /(\S+):\S+ \(/.exec(bad[0].value)?.[1], '<service>');
      return [{
        explanation: missing
          ? `The rule sends traffic to the Service "${service}", which does not exist in the namespace of this Ingress. Visitors get an error such as 503. An Ingress can only use Services of its own namespace.`
          : 'The Service in this rule exists, but no ready pod stands behind it, so visitors get an error such as 503.',
        confidence: missing ? ['high', 'kubectl looked the Service up and did not find it.'] : ['medium', 'kubectl shows no address for the Service.'],
        evidence: bad.slice(0, 4).map((s) => s.span),
        next: [look(`kubectl get service -n ${ctx.ns}`, 'Compare the names and ports with the rule.'), look(`kubectl describe service ${service} -n ${ctx.ns}`, 'If it exists, paste this to see why it has no pods.')],
      }];
    },
  },
  {
    id: 'volume-claim-pending',
    title: 'The volume claim is not bound to a volume',
    about: 'A PersistentVolumeClaim that stays Pending, with the reason when an event gives one.',
    docs: [docs.pv, docs.storageClass],
    check: (ctx) => {
      const name = is(ctx, 'persistentvolumeclaim');
      const status = setting(ctx, 'Status');
      if (!name || (status && value(status) !== 'Pending')) return [];
      const m = message(ctx, (x) => /^(ProvisioningFailed|FailedBinding|WaitForFirstConsumer|WaitForPodScheduled|ExternalProvisioning)$/.test(x.reason));
      if (!m && !status) return [];
      const evidence = [setting(ctx, 'StorageClass')?.span, status?.span, m?.span];
      const classes = look('kubectl get storageclass', 'Lists the classes this cluster has. The default one is marked.');
      const noClass = /storageclass\S* "([^"]+)" not found/.exec(m?.text ?? '')?.[1];
      const out = (more: Partial<Match> & Pick<Match, 'explanation' | 'confidence'>): Match[] => [{ evidence, next: [classes, look(`kubectl describe pvc ${name} -n ${ctx.ns}`, 'The events say what the storage system answered.')], ...more }];
      if (noClass) return out({
        title: 'The volume claim names a storage class that does not exist',
        explanation: `The claim asks for the storage class "${safe(noClass, '<name>')}", and this cluster has no class with that name. Names differ between clusters, so this often happens when a manifest moves from one to another. The class of an existing claim cannot be changed, so the claim has to be made again under a class that exists.`,
        confidence: ['high', 'The event says that the storage class was not found.'],
      });
      if (/no storage class is set/.test(m?.text ?? '')) return out({
        title: 'The volume claim has no storage class, and no volume fits it',
        explanation: 'The claim names no storage class and the cluster has no default one, so nothing makes a volume for it. It waits until someone adds a volume of the right size and access mode by hand.',
        confidence: ['high', 'The event gives this as the reason.'],
        fixes: [yaml(`kind: PersistentVolumeClaim\nspec:\n  storageClassName: <a class from the list>`, 'For a new claim: names a class. An existing claim has to be made again.')],
      });
      if (m?.reason === 'ProvisioningFailed') return out({
        title: 'The storage system could not make the volume',
        explanation: 'The storage class exists and its driver was asked for a volume, but it answered with an error. The quoted event has the answer. Common reasons are a limit that was reached, missing rights of the driver, or a size or access mode that it does not offer.',
        confidence: ['high', 'The event has the answer of the storage driver.'],
      });
      if (/^WaitFor/.test(m?.reason ?? '')) return out({
        role: 'clue', title: 'The volume claim waits for a pod to use it',
        explanation: 'This is normal. The storage class makes the volume only once a pod that uses the claim has a node, so that both end up in the same place. If a pod already uses it, the pod is what is stuck.',
        confidence: ['high', 'The event says that the claim waits for its first user.'],
        next: [look(`kubectl get pods -n ${ctx.ns}`, 'Find the pod that uses this claim, and paste its describe output.')],
      });
      if (m) return out({
        role: 'clue', title: 'The volume claim waits for its storage driver',
        explanation: 'Kubernetes handed the claim to a storage driver and has no answer yet. This is normal for a minute. If it lasts, the driver is not installed or its pods are failing.',
        confidence: ['medium', 'The event shows who was asked, and no answer is in the text.'],
        next: [look('kubectl get csidrivers', 'Shows which storage drivers are installed.'), look('kubectl get pods -n kube-system', 'Drivers often run here. Look for pods that are not ready.')],
      });
      return out({
        role: 'clue',
        explanation: 'The claim is Pending, so pods that use it cannot start. The text does not say why. The events of the claim do.',
        confidence: ['medium', 'The status is certain, and it is normal for a claim that no pod uses yet.'],
      });
    },
  },
  {
    id: 'autoscaler-no-metrics',
    title: 'The autoscaler cannot read its metrics, so it does not scale',
    about: 'A HorizontalPodAutoscaler with the condition ScalingActive False, or unknown targets.',
    docs: [docs.autoscale, docs.resources],
    check: (ctx) => {
      const name = is(ctx, 'horizontalpodautoscaler');
      if (!name) return [];
      const m = message(ctx, (x) => /^(FailedGet\w*Metrics?|FailedComputeMetricsReplicas|InvalidMetricSourceType)$/.test(x.reason));
      const unknown = ctx.pod.settings?.find((s) => s.value.includes('<unknown>'));
      if (!m && !unknown) return [];
      const request = /missing request for (\w+)/.exec(m?.text ?? '')?.[1];
      const server = /could not find the requested resource|metrics\.k8s\.io|no metrics returned/.test(m?.text ?? '');
      return [{
        role: m ? 'cause' : 'clue',
        title: request ? `The autoscaler needs a ${request} request on every container` : undefined,
        explanation: request
          ? `The target is a share of the ${request} request, and at least one container of the pods has none. Without it there is nothing to take a share of. Containers that other tools add to the pod count too.`
          : server ? 'The autoscaler asks metrics-server for the current use and gets no answer. Usually metrics-server is not installed in this cluster, or its own pod is failing.'
            : 'The autoscaler shows no current value for its target, so it leaves the number of pods as it is. Either metrics-server does not answer, or a container has no request for the resource it scales on.',
        confidence: m ? ['high', 'The autoscaler gives this as its reason.'] : ['medium', 'The value is unknown now. This is also normal for the first minute after the pods start.'],
        evidence: [unknown?.span, m?.span],
        next: [
          look(`kubectl describe hpa ${name} -n ${ctx.ns}`, 'The conditions and events give the reason.'),
          ...(request ? [] : [look('kubectl get apiservice v1beta1.metrics.k8s.io', 'AVAILABLE must be True. If there is no such service, metrics-server is not installed.')]),
          look(`kubectl top pods -n ${ctx.ns}`, 'Works only when metrics-server does.'),
        ],
        fixes: request === 'cpu' || request === 'memory' ? [yaml(`resources:\n  requests:\n    ${request}: <what the container normally uses>`, 'Goes on every container of the pods that are scaled.')] : [],
      }];
    },
  },
  {
    id: 'autoscaler-at-maximum',
    title: 'The autoscaler wants more pods than it may start',
    about: 'A HorizontalPodAutoscaler with the condition ScalingLimited and the reason TooManyReplicas.',
    docs: [docs.autoscale],
    check: (ctx) => {
      const name = is(ctx, 'horizontalpodautoscaler');
      const m = name && message(ctx, (x) => x.reason === 'TooManyReplicas');
      if (!m) return [];
      return [{
        role: 'clue',
        explanation: 'The load asks for more pods than the maximum allows, so the pods that run are busier than planned. That can show up as slow answers, failed probes and restarts. Either the maximum is too low, or something uses more than it should.',
        confidence: ['medium', 'The limit is certain. Whether it causes your problem is not in the text.'],
        evidence: [setting(ctx, 'Max replicas')?.span, m.span],
        next: [look(`kubectl get hpa ${name} -n ${ctx.ns}`, 'Compares the current load with the target.'), look(`kubectl top pods -n ${ctx.ns}`, 'Shows whether all pods are busy, or only one.')],
        fixes: [change(`kubectl patch hpa ${name} -n ${ctx.ns} -p '{"spec":{"maxReplicas":<higher number>}}'`, 'Allows more pods. Check first that the nodes have room for them.')],
      }];
    },
  },
  {
    id: 'node-not-ready',
    title: 'The node is not ready',
    about: 'A node with the condition Ready False or Unknown, or the status NotReady.',
    docs: [docs.nodes, docs.debugCluster],
    check: (ctx) => {
      const name = is(ctx, 'node');
      if (!name) return [];
      const m = message(ctx, (x) => /^Ready\s/.test(x.text) || /^(NodeStatusUnknown|KubeletNotReady)$/.test(x.reason));
      const table = setting(ctx, 'Status');
      if (!m && !/^NotReady\b/.test(value(table) ?? '')) return [];
      const gone = m && (m.reason === 'NodeStatusUnknown' || /stopped posting/.test(m.text));
      const network = m && /network\w* (?:plugin )?(?:is )?not ready|NetworkPluginNotReady|cni/i.test(m.text);
      return [{
        explanation: gone
          ? 'The control plane has not heard from this node for a while. The machine may be off or overloaded, its network may be down, or the kubelet on it has stopped. After about five minutes its pods are replaced on other nodes, except those that are bound to it.'
          : network ? 'The kubelet runs, but the network plugin of the cluster is not set up on this node. New pods cannot get an address here. The pod of the network plugin on this node is the place to look.'
            : 'The node does not take new pods, and its pods may be moved. The reason is in the Ready condition of the node.',
        confidence: m ? ['high', 'The Ready condition of the node says so.'] : ['high', 'The status of the node is NotReady.'],
        evidence: [table?.span, m?.span],
        next: [
          look(`kubectl describe node ${name}`, 'The conditions give the reason, and the events show what came before.'),
          look(`kubectl get pods -A -o wide --field-selector spec.nodeName=${name}`, 'Shows which pods this touches. Look at the network plugin and kube-proxy pods first.'),
        ],
      }];
    },
  },
  {
    id: 'node-under-pressure',
    title: 'The node is running out of a resource',
    about: 'A node with MemoryPressure, DiskPressure or PIDPressure.',
    docs: [docs.eviction, docs.nodes],
    check: (ctx) => {
      const name = is(ctx, 'node');
      const m = name && message(ctx, (x) => /^(Memory|Disk|PID)Pressure\s+True/.test(x.text) || /^KubeletHas(InsufficientMemory|DiskPressure|InsufficientPID)$/.test(x.reason));
      if (!m) return [];
      const what = /Disk/.test(m.reason) ? 'disk space' : /PID/.test(m.reason) ? 'process numbers' : 'memory';
      return [{
        title: `The node is running out of ${what}`,
        explanation: `The node is short of ${what}. It takes no new pods of some kinds and evicts running ones to get room. Pods that use more than they asked for go first.${what === 'disk space' ? ' Old images and large log files are the usual reason.' : ''}`,
        confidence: ['high', 'The node reports this condition itself.'],
        evidence: [m.span],
        next: [
          what === 'memory' ? look(`kubectl top pods -A --sort-by=memory`, 'Shows what uses the most. Needs metrics-server.') : look(`kubectl describe node ${name}`, 'The events show what the node did about it.'),
          look(`kubectl get pods -A --field-selector status.phase=Failed`, 'Lists pods that were evicted.'),
        ],
      }];
    },
  },
  {
    id: 'node-cordoned',
    title: 'The node is closed for new pods',
    about: 'A node with SchedulingDisabled, which is what kubectl cordon and drain set.',
    docs: [docs.nodes, docs.taints],
    check: (ctx) => {
      const name = is(ctx, 'node');
      const at = [setting(ctx, 'Status'), setting(ctx, 'Unschedulable')].find((s) => /SchedulingDisabled|^Unschedulable: true/.test(s?.value ?? ''));
      if (!name || !at) return [];
      return [{
        role: 'clue',
        explanation: 'Someone or some tool has closed this node, usually before maintenance or an upgrade. Pods on it keep running, and new ones go elsewhere. If the other nodes are full, new pods stay Pending.',
        confidence: ['medium', 'The setting is certain. Whether it was left on by mistake is not in the text.'],
        evidence: [at.span],
        next: [look(`kubectl describe node ${name}`, 'Shows since when, and which pods are still on it.')],
        fixes: [change(`kubectl uncordon ${name}`, 'Opens the node again. Ask first whether maintenance is still going on.')],
      }];
    },
  },
  {
    id: 'set-pods-missing',
    title: 'Fewer pods run than were asked for',
    about: 'A StatefulSet, DaemonSet or ReplicaSet with fewer running or ready pods than it wants.',
    docs: [docs.statefulSet, docs.daemonSet],
    check: (ctx) => {
      const name = is(ctx, 'statefulset', 'daemonset', 'replicaset');
      const n = name && counts(ctx);
      // An event about a pod that could not be made says more, and has a rule of its own.
      if (!n || n.have >= n.want || message(ctx, (m) => m.reason === 'FailedCreate' && /is forbidden/.test(m.text))) return [];
      const kind = ctx.pod.object!.split('/')[0];
      const text: Record<string, string> = {
        statefulset: 'A StatefulSet starts its pods one after the other and waits until each one is ready. So look at the first pod that is not ready: it holds up all that come after it. Changing the StatefulSet does not always replace a broken pod on its own.',
        daemonset: 'A DaemonSet wants one pod on every node that fits. The missing ones are on nodes where the pod cannot start or is not ready, so find out which nodes those are.',
        replicaset: 'The ReplicaSet has made fewer running pods than it was asked for. Its pods cannot start or are not ready yet.',
      };
      return [{
        role: 'clue', title: `${n.have} of ${n.want} pods of the ${{ statefulset: 'StatefulSet', daemonset: 'DaemonSet', replicaset: 'ReplicaSet' }[kind]} are running`,
        explanation: `${text[kind]} This is also normal for a short time after a change.`,
        confidence: ['medium', 'The numbers are certain. Why the pods are missing is in the pods.'],
        evidence: n.at.map((s) => s.span),
        next: [
          look(`kubectl get pods -n ${ctx.ns} -o wide`, 'Find the pods of this set that are not ready, and their nodes.'),
          look(`kubectl describe pod <pod> -n ${ctx.ns}`, 'Paste this for the first one that is not ready.'),
        ],
      }];
    },
  },
  {
    id: 'windows-version-mismatch',
    title: 'The Windows version of the image does not fit the node',
    about: 'A Windows container that was built for another Windows version than the node runs.',
    docs: [docs.windows, docs.assign],
    check: (ctx) => {
      const m = ctx.last((x) => /container operating system does not match the host operating system|0xc0370101|no matching manifest for windows\/|no match for platform in manifest.*windows/i.test(x.text));
      if (!m || ctx.hasStarted(m.container)) return [];
      return [{
        container: m.container,
        explanation: 'Windows containers share the core of Windows with their node, so an image for one version of Windows Server does not run on another. Use an image that is built for the version of the node, or send the pod to a node that fits.',
        confidence: m.loose ? ['medium', 'The message is clear, but it was pasted without its event row.'] : ['high', 'The runtime on the node gives this reason.'],
        evidence: [m.span],
        next: [look('kubectl get nodes -L node.kubernetes.io/windows-build', 'Shows the Windows build of every node.')],
        fixes: [yaml('nodeSelector:\n  kubernetes.io/os: windows\n  node.kubernetes.io/windows-build: "<build from the list, such as 10.0.20348>"', 'Sends the pod only to nodes with this build.')],
      }];
    },
  },
];
