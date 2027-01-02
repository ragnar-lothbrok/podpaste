import { crashed, describeAutoscaler, describeClaim, describeCronJob, describeDaemonSet, describeDeployment, describeIngress, describeJob, describeNode, describePod, describeService, describeStatefulSet, normal, ready, sched, waiting, warn, type Ct } from './helpers.ts';

/** For each rule: text that must match, and close text that must not. */
export interface Case { match: Record<string, string>; miss: Record<string, string> }

const crash = (code: number, reason?: string, more?: Ct) => describePod({ containers: [crashed(code, reason, more)] });
const pull = (error: string, image = 'registry.example.com/shop/api:2.3.1') => describePod({
  status: 'Pending', containers: [waiting('ImagePullBackOff', { image })],
  events: [
    normal('Scheduled', 'Successfully assigned shop/api-6d5f9c7b8-m2xkq to node-a', 'default-scheduler'),
    normal('Pulling', `Pulling image "${image}"`),
    warn('Failed', `Failed to pull image "${image}": ${error}`),
    warn('Failed', 'Error: ErrImagePull'),
    normal('BackOff', `Back-off pulling image "${image}"`),
  ],
});
const pending = (message: string) => describePod({ node: null, status: 'Pending', containers: [{ state: { is: 'Waiting' } }], events: [sched(message)] });
const placed = (message: string) => describePod({ containers: [ready], events: [sched(message), normal('Scheduled', 'Successfully assigned shop/api-6d5f9c7b8-m2xkq to node-a', 'default-scheduler')] });
const stuck = (reason: string, message: string, wait = 'ContainerCreating') => describePod({ status: 'Pending', containers: [waiting(wait)], events: [warn(reason, message)] });
const replicaSet = (message: string) => `LAST SEEN   TYPE      REASON         OBJECT                      MESSAGE
42s         Warning   FailedCreate   replicaset/api-6d5f9c7b8    Error creating: ${message}
50s         Normal    ScalingReplicaSet   deployment/api         Scaled up replica set api-6d5f9c7b8 to 1`;

const GAVE_UP = warn('BackoffLimitExceeded', 'Job has reached the specified backoff limit', 'job-controller');
const jobEvent = (type: string, reason: string, object: string, message: string) => `NAMESPACE   LAST SEEN   TYPE      REASON                 OBJECT                            MESSAGE
shop        2m          ${type.padEnd(9)} ${reason.padEnd(22)} ${object.padEnd(33)} ${message}`;
const jobYaml = (reason: string, message: string) => `apiVersion: batch/v1
kind: Job
metadata:
  name: nightly-report-28391040
  namespace: shop
spec:
  activeDeadlineSeconds: 600
  backoffLimit: 6
status:
  conditions:
  - lastProbeTime: "2026-12-08T02:14:00Z"
    message: ${message}
    reason: ${reason}
    status: "True"
    type: Failed
  failed: 7
`;
const deploymentYaml = (type: string, status: string, reason: string, message: string) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  namespace: shop
spec:
  replicas: 3
status:
  conditions:
  - message: ${message}
    reason: ${reason}
    status: "${status}"
    type: ${type}
  unavailableReplicas: 2
