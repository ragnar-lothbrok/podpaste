/** `kubectl get pod -o yaml`, with the folded message that kubectl writes for long lines. */
export const POD_YAML = `apiVersion: v1
kind: Pod
metadata:
  name: worker-5c9d8f7b6-tt4lz
  namespace: jobs
  ownerReferences:
  - apiVersion: apps/v1
    controller: true
    kind: ReplicaSet
    name: worker-5c9d8f7b6
spec:
  containers:
  - image: registry.example.com/jobs/worker:1.4
    name: worker
    env:
    - name: DB_PASSWORD
      value: plum-tractor-91
    resources:
      limits:
        memory: 256Mi
  - image: registry.example.com/jobs/sidecar:3
    name: sidecar
  nodeName: node-b
  restartPolicy: Always
status:
  conditions:
  - lastTransitionTime: "2026-12-08T10:14:09Z"
    message: 'containers with unready status: [worker sidecar]'
    reason: ContainersNotReady
    status: "False"
    type: Ready
  containerStatuses:
  - image: registry.example.com/jobs/sidecar:3
    lastState: {}
    name: sidecar
    ready: false
    restartCount: 0
    state:
      waiting:
        message: 'rpc error: code = NotFound desc = failed to pull and unpack image
          "registry.example.com/jobs/sidecar:3": failed to resolve reference "registry.example.com/jobs/sidecar:3":
          registry.example.com/jobs/sidecar:3: not found'
        reason: ErrImagePull
  - image: registry.example.com/jobs/worker:1.4
    lastState:
      terminated:
        exitCode: 137
        finishedAt: "2026-12-08T10:14:09Z"
        reason: OOMKilled
        startedAt: "2026-12-08T10:14:02Z"
    name: worker
    ready: false
    restartCount: 6
    state:
      waiting:
        message: back-off 5m0s restarting failed container=worker pod=worker-5c9d8f7b6-tt4lz_jobs(77aa)
        reason: CrashLoopBackOff
  phase: Running
`;

export const POD_JSON = JSON.stringify({
  apiVersion: 'v1', kind: 'Pod',
  metadata: { name: 'mailer-0', namespace: 'jobs' },
  spec: { containers: [{ name: 'mailer', image: 'registry.example.com/jobs/mailer:7' }] },
  status: {
    phase: 'Pending',
    conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: '0/2 nodes are available: 2 Insufficient memory.' }],
  },
}, null, 4);

/** Events table of kubectl 1.13 and older, with separate columns for name and kind. */
export const EVENTS_113 = `LAST SEEN   FIRST SEEN   COUNT   NAME                       KIND   SUBOBJECT                 TYPE      REASON      SOURCE            MESSAGE
12s         58s          4       cart-0.15e1f0c2a9b7d3e4    Pod    spec.containers{cart}     Warning   Unhealthy   kubelet, node-a   Readiness probe failed: HTTP probe failed with statuscode: 404
58s         58s          1       cart-0.15e1f0c2a9b7aaaa    Pod                              Normal    Scheduled   default-scheduler   Successfully assigned shop/cart-0 to node-a`;

export const EVENTS_NEW = `NAMESPACE   LAST SEEN              TYPE      REASON             OBJECT        MESSAGE
shop        3s (x7 over 2m)        Warning   BackOff            pod/cart-0    Back-off restarting failed container cart in pod cart-0_shop(1b2c)
shop        9s                     Warning   FailedScheduling   pod/search-1  0/4 nodes are available: 4 node(s) had untolerated taint {node.kubernetes.io/disk-pressure: }. preemption: 0/4 nodes are available: 4 Preemption is not helpful for scheduling.`;
