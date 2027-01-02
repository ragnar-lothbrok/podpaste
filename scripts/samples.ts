// Writes the sample files used by the page and by the tests. Run: node scripts/samples.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { EVENTS_NEW, POD_YAML } from '../test/fixtures.ts';
import { crashed, describeClaim, describeDeployment, describeJob, describePod, describeService, normal, ready, sched, waiting, warn } from '../test/helpers.ts';

const assigned = (name: string) => normal('Scheduled', `Successfully assigned shop/${name} to node-a`, 'default-scheduler');
const files: Record<string, string> = {
  'oom-killed.txt': describePod({ name: 'search-7f6d9c5b4-h8wzn', owner: 'ReplicaSet/search-7f6d9c5b4', containers: [crashed(137, 'OOMKilled', { name: 'search', image: 'registry.example.com/shop/search:4.2.0', limit: '256Mi' })], events: [assigned('search-7f6d9c5b4-h8wzn'), warn('BackOff', 'Back-off restarting failed container search in pod search-7f6d9c5b4-h8wzn_shop(5b0f)')] }),
  'exit-137-liveness.txt': describePod({ kubectl: 'old', containers: [crashed(137, 'Error', { extra: ['    Liveness:       http-get http://:8080/healthz delay=5s timeout=1s period=10s #success=1 #failure=3'] })], events: ['  Warning  Unhealthy  8s (x3 over 28s)   kubelet, node-a    Liveness probe failed: HTTP probe failed with statuscode: 404', '  Normal   Killing    8s                 kubelet, node-a    Container app failed liveness probe, will be restarted'] }),
  'image-and-memory.yaml': POD_YAML,
  'image-denied.txt': describePod({ status: 'Pending', containers: [waiting('ImagePullBackOff', { image: 'greenleaf/checkout:1.9' })], events: [
    assigned('api-6d5f9c7b8-m2xkq'),
    warn('Failed', 'Failed to pull image "greenleaf/checkout:1.9": rpc error: code = Unknown desc = failed to pull and unpack image "docker.io/greenleaf/checkout:1.9": failed to resolve reference "docker.io/greenleaf/checkout:1.9": pull access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed'),
    warn('Failed', 'Error: ErrImagePull')] }),
  'unschedulable.txt': describePod({ name: 'trainer-0', owner: 'StatefulSet/trainer', node: null, status: 'Pending', containers: [{ name: 'trainer', state: { is: 'Waiting' } }], events: [sched('0/6 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 node(s) had untolerated taint {dedicated: gpu}, 3 Insufficient memory. preemption: 0/6 nodes are available: 3 No preemption victims found for incoming pod, 3 Preemption is not helpful for scheduling.')] }),
  'missing-secret-key.txt': describePod({ status: 'Pending', containers: [waiting('CreateContainerConfigError')], events: [assigned('api-6d5f9c7b8-m2xkq'), warn('Failed', "Error: couldn't find key database-url in Secret shop/api-secrets")] }),
  'init-and-logs.txt': ['$ kubectl describe pod orders-58c7d9f4b6-zk2vd -n shop',
    describePod({ name: 'orders-58c7d9f4b6-zk2vd', owner: 'ReplicaSet/orders-58c7d9f4b6', status: 'Pending', init: [{ ...crashed(1), name: 'migrate', image: 'registry.example.com/shop/orders:8.0' }], containers: [waiting('PodInitializing', { name: 'orders', image: 'registry.example.com/shop/orders:8.0' })] }),
    '$ kubectl logs orders-58c7d9f4b6-zk2vd -c migrate --previous -n shop', '2026-12-08T10:14:03Z running migrations', '2026-12-08T10:14:03Z connecting as orders password=plum-tractor-91', '2026-12-08T10:14:08Z Error: connect ECONNREFUSED 10.96.12.4:5432', '2026-12-08T10:14:08Z migration stopped', ''].join('\n'),
  'command-finished.txt': describePod({ name: 'report-6b8d5c9f7-lq4rt', containers: [crashed(0, 'Completed', { name: 'report' })], events: [warn('BackOff', 'Back-off restarting failed container report in pod report-6b8d5c9f7-lq4rt_shop(91de)')] }),
  'events-table.txt': `$ kubectl get events -A\n${EVENTS_NEW}\n`,
  'job-gave-up.txt': `$ kubectl describe job nightly-report-28391040 -n shop\n${describeJob({ failed: 7, events: [normal('SuccessfulCreate', 'Created pod: nightly-report-28391040-x7k2p', 'job-controller'), warn('BackoffLimitExceeded', 'Job has reached the specified backoff limit', 'job-controller')] })}`,
  'rollout-and-pods.txt': ['$ kubectl get pods -n shop',
    'NAME                      READY   STATUS             RESTARTS      AGE',
    'api-6d5f9c7b8-m2xkq       1/1     Running            0             3d',
    'orders-58c7d9f4b6-zk2vd   0/1     CrashLoopBackOff   12 (2m ago)   41m',
    'web-5d4f6c7b8-q9w2r       0/1     ImagePullBackOff   0             14m',
    'web-7c9d8b6f5-4kz8n       1/1     Running            0             2d',
    'web-7c9d8b6f5-b7x3m       1/1     Running            0             2d',
    'web-7c9d8b6f5-jt6pd       1/1     Running            0             2d',
    '', '$ kubectl describe deployment web -n shop', describeDeployment({ progressing: 'timeout' })].join('\n'),
  'service-without-pods.txt': `$ kubectl describe service web -n shop\n${describeService({ endpoints: '' })}`,
  'claim-and-pod.txt': ['$ kubectl describe pod db-0 -n shop',
    describePod({ name: 'db-0', owner: 'StatefulSet/db', node: null, status: 'Pending', containers: [{ name: 'db', image: 'registry.example.com/shop/db:16', state: { is: 'Waiting' } }], events: [sched('0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims. preemption: 0/3 nodes are available: 3 Preemption is not helpful for scheduling.')] }),
    '$ kubectl describe pvc data-db-0 -n shop', describeClaim({ events: [warn('ProvisioningFailed', 'storageclass.storage.k8s.io "fast" not found', 'persistentvolume-controller')] })].join('\n'),
  'python-crash.txt': ['$ kubectl describe pod importer-7b9c5d6f4-x2n8k -n shop',
    describePod({ name: 'importer-7b9c5d6f4-x2n8k', owner: 'ReplicaSet/importer-7b9c5d6f4', containers: [crashed(1, 'Error', { name: 'importer', image: 'registry.example.com/shop/importer:0.9' })] }),
    '$ kubectl logs importer-7b9c5d6f4-x2n8k --previous -n shop', 'Traceback (most recent call last):', '  File "/app/main.py", line 3, in <module>', '    import psycopg2', "ModuleNotFoundError: No module named 'psycopg2'", ''].join('\n'),
  'healthy.txt': describePod({ containers: [ready], events: [assigned('api-6d5f9c7b8-m2xkq'), normal('Started', 'Started container app')] }),
};
mkdirSync('samples', { recursive: true });
for (const [name, text] of Object.entries(files)) writeFileSync(`samples/${name}`, text);