`;

const NOT_FOUND = 'rpc error: code = NotFound desc = failed to pull and unpack image "registry.example.com/shop/api:2.3.1": failed to resolve reference "registry.example.com/shop/api:2.3.1": registry.example.com/shop/api:2.3.1: not found';
const DENIED = 'rpc error: code = Unknown desc = Error response from daemon: pull access denied for shop/api, repository does not exist or may require \'docker login\': denied: requested access to the resource is denied';
const UNAUTH = 'rpc error: code = Unknown desc = failed to pull and unpack image "registry.example.com/shop/api:2.3.1": failed to resolve reference "registry.example.com/shop/api:2.3.1": failed to authorize: failed to fetch anonymous token: unexpected status: 401 Unauthorized';
const RATE = 'rpc error: code = Unknown desc = failed to copy: httpReadSeeker: failed open: unexpected status code 429 Too Many Requests - Server message: toomanyrequests: You have reached your unauthenticated pull rate limit.';
const PLATFORM = 'rpc error: code = NotFound desc = failed to pull and unpack image "registry.example.com/shop/api:2.3.1": no match for platform in manifest: not found';
const NETWORK = 'rpc error: code = Unknown desc = failed to do request: Head "https://registry.example.com/v2/shop/api/manifests/2.3.1": dial tcp: lookup registry.example.com on 10.96.0.10:53: no such host';

const LIVE = '    Liveness:       http-get http://:8080/healthz delay=5s timeout=1s period=10s #success=1 #failure=3';
const RDY = '    Readiness:      http-get http://:8080/ready delay=0s timeout=1s period=10s #success=1 #failure=3';
const START = '    Startup:        http-get http://:8080/healthz delay=0s timeout=1s period=5s #success=1 #failure=12';

export const cases: Record<string, Case> = {
  'oom-killed': {
    match: { 'last state': crash(137, 'OOMKilled', { limit: '128Mi' }), 'child process killed, main exits 1': crash(1, 'OOMKilled') },
    miss: { '137 without the reason': crash(137), 'log talks about heap': `${crash(1)}\nFATAL ERROR: JavaScript heap out of memory` },
  },
  'exit-137': {
    match: { 'plain 137': crash(137), 'lost by the node': crash(137, 'ContainerStatusUnknown') },
    miss: { 'reported as OOMKilled': crash(137, 'OOMKilled'), '143 instead': crash(143) },
  },
  'exit-1': { match: { 'plain 1': crash(1) }, miss: { 'exit 2': crash(2), 'exit 127': crash(127), 'OOMKilled with 1': crash(1, 'OOMKilled') } },
  'exit-126': { match: { 'plain 126': crash(126) }, miss: { 'exit 127': crash(127), 'exit 12': crash(12) } },
  'exit-127': {
    match: { 'plain 127': crash(127) },
    miss: {
      'exit 126': crash(126),
      'runtime error has its own rule': describePod({ containers: [crashed(127, 'ContainerCannotRun')], events: [warn('Failed', 'Error: failed to start container "app": Error response from daemon: OCI runtime create failed: container_linux.go:349: starting container process caused "exec: \\"serve\\": executable file not found in $PATH": unknown')] }),
    },
  },
  'exit-139': { match: { 'plain 139': crash(139) }, miss: { 'exit 137': crash(137), 'exit 134': crash(134) } },
  'exit-143': { match: { 'plain 143': crash(143) }, miss: { 'exit 137': crash(137), 'exit 0': crash(0, 'Completed') } },
  'exit-other': {
    match: { 'exit 2': crash(2), 'abort 134': crash(134) },
    miss: { 'exit 1': crash(1), 'exit 0': crash(0, 'Completed'), 'start error 128': crash(128, 'StartError') },
  },
  'command-finished': {
    match: { 'exit 0 in a loop': crash(0, 'Completed') },
    miss: {
      'owned by a Job': describePod({ owner: 'Job/migrate', status: 'Succeeded', containers: [{ state: { is: 'Terminated', reason: 'Completed', code: 0 } }] }),
      'init container that finished': describePod({ init: [{ name: 'setup', state: { is: 'Terminated', reason: 'Completed', code: 0 }, ready: true, restarts: 1 }], containers: [ready] }),
      'finished once, never restarted': describePod({ containers: [{ state: { is: 'Terminated', reason: 'Completed', code: 0 } }] }),
      'exit 1': crash(1),
    },
  },
  'start-command-missing': {
    match: {
      'not in PATH': describePod({ containers: [crashed(128, 'StartError')], events: [warn('Failed', 'Error: failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: exec: "serve --port 80": executable file not found in $PATH: unknown')] }),
      'full path missing': describePod({ containers: [waiting('RunContainerError')], events: [warn('Failed', 'Error: failed to create containerd task: OCI runtime create failed: exec: "/app/serve": stat /app/serve: no such file or directory: unknown')] }),
    },
    miss: {
      'app cannot open a file': `${crash(1)}\nError: open /app/config.yml: no such file or directory`,
      'permission denied': describePod({ containers: [waiting('RunContainerError')], events: [warn('Failed', 'Error: OCI runtime create failed: exec: "/app/run.sh": permission denied: unknown')] }),
    },
  },
  'start-permission-denied': {
    match: { 'script without +x': describePod({ containers: [waiting('RunContainerError')], events: [warn('Failed', 'Error: failed to create containerd task: OCI runtime create failed: exec: "/app/run.sh": permission denied: unknown')] }) },
    miss: {
      'app is denied a file': `${crash(1)}\nError: EACCES: permission denied, open '/data/cache'`,
      'command not found': describePod({ containers: [waiting('RunContainerError')], events: [warn('Failed', 'Error: exec: "serve": executable file not found in $PATH: unknown')] }),
    },
  },
  'exec-format-error': {
    match: { 'in the log': `${crash(255)}\nexec /app/server: exec format error`, 'in an event': stuck('Failed', 'Error: failed to create containerd task: exec /app/server: exec format error: unknown', 'RunContainerError') },
    miss: { 'another format error': `${crash(1)}\nError: config format error on line 3`, 'exec failed otherwise': `${crash(1)}\nexec /app/server: no such file or directory` },
  },
  'dependency-unreachable': {
    match: { 'database refused': `${crash(1)}\nError: connect ECONNREFUSED 10.96.12.4:5432`, 'log alone': 'dial tcp: lookup db.shop.svc: no such host' },
    miss: { 'python module error': `${crash(1)}\nModuleNotFoundError: No module named 'psycopg2'`, 
      'pod is fine now': `${describePod({ containers: [ready] })}\nwarn: connect ECONNREFUSED 10.96.12.4:5432, retrying\ninfo: connected`,
      'connection opened': `${crash(1)}\ninfo: connection accepted from 10.96.12.4`,
      'probe event, not a log': describePod({ containers: [{}], events: [warn('Unhealthy', 'Readiness probe failed: dial tcp 10.244.1.23:8080: connect: connection refused')] }),
    },
  },
  'crash-loop-no-detail': {
    match: {
      'pod table only': 'NAME                  READY   STATUS             RESTARTS      AGE\napi-6d5f9c7b8-m2xkq   0/1     CrashLoopBackOff   5 (2m ago)    7m',
      'old event wording': 'Events:\n  Type     Reason   Age                From             Message\n  ----     ------   ----               ----             -------\n  Warning  BackOff  3s (x6 over 71s)   kubelet, node-a  Back-off restarting failed container',
      'start error without its message': crash(128, 'StartError'),
      'new event wording': '  Warning  BackOff  3s (x6 over 71s)   kubelet  Back-off restarting failed container app in pod api-6d5f9c7b8-m2xkq_shop(0c7e)',
    },
    miss: {
      'exit code is known': crash(1),
      'image back-off': 'NAME   READY   STATUS             RESTARTS   AGE\napi    0/1     ImagePullBackOff   0          7m',
    },
  },
  'image-not-found': {
    match: { containerd: pull(NOT_FOUND), docker: pull('rpc error: code = Unknown desc = Error response from daemon: manifest for shop/api:9.9 not found: manifest unknown: manifest unknown', 'shop/api:9.9') },
    miss: { 'private or missing': pull(DENIED), 'wrong platform also says not found': pull(PLATFORM), 'host not found': pull(NETWORK) },
  },
  'image-no-credentials': {
    match: { '401': pull(UNAUTH), 'cloud registry': pull('rpc error: code = Unknown desc = Error response from daemon: Get https://registry.example.com/v2/shop/api/manifests/2.3.1: no basic auth credentials') },
    miss: { 'ambiguous answer': pull(DENIED), 'rate limit mentions unauthenticated': pull(RATE), 'not found': pull(NOT_FOUND) },
  },
  'image-denied': { match: { 'docker hub': pull(DENIED) }, miss: { 'clear 401': pull(UNAUTH), 'not found': pull(NOT_FOUND) } },
  'image-rate-limit': { match: { '429': pull(RATE), 'loose message': `Failed to pull image "nginx:1.27": ${RATE}` }, miss: { '401': pull(UNAUTH), 'the app was limited, not the pull': `${crash(1)}\nHTTP 429 Too Many Requests from payment API` } },
  'image-wrong-platform': {
    match: { containerd: pull(PLATFORM), docker: pull('rpc error: code = Unknown desc = no matching manifest for linux/arm64/v8 in the manifest list entries') },
    miss: { 'tag missing': pull(NOT_FOUND), 'fails at run time instead': `${crash(255)}\nexec /app/server: exec format error` },
  },
  'image-registry-unreachable': {
    match: { dns: pull(NETWORK), certificate: pull('rpc error: code = Unknown desc = failed to do request: Head "https://registry.example.com/v2/": x509: certificate signed by unknown authority') },
    miss: { 'registry answered': pull(NOT_FOUND), 'app cannot reach a host': `${crash(1)}\ndial tcp: lookup db: no such host` },
  },
  'image-name-invalid': {
    match: { 'capital letters': describePod({ status: 'Pending', containers: [waiting('InvalidImageName', { image: 'registry.example.com/Shop/API:2.3.1' })], events: [warn('InspectFailed', 'Failed to apply default image tag "registry.example.com/Shop/API:2.3.1": couldn\'t parse image reference "registry.example.com/Shop/API:2.3.1": invalid reference format: repository name must be lowercase')] }) },
    miss: { 'valid but missing': pull(NOT_FOUND), 'app says invalid name': `${crash(1)}\nInvalid name for image field` },
  },
  'image-never-pull': {
    match: { 'policy never': describePod({ status: 'Pending', containers: [waiting('ErrImageNeverPull', { image: 'api:dev' })], events: [warn('ErrImageNeverPull', 'Container image "api:dev" is not present with pull policy of Never')] }) },
    miss: { 'already present': describePod({ containers: [ready], events: [normal('Pulled', 'Container image "api:dev" already present on machine')] }), 'ordinary failure': pull(NOT_FOUND) },
  },
  'image-pull-secret-missing': {
    match: { event: stuck('FailedToRetrieveImagePullSecret', 'Unable to retrieve some image pull secrets (regcred); attempting to pull the image may not succeed.', 'ImagePullBackOff') },
    miss: { 'pull worked anyway': describePod({ containers: [ready], events: [warn('FailedToRetrieveImagePullSecret', 'Unable to retrieve some image pull secrets (regcred); attempting to pull the image may not succeed.')] }), 'a 401 without that event': pull(UNAUTH) },
  },
  'image-pull-no-detail': {
    match: { 'state only': describePod({ status: 'Pending', containers: [waiting('ImagePullBackOff')] }), 'pod table': 'NAME   READY   STATUS         RESTARTS   AGE\napi    0/1     ErrImagePull   0          7s' },
    miss: { 'cause is given': pull(NOT_FOUND), 'container runs now': describePod({ containers: [ready], events: [normal('BackOff', 'Back-off pulling image "registry.example.com/shop/api:2.3.1"')] }) },
  },
  'configmap-missing': {
    match: { env: stuck('Failed', 'Error: configmap "api-config" not found', 'CreateContainerConfigError'), volume: stuck('FailedMount', 'MountVolume.SetUp failed for volume "config" : configmap "api-config" not found') },
    miss: { 'secret instead': stuck('Failed', 'Error: secret "api-config" not found', 'CreateContainerConfigError'), 'created later': describePod({ containers: [ready], events: [warn('FailedMount', 'MountVolume.SetUp failed for volume "config" : configmap "api-config" not found')] }), 'key missing': stuck('Failed', "Error: couldn't find key LEVEL in ConfigMap shop/api-config", 'CreateContainerConfigError') },
  },
  'secret-missing': {
    match: { env: stuck('Failed', 'Error: secret "db-login" not found', 'CreateContainerConfigError'), volume: stuck('FailedMount', 'MountVolume.SetUp failed for volume "tls" : secret "api-tls" not found') },
    miss: { 'configmap instead': stuck('Failed', 'Error: configmap "db-login" not found', 'CreateContainerConfigError'), 'app log': `${crash(1)}\nvault: secret "db-login" not found` },
  },
  'config-key-missing': {
    match: { secret: stuck('Failed', "Error: couldn't find key url in Secret shop/db-login", 'CreateContainerConfigError'), 'volume item': stuck('FailedMount', 'MountVolume.SetUp failed for volume "config" : references non-existent config key: app.yaml') },
    miss: { 'object missing': stuck('Failed', 'Error: configmap "api-config" not found', 'CreateContainerConfigError'), 'app log': `${crash(1)}\nKeyError: couldn't find key url in settings` },
  },
  'liveness-failed': {
    match: {
      'killed (old kubelet)': describePod({ kubectl: 'old', containers: [crashed(137, 'Error', { extra: [LIVE] })], events: ['  Warning  Unhealthy  8s (x3 over 28s)  kubelet, node-a  Liveness probe failed: HTTP probe failed with statuscode: 404', '  Normal   Killing    8s                 kubelet, node-a  Container app failed liveness probe, will be restarted'] }),
      'failed once': describePod({ containers: [{ state: { is: 'Running' }, extra: [LIVE] }], events: [warn('Unhealthy', 'Liveness probe failed: Get "http://10.244.1.23:8080/healthz": context deadline exceeded (Client.Timeout exceeded while awaiting headers)')] }),
    },
    miss: { 'readiness only': describePod({ containers: [{ extra: [LIVE, RDY] }], events: [warn('Unhealthy', 'Readiness probe failed: HTTP probe failed with statuscode: 503')] }), 'probe set but quiet': describePod({ containers: [{ ...ready, extra: [LIVE] }] }) },
  },
  'readiness-failed': {
    match: { 'not ready': describePod({ containers: [{ extra: [RDY] }], events: [warn('Unhealthy', 'Readiness probe failed: HTTP probe failed with statuscode: 503')] }) },
    miss: { 'ready now': describePod({ containers: [{ ...ready, extra: [RDY] }], events: [warn('Unhealthy', 'Readiness probe failed: dial tcp 10.244.1.23:8080: connect: connection refused')] }), 'liveness only': describePod({ containers: [{ extra: [LIVE] }], events: [warn('Unhealthy', 'Liveness probe failed: HTTP probe failed with statuscode: 503')] }) },
  },
  'startup-failed': {
    match: { 'killed': describePod({ containers: [crashed(143, 'Error', { extra: [START] })], events: [warn('Unhealthy', 'Startup probe failed: dial tcp 10.244.1.23:8080: connect: connection refused'), normal('Killing', 'Container app failed startup probe, will be restarted')] }) },
    miss: { 'passed in the end': describePod({ containers: [{ ...ready, extra: [START] }], events: [warn('Unhealthy', 'Startup probe failed: dial tcp 10.244.1.23:8080: connect: connection refused')] }), 'liveness kill': describePod({ containers: [crashed(137, 'Error', { extra: [LIVE] })], events: [normal('Killing', 'Container app failed liveness probe, will be restarted')] }) },
  },
  'init-failed': {
    match: { 'init loop': describePod({ status: 'Pending', init: [{ ...crashed(1), name: 'migrate' }], containers: [waiting('PodInitializing')] }), 'pod table': 'NAME   READY   STATUS                  RESTARTS   AGE\napi    0/1     Init:CrashLoopBackOff   4          3m' },
    miss: {
      'init done, main crashes': describePod({ init: [{ name: 'migrate', state: { is: 'Terminated', reason: 'Completed', code: 0 }, ready: true }], containers: [crashed(1)] }),
      'init retried and passed': describePod({ init: [{ name: 'migrate', state: { is: 'Terminated', reason: 'Completed', code: 0 }, last: { is: 'Terminated', reason: 'Error', code: 1 }, ready: true, restarts: 1 }], containers: [crashed(1)] }),
      'still in progress': 'NAME   READY   STATUS     RESTARTS   AGE\napi    0/1     Init:0/2   0          3s',
    },
  },
  'init-still-running': {
    match: { waiting: describePod({ status: 'Pending', init: [{ name: 'wait-for-db' }], containers: [waiting('PodInitializing')] }) },
    miss: { 'init sidecar, main runs': describePod({ init: [{ name: 'proxy', ready: true }], containers: [ready] }), 'init failed': describePod({ status: 'Pending', init: [{ ...crashed(1), name: 'migrate' }], containers: [waiting('PodInitializing')] }) },
  },
  'unschedulable-resources': {
    match: { cpu: pending('0/3 nodes are available: 3 Insufficient cpu. preemption: 0/3 nodes are available: 3 No preemption victims found for incoming pod.'), 'old and mixed': pending("0/5 nodes are available: 2 Insufficient memory, 3 node(s) had taint {dedicated: gpu}, that the pod didn't tolerate.") },
    miss: { 'scheduled later': placed('0/3 nodes are available: 3 Insufficient cpu.'), 'taints only': pending('0/3 nodes are available: 3 node(s) had untolerated taint {dedicated: gpu}.') },
  },
  'unschedulable-taint': {
    match: { new: pending('0/3 nodes are available: 3 node(s) had untolerated taint {dedicated: gpu}. preemption: 0/3 nodes are available: 3 Preemption is not helpful for scheduling.'), old: pending("0/3 nodes are available: 3 node(s) had taint {dedicated: gpu}, that the pod didn't tolerate."), older: pending("0/3 nodes are available: 3 node(s) had taints that the pod didn't tolerate.") },
    miss: { 'scheduled later': placed('0/3 nodes are available: 3 node(s) had untolerated taint {dedicated: gpu}.'), 'cpu only': pending('0/3 nodes are available: 3 Insufficient cpu.') },
  },
  'unschedulable-node-affinity': {
    match: { new: pending("0/3 nodes are available: 3 node(s) didn't match Pod's node affinity/selector."), old: pending("0/3 nodes are available: 3 node(s) didn't match node selector.") },
    miss: { 'pod affinity': pending("0/3 nodes are available: 3 node(s) didn't match pod affinity rules."), 'scheduled later': placed("0/3 nodes are available: 3 node(s) didn't match Pod's node affinity/selector.") },
  },
  'unschedulable-pod-affinity': {
    match: { anti: pending("0/3 nodes are available: 3 node(s) didn't match pod anti-affinity rules."), spread: pending("0/3 nodes are available: 3 node(s) didn't match pod topology spread constraints.") },
    miss: { 'node affinity': pending("0/3 nodes are available: 3 node(s) didn't match Pod's node affinity/selector."), 'volume affinity': pending('0/3 nodes are available: 3 node(s) had volume node affinity conflict.') },
  },
  'unschedulable-volume': {
    match: { unbound: pending('0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims. preemption: 0/3 nodes are available: 3 Preemption is not helpful for scheduling.'), 'unbound, old': pending('running "VolumeBinding" filter plugin for pod "api-6d5f9c7b8-m2xkq": pod has unbound immediate PersistentVolumeClaims'), missing: pending('0/3 nodes are available: persistentvolumeclaim "data" not found.'), zone: pending('0/3 nodes are available: 3 node(s) had volume node affinity conflict.') },
    miss: { 'bound in the end': placed('0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims.'), 'node affinity': pending("0/3 nodes are available: 3 node(s) didn't match Pod's node affinity/selector.") },
  },
  'unschedulable-host-port': {
    match: { taken: pending("0/3 nodes are available: 3 node(s) didn't have free ports for the requested pod ports.") },
    miss: { 'port used inside the container': `${crash(1)}\nError: listen EADDRINUSE: address already in use :::8080`, 'cpu only': pending('0/3 nodes are available: 3 Insufficient cpu.') },
  },
  'volume-mount-failed': {
    match: { attach: stuck('FailedAttachVolume', 'AttachVolume.Attach failed for volume "pvc-1f0c" : rpc error: code = DeadlineExceeded desc = context deadline exceeded'), nfs: stuck('FailedMount', 'MountVolume.SetUp failed for volume "data" : mount failed: exit status 32 mount.nfs: access denied by server while mounting files.example.com:/data'), 'timeout only': stuck('FailedMount', 'Unable to attach or mount volumes: unmounted volumes=[data], unattached volumes=[data kube-api-access-x7k2p]: timed out waiting for the condition') },
    miss: { 'configmap missing': stuck('FailedMount', 'MountVolume.SetUp failed for volume "config" : configmap "api-config" not found'), 'mounted later': describePod({ containers: [ready], events: [warn('FailedMount', 'MountVolume.SetUp failed for volume "data" : timed out')] }) },
  },
  'volume-multi-attach': {
    match: { event: describePod({ containers: [waiting('ContainerCreating')], events: [warn('FailedAttachVolume', 'Multi-Attach error for volume "pvc-1f0c" Volume is already used by pod(s) api-6d5f9c7b8-q8r7t', 'attachdetach-controller')] }) },
    miss: { 'attached later': describePod({ containers: [ready], events: [warn('FailedAttachVolume', 'Multi-Attach error for volume "pvc-1f0c" Volume is already used by pod(s) api-6d5f9c7b8-q8r7t', 'attachdetach-controller')] }), 'another attach error': describePod({ containers: [waiting('ContainerCreating')], events: [warn('FailedAttachVolume', 'AttachVolume.Attach failed for volume "pvc-1f0c" : volume not found', 'attachdetach-controller')] }) },
  },
  evicted: {
    match: { memory: describePod({ status: 'Failed', reason: 'Evicted', message: 'The node was low on resource: memory. Container app was using 812Mi, request is 128Mi, has larger consumption of memory. ' }), 'pod table': 'NAME   READY   STATUS    RESTARTS   AGE\napi    0/1     Evicted   0          3h' },
    miss: { 'failed for another reason': describePod({ status: 'Failed', reason: 'DeadlineExceeded', message: 'Pod was active on the node longer than the specified deadline' }), 'app log says evicted': `${crash(1)}\ncache: evicted 200 entries, memory low` },
  },
  'run-as-non-root': {
    match: { 'root image': stuck('Failed', 'Error: container has runAsNonRoot and image will run as root (pod: "api-6d5f9c7b8-m2xkq_shop(0c7e)", container: app)', 'CreateContainerConfigError'), 'named user': stuck('Failed', 'Error: container has runAsNonRoot and image has non-numeric user (web), cannot verify user is non-root (pod: "api_shop(0c7e)", container: app)', 'CreateContainerConfigError') },
    miss: { 'app refuses root': `${crash(1)}\nError: this server will not run as root`, 'secret missing': stuck('Failed', 'Error: secret "db-login" not found', 'CreateContainerConfigError') },
  },
  'pod-security-blocked': {
    match: { restricted: replicaSet('pods "api-6d5f9c7b8-4kz8n" is forbidden: violates PodSecurity "restricted:latest": allowPrivilegeEscalation != false (container "app" must set securityContext.allowPrivilegeEscalation=false)') },
    miss: { quota: replicaSet('pods "api-6d5f9c7b8-4kz8n" is forbidden: exceeded quota: team, requested: cpu=1, used: cpu=4, limited: cpu=4'), 'warning in a log': 'Warning: would violate PodSecurity "restricted:latest": runAsNonRoot != true' },
  },
  'permission-denied-in-log': {
    match: { 'write refused': `${crash(1)}\nError: EACCES: permission denied, mkdir '/data/cache'`, 'read-only': `${crash(1)}\nopen /app/run.pid: Read-only file system` },
    miss: { 'pod is fine': `${describePod({ containers: [ready] })}\nwarn: EACCES: permission denied, open '/opt/optional.cfg'`, 'login refused': `${crash(1)}\nFATAL: password authentication failed for user "shop"` },
  },
  'quota-exceeded': {
    match: { over: replicaSet('pods "api-6d5f9c7b8-4kz8n" is forbidden: exceeded quota: team, requested: requests.cpu=1, used: requests.cpu=4, limited: requests.cpu=4'), unset: replicaSet('pods "api-6d5f9c7b8-4kz8n" is forbidden: failed quota: team: must specify limits.memory for: app') },
    miss: { 'policy instead': replicaSet('pods "api-6d5f9c7b8-4kz8n" is forbidden: violates PodSecurity "baseline:latest": privileged (container "app" must not set securityContext.privileged=true)'), 'app quota': `${crash(1)}\nError: exceeded quota for API key` },
  },
  'pod-network-failed': {
    match: { cni: stuck('FailedCreatePodSandBox', 'Failed to create pod sandbox: rpc error: code = Unknown desc = failed to setup network for sandbox "9ac1": plugin type="bridge" failed (add): no available IP addresses') },
    miss: { 'recovered': describePod({ containers: [ready], events: [warn('FailedCreatePodSandBox', 'Failed to create pod sandbox: rpc error: code = Unknown desc = failed to setup network')] }), 'app network error': `${crash(1)}\nError: network is unreachable` },
  },
  'job-backoff-limit': {
    match: {
      describe: describeJob({ failed: 7, events: [normal('SuccessfulCreate', 'Created pod: nightly-report-28391040-x7k2p', 'job-controller'), GAVE_UP] }),
      'kubectl 1.18': describeJob({ kubectl: 'old', failed: 7, events: [GAVE_UP] }),
      'events table': jobEvent('Warning', 'BackoffLimitExceeded', 'job/nightly-report-28391040', 'Job has reached the specified backoff limit'),
      yaml: jobYaml('BackoffLimitExceeded', 'Job has reached the specified backoff limit'),
      'message alone': 'Job has reached the specified backoff limit',
    },
    miss: {
      'job finished': describeJob({ events: [normal('SuccessfulCreate', 'Created pod: nightly-report-28391040-x7k2p', 'job-controller'), normal('Completed', 'Job completed', 'job-controller')] }),
      'app retry text': `${crash(1)}\nerror: queue worker has reached the specified backoff limit for message 81`,
    },
  },
  'job-deadline-exceeded': {
    match: {
      describe: describeJob({ deadline: 600, failed: 1, events: [warn('DeadlineExceeded', 'Job was active longer than specified deadline', 'job-controller')] }),
      yaml: jobYaml('DeadlineExceeded', 'Job was active longer than specified deadline'),
      pod: describePod({ status: 'Failed', reason: 'DeadlineExceeded', message: 'Pod was active on the node longer than the specified deadline', owner: 'Job/nightly-report-28391040', containers: [{ state: { is: 'Terminated', reason: 'Error', code: 137 } }] }),
    },
    miss: {
      'gave up instead': describeJob({ deadline: 600, failed: 7, events: [GAVE_UP] }),
      'app timeout': `${crash(1)}\nrpc error: code = DeadlineExceeded desc = context deadline exceeded`,
    },
  },
  'cronjob-missed-runs': {
    match: {
      'kubectl 1.18, blocked': describeCronJob({ events: [warn('FailedNeedsStart', 'Cannot determine if job needs to be started: Too many missed start time (> 100). Set or decrease .spec.startingDeadlineSeconds or check clock skew', 'cronjob-controller')] }),
      'warning only': describeCronJob({ events: [warn('TooManyMissedTimes', 'too many missed start times. Set or decrease .spec.startingDeadlineSeconds or check clock skew', 'cronjob-controller')] }),
      'past the deadline': describeCronJob({ deadline: 10, events: [warn('MissSchedule', 'Missed scheduled time to start a job: Tue, 08 Dec 2026 02:00:00 +0000', 'cronjob-controller')] }),
      'events table': jobEvent('Warning', 'TooManyMissedTimes', 'cronjob/nightly-report', 'too many missed start times: 214. Set or decrease .spec.startingDeadlineSeconds or check clock skew'),
    },
    miss: {
      'runs fine': describeCronJob({ events: [normal('SuccessfulCreate', 'Created job nightly-report-28391040', 'cronjob-controller'), normal('SawCompletedJob', 'Saw completed job: nightly-report-28391040, status: Complete', 'cronjob-controller')] }),
      'app text': `${crash(1)}\nwarning: scheduler missed scheduled time to start a job, skipping`,
    },
  },
  'cronjob-previous-still-running': {
    match: {
      describe: describeCronJob({ policy: 'Forbid', events: [normal('JobAlreadyActive', 'Not starting job because prior execution is running and concurrency policy is Forbid', 'cronjob-controller')] }),
      'events table': jobEvent('Normal', 'JobAlreadyActive', 'cronjob/nightly-report', 'Not starting job because prior execution is running and concurrency policy is Forbid'),
    },
    miss: {
      'forbid but starting': describeCronJob({ policy: 'Forbid', events: [normal('SuccessfulCreate', 'Created job nightly-report-28391040', 'cronjob-controller')] }),
      'missing job': describeCronJob({ policy: 'Forbid', events: [normal('MissingJob', 'Active job went missing: nightly-report-28391040', 'cronjob-controller')] }),
    },
  },
  'cronjob-bad-schedule': {
    match: {
      schedule: describeCronJob({ schedule: '0 25 * * *', events: [warn('UnparseableSchedule', 'unparseable schedule: "0 25 * * *" : end of range (25) above maximum (23): 25', 'cronjob-controller')] }),
      'time zone': describeCronJob({ events: [warn('UnknownTimeZone', 'invalid timeZone: "Mars/Olympus": unknown time zone Mars/Olympus', 'cronjob-controller')] }),
      'kubectl 1.24': describeCronJob({ schedule: '61 * * * *', events: [warn('InvalidSchedule', 'invalid schedule: 61 * * * * : end of range (61) above maximum (59): 61', 'cronjob-controller')] }),
    },
    miss: {
      'only a warning about TZ': describeCronJob({ schedule: 'TZ=UTC 0 2 * * *', events: [warn('UnsupportedSchedule', 'CRON_TZ or TZ used in schedule "TZ=UTC 0 2 * * *" is not officially supported, see https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/ for more details', 'cronjob-controller')] }),
      'app text': `${crash(1)}\nerror: invalid schedule: weekly-report has no owner`,
    },
  },
  'cronjob-suspended': {
    match: {
      describe: describeCronJob({ suspend: true }),
      yaml: 'apiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: nightly-report\n  namespace: shop\nspec:\n  schedule: "0 2 * * *"\n  suspend: true\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          restartPolicy: Never\n',
    },
    miss: {
      'not suspended': describeCronJob({ suspend: false }),
      'a suspended Job is not a CronJob': describeJob({ suspend: true }),
    },
  },
  'rollout-stuck': {
    match: {
      describe: describeDeployment({ progressing: 'timeout' }),
      yaml: deploymentYaml('Progressing', 'False', 'ProgressDeadlineExceeded', 'ReplicaSet "web-5d4f6c7b8" has timed out progressing.'),
      'rollout status': '$ kubectl rollout status deployment/web -n shop\nWaiting for deployment "web" rollout to finish: 1 out of 3 new replicas have been updated...\nerror: deployment "web" exceeded its progress deadline',
    },
    miss: {
      'rolled out': describeDeployment({ progressing: 'done' }),
      'still working': describeDeployment({ progressing: 'working' }),
      'app text': `${crash(1)}\nError: upload has timed out progressing chunk 4`,
    },
  },
  'deployment-unavailable': {
    match: {
      describe: describeDeployment({ available: false, progressing: 'working' }),
      yaml: deploymentYaml('Available', 'False', 'MinimumReplicasUnavailable', 'Deployment does not have minimum availability.'),
      'rollout status': 'Waiting for deployment "web" rollout to finish: 1 out of 3 new replicas have been updated...',
    },
    miss: {
      available: describeDeployment({ available: true, progressing: 'done' }),
      'timed out, which says more': describeDeployment({ available: false, progressing: 'timeout' }),
    },
  },
  'log-code-missing': {
    match: {
      ruby: `${crash(1)}\n<internal:/usr/local/lib/ruby/3.3.0/rubygems/core_ext/kernel_require.rb>:136:in 'Kernel#require': cannot load such file -- pg (LoadError)`,
      php: `${crash(255)}\nPHP Fatal error:  Uncaught Error: Failed opening required '/app/vendor/autoload.php' (include_path='.:/usr/share/php')`,
      dotnet: `${crash(150)}\nYou must install or update .NET to run this application.`,
      python: `${crash(1)}\nTraceback (most recent call last):\n  File "/app/main.py", line 3, in <module>\n    import psycopg2\nModuleNotFoundError: No module named 'psycopg2'`,
      node: `${crash(1)}\nError: Cannot find module 'express'\nRequire stack:\n- /app/server.js`,
      java: `${crash(1)}\nError: Could not find or load main class com.example.shop.Api\nCaused by: java.lang.ClassNotFoundException: com.example.shop.Api`,
      'log only': '$ kubectl logs api-6d5f9c7b8-m2xkq --previous\nError: Unable to access jarfile /app/api.jar',
    },
    miss: {
      'pod is fine': `${describePod({ containers: [ready] })}\nwarn: Cannot find module 'fsevents', using fallback`,
      'other lookup': `${crash(1)}\nError: Cannot find user 'module-owner'`,
    },
  },
  'service-no-endpoints': {
    match: {
      describe: describeService({ endpoints: '' }),
      'kubectl 1.27': describeService({ endpoints: '<none>' }),
      'no selector': describeService({ endpoints: '<none>', selector: '<none>' }),
    },
    miss: { 'has pods': describeService(), 'external name': describeService({ type: 'ExternalName', endpoints: '<none>' }), 'app text': `${crash(1)}\nwarn: service has no Endpoints: retrying` },
  },
  'service-load-balancer-pending': {
    match: {
      describe: describeService({ type: 'LoadBalancer' }),
      'driver failed': describeService({ type: 'LoadBalancer', events: [warn('SyncLoadBalancerFailed', 'Error syncing load balancer: failed to ensure load balancer: quota for addresses is used up', 'service-controller')] }),
      table: 'NAME   TYPE           CLUSTER-IP     EXTERNAL-IP   PORT(S)        AGE\nweb    LoadBalancer   10.96.12.4     <pending>     80:31544/TCP   14m\napi    ClusterIP      10.96.12.9     <none>        80/TCP         9d',
      yaml: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: web\n  namespace: shop\nspec:\n  type: LoadBalancer\nstatus:\n  loadBalancer: {}\n',
    },
    miss: {
      'has an address': describeService({ type: 'LoadBalancer', ingress: '203.0.113.5' }),
      'table, has an address': 'NAME   TYPE           CLUSTER-IP     EXTERNAL-IP   PORT(S)        AGE\nweb    LoadBalancer   10.96.12.4     203.0.113.5   80:31544/TCP   14m',
      'not applied yet': 'apiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  type: LoadBalancer\n',
      'another type': describeService(),
    },
  },
  'ingress-backend-missing': {
    match: {
      'no such service': describeIngress('web:80 (<error: services "web" not found>)'),
      'kubectl 1.27': describeIngress('web:80 (<error: endpoints "web" not found>)'),
      'no pods': describeIngress('web:80 ()'),
    },
    miss: { works: describeIngress('web:80 (10.244.1.23:8080)'), 'default of old versions': describeIngress('web:80 (10.244.1.23:8080)', 'default-http-backend:80 (<error: endpoints "default-http-backend" not found>)') },
  },
  'volume-claim-pending': {
    match: {
      'no class': describeClaim({ storageClass: '', events: [normal('FailedBinding', 'no persistent volumes available for this claim and no storage class is set', 'persistentvolume-controller')] }),
      'unknown class': describeClaim({ events: [warn('ProvisioningFailed', 'storageclass.storage.k8s.io "fast" not found', 'persistentvolume-controller')] }),
      'driver error': describeClaim({ events: [warn('ProvisioningFailed', 'failed to provision volume with StorageClass "fast": rpc error: code = ResourceExhausted desc = volume limit reached', 'disk.csi.example.com')] }),
      'waits for a pod': describeClaim({ events: [normal('WaitForFirstConsumer', 'waiting for first consumer to be created before binding', 'persistentvolume-controller')] }),
      'waits for a driver': describeClaim({ events: [normal('ExternalProvisioning', 'Waiting for a volume to be created either by the external provisioner \'disk.csi.example.com\' or manually by the system administrator.', 'persistentvolume-controller')] }),
      table: 'NAME        STATUS    VOLUME   CAPACITY   ACCESS MODES   STORAGECLASS   AGE\ndata-db-0   Pending                                      fast           14m',
      yaml: 'apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: data-db-0\n  namespace: shop\nspec:\n  storageClassName: fast\nstatus:\n  phase: Pending\n',
      events: 'LAST SEEN   TYPE      REASON               OBJECT                            MESSAGE\n12s         Warning   ProvisioningFailed   persistentvolumeclaim/data-db-0   storageclass.storage.k8s.io "fast" not found',
    },
    miss: {
      bound: describeClaim({ status: 'Bound', events: [warn('ProvisioningFailed', 'failed to provision volume with StorageClass "fast": rpc error: code = Unavailable desc = try again', 'disk.csi.example.com')] }),
      'table, bound': 'NAME        STATUS   VOLUME     CAPACITY   ACCESS MODES   STORAGECLASS   AGE\ndata-db-0   Bound    pvc-4f1c   10Gi       RWO            fast           9d',
    },
  },
  'autoscaler-no-metrics': {
    match: {
      'no request': describeAutoscaler({ current: '<unknown>', active: 'False   FailedGetResourceMetric  the HPA was unable to compute the replica count: failed to get cpu utilization: missing request for cpu in container app of Pod web-5d4f6c7b8-q9w2r' }),
      'no metrics-server': describeAutoscaler({ current: '<unknown>', events: [warn('FailedGetResourceMetric', 'failed to get cpu utilization: unable to get metrics for resource cpu: unable to fetch metrics from resource metrics API: the server could not find the requested resource (get pods.metrics.k8s.io)', 'horizontal-pod-autoscaler')] }),
      table: 'NAME   REFERENCE        TARGETS              MINPODS   MAXPODS   REPLICAS   AGE\nweb    Deployment/web   cpu: <unknown>/70%   2         10        2          5m',
    },
    miss: { works: describeAutoscaler(), 'table, works': 'NAME   REFERENCE        TARGETS        MINPODS   MAXPODS   REPLICAS   AGE\nweb    Deployment/web   cpu: 41%/70%   2         10        2          5m' },
  },
  'autoscaler-at-maximum': {
    match: { describe: describeAutoscaler({ limited: 'True    TooManyReplicas   the desired replica count is more than the maximum replica count' }) },
    miss: { 'in range': describeAutoscaler(), 'at the minimum': describeAutoscaler({ limited: 'True    TooFewReplicas    the desired replica count is less than the minimum replica count' }) },
  },
  'node-not-ready': {
    match: {
      'no contact': describeNode({ ready: 'NodeStatusUnknown            Kubelet stopped posting node status.' }),
      network: describeNode({ ready: 'KubeletNotReady              container runtime network not ready: NetworkReady=false reason:NetworkPluginNotReady message:Network plugin returns error: cni plugin not initialized' }),
      table: 'NAME     STATUS     ROLES    AGE   VERSION\nnode-a   Ready      <none>   32d   v1.31.2\nnode-b   NotReady   <none>   32d   v1.31.2',
      yaml: 'apiVersion: v1\nkind: Node\nmetadata:\n  name: node-b\nstatus:\n  conditions:\n  - type: Ready\n    status: "Unknown"\n    reason: NodeStatusUnknown\n    message: Kubelet stopped posting node status.\n',
    },
    miss: { ready: describeNode(), 'table, ready': 'NAME     STATUS   ROLES    AGE   VERSION\nnode-a   Ready    <none>   32d   v1.31.2', 'closed on purpose': describeNode({ cordoned: true }) },
  },
  'node-under-pressure': {
    match: { disk: describeNode({ disk: 'KubeletHasDiskPressure       kubelet has disk pressure' }) },
    miss: { fine: describeNode(), 'no contact': describeNode({ ready: 'NodeStatusUnknown            Kubelet stopped posting node status.' }) },
  },
  'node-cordoned': {
    match: { describe: describeNode({ cordoned: true }), table: 'NAME     STATUS                     ROLES    AGE   VERSION\nnode-b   Ready,SchedulingDisabled   <none>   32d   v1.31.2', yaml: 'apiVersion: v1\nkind: Node\nmetadata:\n  name: node-b\nspec:\n  unschedulable: true\n' },
    miss: { open: describeNode() },
  },
  'set-pods-missing': {
    match: {
      statefulset: describeStatefulSet(1),
      daemonset: describeDaemonSet(2),
      yaml: 'apiVersion: apps/v1\nkind: StatefulSet\nmetadata:\n  name: db\n  namespace: shop\nspec:\n  replicas: 3\nstatus:\n  replicas: 1\n',
      replicaset: 'Name:           web-5d4f6c7b8\nNamespace:      shop\nSelector:       app=web\nControlled By:  Deployment/web\nReplicas:       1 current / 3 desired\nPods Status:    0 Running / 1 Waiting / 0 Succeeded / 0 Failed\nEvents:         <none>',
    },
    miss: {
      complete: describeStatefulSet(3), 'on every node': describeDaemonSet(3),
      'not applied yet': 'apiVersion: apps/v1\nkind: StatefulSet\nmetadata:\n  name: db\nspec:\n  replicas: 3\n',
      'refused, which says more': describeStatefulSet(0, [warn('FailedCreate', 'create Pod db-0 in StatefulSet db failed error: pods "db-0" is forbidden: exceeded quota: team, requested: pods=1, used: pods=4, limited: pods=4', 'statefulset-controller')]),
    },
  },
  'windows-version-mismatch': {
    match: {
      start: stuck('Failed', 'Error: failed to create containerd task: failed to create shim task: hcs::CreateComputeSystem app: The container operating system does not match the host operating system.: unknown'),
      pull: pull('rpc error: code = NotFound desc = failed to pull and unpack image "registry.example.com/shop/api:2.3.1": no matching manifest for windows/amd64 10.0.20348 in the manifest list entries'),
    },
    miss: { 'linux, other cpu': pull('no matching manifest for linux/arm64/v8 in the manifest list entries'), recovered: describePod({ containers: [ready], events: [warn('Failed', 'The container operating system does not match the host operating system.')] }) },
  },
  'exit-windows': {
    match: { 'missing dll': crash(3221225781), 'access violation': crash(3221225477), negative: crash(-1073741515), '.net': crash(3762504530) },
    miss: { 'own code': crash(3), 'linux signal': crash(139) },
  },
  'log-login-refused': {
    match: {
      postgres: `${crash(1)}\nFATAL:  password authentication failed for user "shop"`,
      mysql: `${crash(1)}\nERROR 1045 (28000): Access denied for user 'shop'@'10.244.1.23' (using password: YES)`,
      redis: `${crash(1)}\nReplyError: WRONGPASS invalid username-password pair or user is disabled.`,
      mongodb: `${crash(1)}\nMongoServerError: Authentication failed.`,
    },
    miss: { 'pod is fine': `${describePod({ containers: [ready] })}\nwarn: password authentication failed for user "guest", asking again`, 'web login': `${crash(1)}\ninfo: login page served to user 81` },
  },
  'log-certificate-rejected': {
    match: {
      go: `${crash(1)}\nGet "https://billing.example.com": tls: failed to verify certificate: x509: certificate signed by unknown authority`,
      node: `${crash(1)}\nError: unable to verify the first certificate`,
      java: `${crash(1)}\nCaused by: sun.security.validator.ValidatorException: PKIX path building failed`,
      python: `${crash(1)}\nssl.SSLCertVerificationError: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (_ssl.c:1006)`,
    },
    miss: {
      'the image pull': `${describePod({ status: 'Pending', containers: [waiting('ImagePullBackOff')] })}\nFailed to pull image "registry.example.com/shop/api:2.3.1": tls: failed to verify certificate: x509: certificate signed by unknown authority`,
      'app text': `${crash(1)}\ninfo: certificate loaded, valid for 81 days`,
    },
  },
  'log-setting-missing': {
    match: {
      named: `${crash(1)}\nError: environment variable DATABASE_URL is not set`,
      short: `${crash(1)}\nconfig: PAYMENT_API_KEY is required`,
      shell: `${crash(1)}\n/app/start.sh: line 4: DATABASE_URL: missing environment variable`,
    },
    miss: {
      'pod is fine': `${describePod({ containers: [ready] })}\nwarn: LOG_LEVEL is not set, using info`,
      'form field': `${crash(1)}\nvalidation: field postcode is required`,
    },
  },
  'log-port-in-use': {
    match: {
      node: `${crash(1)}\nError: listen EADDRINUSE: address already in use :::8080`,
      go: `${crash(1)}\n2026/12/08 10:14:08 listen tcp :8080: bind: address already in use`,
      python: `${crash(1)}\nOSError: [Errno 98] Address already in use`,
    },
    miss: {
      'pod is fine': `${describePod({ containers: [ready] })}\nwarn: metrics port: bind: address already in use, metrics disabled`,
      'other bind error': `${crash(1)}\nlisten tcp 10.9.9.9:8080: bind: cannot assign requested address`,
    },
  },
  'log-runtime-out-of-memory': {
    match: {
      java: `${crash(1)}\nException in thread "main" java.lang.OutOfMemoryError: Java heap space`,
      node: `${crash(134)}\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory`,
      go: `${crash(2)}\nfatal error: runtime: out of memory`,
    },
    miss: {
      'killed by the kernel': `${crash(137, 'OOMKilled')}\nException in thread "main" java.lang.OutOfMemoryError: Java heap space`,
      'pod is fine': `${describePod({ containers: [ready] })}\njava.lang.OutOfMemoryError: Java heap space (handled, cache cleared)`,
      'app text': `${crash(1)}\nerror: cart is out of memory cards in stock`,
    },
  },
  'log-unhandled-error': {
    match: {
      rust: `${crash(101)}\nthread 'main' panicked at src/main.rs:14:31:\ncalled \`Result::unwrap()\` on an \`Err\` value: NotPresent`,
      ruby: `${crash(1)}\n/app/worker.rb:12:in 'Hash#fetch': key not found: "QUEUE" (KeyError)`,
      php: `${crash(255)}\nPHP Fatal error:  Uncaught TypeError: cart_total(): Argument #1 must be of type array`,
      dotnet: `${crash(3762504530)}\nUnhandled exception. System.InvalidOperationException: The queue name is empty.\n   at Shop.Worker.Main()`,
      go: `${crash(2)}\npanic: runtime error: invalid memory address or nil pointer dereference\n[signal SIGSEGV: segmentation violation code=0x1 addr=0x0 pc=0x4a1f2c]\n\ngoroutine 1 [running]:\nmain.main()`,
      python: `${crash(1)}\nTraceback (most recent call last):\n  File "/app/main.py", line 41, in <module>\n    port = int(os.environ["PORT"])\nKeyError: 'PORT'`,
      java: `${crash(1)}\nException in thread "main" java.lang.IllegalStateException: Failed to load ApplicationContext\nCaused by: java.io.FileNotFoundException: /etc/shop/application.yaml (No such file or directory)`,
    },
    miss: {
      'a named error says more': `${crash(1)}\nTraceback (most recent call last):\n  File "/app/main.py", line 3, in <module>\nModuleNotFoundError: No module named 'psycopg2'`,
      'pod is fine': `${describePod({ containers: [ready] })}\nTraceback (most recent call last):\n  File "/app/job.py", line 9, in run\nValueError: bad row, skipped`,
      'app text': `${crash(1)}\nwarning: do not panic, retrying in 5s`,
    },
  },
};
