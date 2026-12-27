/** Builds full `kubectl describe pod` text. Layout follows kubectl v1.18 ("old") and v1.31 ("new"). */
export interface St { is: 'Running' | 'Waiting' | 'Terminated'; reason?: string; message?: string; code?: number }
export interface Ct { name?: string; image?: string; state?: St; last?: St; ready?: boolean; restarts?: number; limit?: string; extra?: string[] }
export interface Opts {
  kubectl?: 'old' | 'new'; name?: string; node?: string | null; status?: string; reason?: string; message?: string; owner?: string;
  init?: Ct[]; containers?: Ct[]; events?: string[];
}

function state(label: string, s: St): string[] {
  const out = [`    ${label.padEnd(16)}${s.is}`];
  if (s.reason) out.push(`      Reason:       ${s.reason}`);
  if (s.message) out.push(`      Message:      ${s.message}`);
  if (s.is === 'Terminated') out.push(`      Exit Code:    ${s.code ?? 0}`);
  if (s.is !== 'Waiting') out.push('      Started:      Tue, 08 Dec 2026 10:14:02 +0000');
  if (s.is === 'Terminated') out.push('      Finished:     Tue, 08 Dec 2026 10:14:09 +0000');
  return out;
}

function container(c: Ct): string[] {
  return [
    `  ${c.name ?? 'app'}:`,
    '    Container ID:   containerd://4f1c0e',
    `    Image:          ${c.image ?? 'registry.example.com/shop/api:2.3.1'}`,
    '    Image ID:       ',
    '    Port:           8080/TCP',
    '    Host Port:      0/TCP',
    ...state('State:', c.state ?? { is: 'Running' }),
    ...(c.last ? state('Last State:', c.last) : []),
    `    Ready:          ${c.ready ? 'True' : 'False'}`,
    `    Restart Count:  ${c.restarts ?? 0}`,
    ...(c.limit ? ['    Limits:', `      memory:  ${c.limit}`, '    Requests:', `      memory:     ${c.limit}`] : []),
    ...(c.extra ?? []),
    '    Environment:    <none>',
    '    Mounts:',
    '      /var/run/secrets/kubernetes.io/serviceaccount from kube-api-access-x7k2p (ro)',
  ];
}

export function describePod(o: Opts = {}): string {
  const old = o.kubectl === 'old';
  const node = o.node === null ? '<none>' : `${o.node ?? 'node-a'}/10.0.4.17`;
  return [
    `Name:         ${o.name ?? 'api-6d5f9c7b8-m2xkq'}`,
    'Namespace:    shop',
    'Priority:     0',
    ...(old ? [] : ['Service Account:  default']),
    `Node:         ${node}`,
    'Start Time:   Tue, 08 Dec 2026 10:13:58 +0000',
    'Labels:       app=api',
    '              pod-template-hash=6d5f9c7b8',
    'Annotations:  <none>',
    `Status:       ${o.status ?? 'Running'}`,
    ...(o.reason ? [`Reason:       ${o.reason}`] : []),
    ...(o.message ? [`Message:      ${o.message}`] : []),
    'IP:           10.244.1.23',
    'IPs:',
    '  IP:           10.244.1.23',
    `Controlled By:  ${o.owner ?? 'ReplicaSet/api-6d5f9c7b8'}`,
    ...(o.init ? ['Init Containers:', ...o.init.flatMap(container)] : []),
    'Containers:',
    ...(o.containers ?? [{}]).flatMap(container),
    'Conditions:',
    '  Type              Status',
    '  Initialized       True ',
    '  Ready             False ',
    '  ContainersReady   False ',
    ...(o.node === null ? ['  PodScheduled      False '] : ['  PodScheduled      True ']),
    'Volumes:',
    ...(old ? ['  default-token-9xw2l:', '    Type:        Secret (a volume populated by a Secret)', '    SecretName:  default-token-9xw2l', '    Optional:    false']
      : ['  kube-api-access-x7k2p:', '    Type:                    Projected (a volume that contains injected data from multiple sources)', '    TokenExpirationSeconds:  3607']),
    `QoS Class:       ${old ? 'BestEffort' : 'Burstable'}`,
    `Node-Selectors:  ${old ? '<none>' : '<none>'}`,
    `Tolerations:     node.kubernetes.io/not-ready:NoExecute${old ? '' : ' op=Exists'} for 300s`,
    `                 node.kubernetes.io/unreachable:NoExecute${old ? '' : ' op=Exists'} for 300s`,
    ...(o.events?.length ? ['Events:', '  Type     Reason     Age                From               Message', '  ----     ------     ----               ----               -------', ...o.events] : ['Events:          <none>']),
    '',
  ].join('\n');
}

export const warn = (reason: string, message: string, from = 'kubelet') => `  Warning  ${reason.padEnd(9)}  12s (x3 over 58s)  ${from.padEnd(17)}  ${message}`;
export const normal = (reason: string, message: string, from = 'kubelet') => `  Normal   ${reason.padEnd(9)}  59s                ${from.padEnd(17)}  ${message}`;
export const sched = (message: string) => warn('FailedScheduling', message, 'default-scheduler');

