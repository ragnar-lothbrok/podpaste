import { confident, exitEvidence, look, yaml, type Rule } from '../context.ts';
import { docs } from '../docs.ts';

const OBJECT_MISSING = /\b(configmaps?|secrets?) "[^"]+" not found|references non-existent (config|secret) key/i;
const LOG_DENIED = /\b(EACCES|EPERM|EROFS|permission denied|operation not permitted|read-only file system)\b/i;

export const platformRules: Rule[] = [
  {
    id: 'init-failed', title: 'An init container is failing, so the main containers cannot start',
    about: 'An init container ended with an error or keeps restarting.', docs: [docs.init],
    check: (ctx) => {
      if (ctx.healthy) return [];
      const table = /^Init:(Error|CrashLoopBackOff|OOMKilled|ExitCode:\d+|Signal:\d+)$/.test(ctx.pod.tableStatus?.value ?? '') ? ctx.pod.tableStatus : undefined;
      const bad = ctx.pod.containers.find((c) => c.init && [c.state, c.lastState].some((s) => s?.exitCode?.value) && !(c.state?.exitCode?.value === 0) && !c.ready?.value);
      if (!bad && !table) return [];
      const s = bad && [bad.state, bad.lastState].find((x) => x?.exitCode?.value);
      return [{
        container: bad?.name,
        explanation: `Init containers run one after another before the main containers, and each has to finish without an error. ${bad ? `"${bad.name}" does not, so the main containers are still waiting. Their own state is not the problem.` : 'One of them does not, so the main containers are still waiting.'}`,
        confidence: ['high', bad ? 'An init container has a non-zero exit code and has not completed.' : 'The pod status names an init container failure.'],
        evidence: [bad?.span, ...(s ? exitEvidence(s) : []), table?.span],
        next: [ctx.logs(bad?.name ?? '<init-container>', !!bad && bad.state?.kind !== 'terminated', 'Init containers have their own logs, which need -c.'), ctx.describe('Shows each init container and its exit code.')],
      }];
    },
  },
  {
    id: 'init-still-running', title: 'The pod is waiting for an init container to finish',
    about: 'An init container is still running. It may be waiting for something.', docs: [docs.init],
    check: (ctx) => {
      const c = ctx.pod.containers.find((x) => x.init && x.state?.kind === 'running');
      const waiting = ctx.pod.containers.some((x) => !x.init && x.state?.kind === 'waiting' && x.state.reason?.value === 'PodInitializing');
      if (!c || !waiting) return [];
      return [{
        container: c.name, role: 'clue',
        explanation: `"${c.name}" is still running, so the main containers have not started. If it has been like this for a long time, it is probably waiting for something that never comes, such as a database or a migration lock.`,
        confidence: ['low', 'It is running, not failing. Whether it has taken too long depends on what it does.'],
        evidence: [c.span, c.state!.span],
        next: [ctx.logs(c.name, false, 'Shows what it is doing or waiting for.')],
      }];
    },
  },
  {
    id: 'volume-mount-failed', title: 'A volume could not be attached or mounted',
    about: 'FailedMount and FailedAttachVolume events that are not about a missing ConfigMap or Secret.', docs: [docs.volumes, docs.pv],
    check: (ctx) => {
      if (ctx.anyStarted()) return [];
      const is = (t: string) => /(?:Mount|Attach|Map)Volume\.\S+ failed|Unable to attach or mount volumes/.test(t);
      const all = ctx.messages.filter((m) => is(m.text));
      const real = all.filter((m) => !OBJECT_MISSING.test(m.text));
      const specific = real.filter((m) => /Volume\.\S+ failed/.test(m.text)).at(-1);
      // "Unable to attach or mount" is a follow-on message, so it is only used when nothing better is there.
      if (!specific && all.length !== real.length) return [];
      const m = specific ?? real.at(-1);
      if (!m || ctx.messages.some((x) => /Multi-Attach error/.test(x.text))) return [];
      const why = /driver name \S+ not found/.test(m.text) ? ' The storage driver is not running on this node.'
        : /access denied by server|permission denied/i.test(m.text) ? ' The storage server refused access.'
          : /timed out|deadline exceeded|timeout/i.test(m.text) ? ' It ran out of time, so the storage may be unreachable, or still attaching.'
            : /no such file or directory|hostPath type check failed|does not exist/i.test(m.text) ? ' A path or device it needs does not exist on the node.'
              : '';
      return [{
        explanation: `The node could not attach or mount a volume the pod needs, so no container can start.${why}`,
        confidence: specific ? confident(m, 'Kubernetes quotes the mount error.') : ['medium', 'The mount failed, but this message only says that it took too long.'],
        evidence: [m.span],
        next: [ctx.events('Look for an earlier and more exact FailedMount event.'), look(`kubectl get pvc -n ${ctx.ns}`, 'Checks that the claims are Bound.'), look('kubectl get csinodes', 'Shows which storage drivers each node has.')],
      }];
    },
  },
  {
    id: 'volume-multi-attach', title: 'The volume is still attached to another node',
    about: 'Multi-Attach errors for a volume that allows one node at a time.', docs: [docs.pv],
    check: (ctx) => {
      if (ctx.anyStarted()) return [];
      const m = ctx.last((x) => /Multi-Attach error for volume/.test(x.text));
      if (!m) return [];
      return [{
        explanation: 'This kind of volume can be used from one node at a time, and another node still has it. It often happens in a rolling update when the new pod lands on a different node while the old one is running, or after a node failed. It can clear up by itself once the old pod is gone.',
        confidence: confident(m, 'Kubernetes names the clash.'),
        evidence: [m.span],
        next: [look(`kubectl get pods -n ${ctx.ns} -o wide`, 'Finds the other pod that uses the volume, and its node.'), look('kubectl get volumeattachments', 'Shows which node holds the volume.')],
        fixes: [yaml('strategy:\n  type: Recreate', 'For a Deployment with one replica and one such volume: stops the old pod before it starts the new one. This means a short outage at each update.')],
      }];
    },
  },
  {
    id: 'evicted', title: 'The pod was evicted because its node ran short of something',
    about: 'Evicted pods, with the resource that ran low.', docs: [docs.eviction],
    check: (ctx) => {
      const p = ctx.pod;
      const low = ctx.last((m) => /The node was low on resource|exceeds the limit|exceeded its local ephemeral storage limit|The node had condition/.test(m.text) && (m.reason === 'Evicted' || p.reason?.value === 'Evicted'));
      const status = p.reason?.value === 'Evicted' ? p.reason : p.tableStatus?.value === 'Evicted' ? p.tableStatus : undefined;
      if (!low && !status) return [];
      const what = /low on resource: ([\w-]+)/.exec(low?.text ?? '')?.[1];
      const own = /exceeds the limit|exceeded its local/.test(low?.text ?? '');
      return [{
        explanation: own ? 'The pod used more temporary disk space than its limit, so the node removed it.'
          : `The node ran low on ${what ?? 'a resource'} and removed pods to protect itself. Pods that use more than they request go first, so this pod may not be the one that used the most.`,
        confidence: ['high', 'Kubernetes gives Evicted as the reason.'],
        evidence: [status?.span, low?.span],
        next: [look('kubectl describe nodes', 'Look for MemoryPressure or DiskPressure under Conditions.'), look('kubectl get pods -A --field-selector status.phase=Failed', 'Shows whether other pods were evicted too.')],
        fixes: [yaml(`resources:\n  requests:\n    ${what === 'ephemeral-storage' || own ? 'ephemeral-storage: "<normal use>"' : 'memory: "<normal use>"'}`, 'With requests close to real use, the scheduler picks nodes with room, and the pod is less likely to be chosen for eviction.')],
      }];
    },
  },
  {
    id: 'run-as-non-root', title: 'The pod must not run as root, but the image does',
    about: 'runAsNonRoot is set and the image runs as root or as a named user.', docs: [docs.security],
    check: (ctx) => {
      const m = ctx.last((x) => /container has runAsNonRoot and image|runAsUser breaks non-root policy/.test(x.text));
      if (!m || ctx.hasStarted(m.container)) return [];
      const named = /non-numeric user \(([^)]*)\)/.test(m.text);
      return [{
        container: m.container,
        explanation: named ? 'runAsNonRoot is on, and the image sets its user by name. Kubernetes cannot tell from a name whether that user is root, so it refuses.'
          : 'runAsNonRoot is on, but the container would run as user 0, which is root. Kubernetes refuses to start it.',
        confidence: confident(m, 'Kubernetes gives this as the reason.'),
        evidence: [m.span],
        next: [look("docker image inspect <image> --format '{{.Config.User}}'", 'Shows the user set in the image. Empty means root.')],
        fixes: [yaml('securityContext:\n  runAsNonRoot: true\n  runAsUser: 1000', 'Use a numeric user that the image supports. The files it needs must be readable by that user. 1000 is an example.')],
      }];
    },
  },
  {
    id: 'pod-security-blocked', title: 'A security policy refused to create the pod',
    about: 'Pod Security admission rejected the pod.', docs: [docs.podSecurity, docs.security],
    check: (ctx) => {
      const m = ctx.last((x) => /violates PodSecurity "/.test(x.text));
      if (!m) return [];
      const level = /violates PodSecurity "([a-z]+)/.exec(m.text)?.[1];
      return [{
        explanation: `The namespace enforces the ${level ? `"${level}" ` : ''}Pod Security level, and the pod does not meet it. The pod was never created, so there is no pod to describe. The message lists each setting that has to change.`,
        confidence: confident(m, 'The API server gives the policy and the settings.'),
        evidence: [m.span],
        next: [look(`kubectl get namespace ${ctx.ns} --show-labels`, 'Shows the level the namespace enforces.')],
        fixes: [yaml('securityContext:\n  allowPrivilegeEscalation: false\n  runAsNonRoot: true\n  capabilities:\n    drop: ["ALL"]\n  seccompProfile:\n    type: RuntimeDefault', 'These container settings satisfy the usual complaints of the "restricted" level. Prefer this to loosening the namespace.')],
      }];
    },
  },
  {
    id: 'permission-denied-in-log', title: 'The application was refused access to a file or an operation',
    about: 'Permission or read-only file system errors in the logs of a failing container.', docs: [docs.security],
    check: (ctx) => {
      if (ctx.healthy) return [];
      const hits = ctx.logHits(LOG_DENIED);
      const failing = ctx.exits()[0];
      if (!hits.length || (failing && failing.code === 126)) return [];
      return [{
        container: failing?.c.name,
        explanation: 'The log shows that the system refused something the application tried. The usual reasons are a non-root user that does not own the files, a volume owned by another user, readOnlyRootFilesystem, or a port below 1024 without the right capability.',
        confidence: failing ? ['medium', 'The container exited with an error and the log shows a refusal, but the line alone does not prove it caused the exit.'] : ['low', 'Only the log was pasted, so it is not known whether the container stopped because of this.'],
        evidence: [...hits, failing?.s.exitCode?.span],
        next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.securityContext}{.spec.containers[*].securityContext}'`, 'Shows the user, group and read-only settings.')],
        fixes: [yaml('securityContext:\n  fsGroup: 1000', 'At pod level: makes supported volumes writable for that group. Use the group your application runs with.'),
          yaml('volumeMounts:\n  - name: tmp\n    mountPath: /tmp\nvolumes:\n  - name: tmp\n    emptyDir: {}', 'If the root file system is read-only, give the application a writable folder where it needs one. The volumes part goes at pod level.')],
      }];
    },
  },
  {
    id: 'quota-exceeded', title: 'The namespace quota does not allow another pod',
    about: 'A resource quota refused the pod.', docs: [docs.quota],
    check: (ctx) => {
      const m = ctx.last((x) => /is forbidden: (?:exceeded quota|failed quota)/.test(x.text));
      if (!m) return [];
      const unset = /failed quota: .*must specify/.test(m.text);
      return [{
        explanation: unset ? 'The namespace has a quota, which makes requests or limits compulsory, and this pod does not set them all.'
          : 'The namespace has a quota and this pod would go over it. The pod was never created, so there is no pod to describe.',
        confidence: confident(m, 'The API server names the quota.'),
        evidence: [m.span],
        next: [look(`kubectl describe resourcequota -n ${ctx.ns}`, 'Shows what is used and what is allowed.')],
        fixes: [yaml('resources:\n  requests:\n    cpu: "100m"\n    memory: "128Mi"\n  limits:\n    memory: "256Mi"', 'Set or lower the values so that the total fits. The numbers are examples. Raising the quota is up to whoever runs the cluster.')],
      }];
    },
  },
  {
    id: 'pod-network-failed', title: 'The node could not set up the pod\'s network or sandbox',
    about: 'FailedCreatePodSandBox events.', docs: [docs.network],
    check: (ctx) => {
      if (ctx.anyStarted()) return [];
      const m = ctx.last((x) => x.reason === 'FailedCreatePodSandBox' || /Failed to create pod sandbox/.test(x.text));
      if (!m) return [];
      const ip = /no available IP|failed to allocate for range|failed to assign an IP address/i.test(m.text);
      return [{
        explanation: ip ? 'The network plugin has no free IP address for this pod on the node. The pod itself is not at fault.'
          : 'Before any container starts, the node prepares a sandbox and its network. That step failed. The cause is on the node, often in the network plugin, and not in the application.',
        confidence: confident(m, 'Kubernetes quotes the sandbox error.'),
        evidence: [m.span],
        next: [look('kubectl get pods -n kube-system -o wide', 'Check that the network plugin pod on the same node is running.'), look('kubectl get nodes -o wide', 'Shows whether the node is Ready.')],
      }];
    },
  },
];