/** A container in a crash loop whose last run ended with this code. */
export const crashed = (code: number, reason = 'Error', more: Ct = {}): Ct =>
  ({ state: { is: 'Waiting', reason: 'CrashLoopBackOff' }, last: { is: 'Terminated', reason, code }, restarts: 5, ...more });
export const waiting = (reason: string, more: Ct = {}): Ct => ({ state: { is: 'Waiting', reason }, ...more });
export const ready: Ct = { state: { is: 'Running' }, ready: true };

/** `kubectl describe job`, `cronjob` and `deployment`. Layout follows kubectl v1.31, and v1.18 for the "old" Job. */
const template = (name: string) => [
  'Pod Template:',
  `  Labels:  app=${name}`,
  '  Containers:',
  `   ${name}:`,
  `    Image:        registry.example.com/shop/${name}:3.1`,
  '    Port:         <none>',
  '    Environment:  <none>',
  '    Mounts:       <none>',
  '  Volumes:        <none>',
];
const eventTable = (events?: string[]) => (events?.length
  ? ['Events:', '  Type     Reason     Age                From               Message', '  ----     ------     ----               ----               -------', ...events]
  : ['Events:  <none>']);

export function describeJob(o: { kubectl?: 'old' | 'new'; name?: string; deadline?: number; failed?: number; suspend?: boolean; events?: string[] } = {}): string {
  const old = o.kubectl === 'old';
  return [
    `Name:             ${o.name ?? 'nightly-report-28391040'}`,
    'Namespace:        shop',
    'Selector:         controller-uid=3f6a1c1e-52d4-4a0b-9d3e-8a1f5b7c2d10',
    'Labels:           app=report',
    'Annotations:      <none>',
    'Controlled By:    CronJob/nightly-report',
    'Parallelism:      1',
    'Completions:      1',
    ...(old ? [] : ['Completion Mode:  NonIndexed', `Suspend:          ${o.suspend ?? false}`, 'Backoff Limit:    6']),
    'Start Time:       Tue, 08 Dec 2026 02:00:00 +0000',
    ...(o.deadline ? [`Active Deadline Seconds:  ${o.deadline}s`] : []),
    `Pods Statuses:    ${old ? `0 Running / 0 Succeeded / ${o.failed ?? 0} Failed` : `0 Active (0 Ready) / 0 Succeeded / ${o.failed ?? 0} Failed`}`,
    ...template('report'),
    ...eventTable(o.events),
    '',
  ].join('\n');
}

export function describeCronJob(o: { suspend?: boolean; policy?: string; schedule?: string; deadline?: number; events?: string[] } = {}): string {
  return [
    'Name:                          nightly-report',
    'Namespace:                     shop',
    'Labels:                        <none>',
    'Annotations:                   <none>',
    `Schedule:                      ${o.schedule ?? '0 2 * * *'}`,
    `Concurrency Policy:            ${o.policy ?? 'Allow'}`,
    `Suspend:                       ${o.suspend ? 'True' : 'False'}`,
    'Successful Job History Limit:  3',
    'Failed Job History Limit:      1',
    `Starting Deadline Seconds:     ${o.deadline ? `${o.deadline}s` : '<unset>'}`,
    'Selector:                      <unset>',
    'Parallelism:                   <unset>',
    'Completions:                   <unset>',
    ...template('report'),
    'Last Schedule Time:  Tue, 08 Dec 2026 02:00:00 +0000',
    'Active Jobs:         <none>',
    ...eventTable(o.events),
    '',
  ].join('\n');
}

export function describeDeployment(o: { available?: boolean; progressing?: 'done' | 'working' | 'timeout'; events?: string[] } = {}): string {
  const stuck = o.progressing === 'timeout';
  const reason = { done: 'NewReplicaSetAvailable', working: 'ReplicaSetUpdated', timeout: 'ProgressDeadlineExceeded' }[o.progressing ?? 'done'];
  return [
    'Name:                   web',
    'Namespace:              shop',
    'CreationTimestamp:      Tue, 08 Dec 2026 09:00:00 +0000',
    'Labels:                 app=web',
    'Annotations:            deployment.kubernetes.io/revision: 5',
    'Selector:               app=web',
    `Replicas:               3 desired | 1 updated | 4 total | ${o.available === false ? 1 : 3} available | ${o.available === false ? 3 : 1} unavailable`,
    'StrategyType:           RollingUpdate',
    'MinReadySeconds:        0',
    'RollingUpdateStrategy:  25% max unavailable, 25% max surge',
    ...template('web'),
    'Conditions:',
    '  Type           Status  Reason',
    '  ----           ------  ------',
    `  Available      ${o.available === false ? 'False   MinimumReplicasUnavailable' : 'True    MinimumReplicasAvailable'}`,
    `  Progressing    ${stuck ? 'False' : 'True '}   ${reason}`,
    'OldReplicaSets:  web-7c9d8b6f5 (3/3 replicas created)',
    'NewReplicaSet:   web-5d4f6c7b8 (1/1 replicas created)',
    ...eventTable(o.events ?? [normal('ScalingReplicaSet', 'Scaled up replica set web-5d4f6c7b8 to 1', 'deployment-controller')]),
    '',
  ].join('\n');
}
