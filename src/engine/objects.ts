// What is read from objects other than pods. Each kind says how its describe output is recognised,
// which lines and YAML fields the rules use, and which conditions report a problem.

type Key = [where: 'spec' | 'status', key: string, label: string];
export interface ObjectKind {
  /** As people write it, for example "StatefulSet". */
  label: string;
  /** Lines that only this kind has in its describe output. All of them must be there. */
  is: RegExp[];
  /** Lines of the describe output to keep. */
  lines: RegExp;
  /** Fields of the YAML to keep, under the name they have in the describe output where there is one. */
  keys: Key[];
  bad(type: string, status: string): boolean;
}

const failing = (type: string, status: string) =>
  (/^(Progressing|Available)$/.test(type) && status === 'False') || (/^(Failed|FailureTarget|ReplicaFailure)$/.test(type) && status === 'True');

/** By the name used in event tables. The order matters: the first kind that fits is taken. */
export const OBJECTS: Record<string, ObjectKind> = {
  deployment: {
    label: 'Deployment', is: [/^StrategyType:\s/], lines: /^(Replicas|NewReplicaSet):\s+\S/, bad: failing,
    keys: [['spec', 'replicas', 'Replicas'], ['status', 'unavailableReplicas', 'Unavailable Replicas']],
  },
  cronjob: {
    label: 'CronJob', is: [/^Schedule:\s/, /^Concurrency Policy:\s/], lines: /^(Schedule|Time Zone|Concurrency Policy|Suspend|Starting Deadline Seconds|Last Schedule Time):\s+\S/, bad: failing,
    keys: [['spec', 'schedule', 'Schedule'], ['spec', 'timeZone', 'Time Zone'], ['spec', 'concurrencyPolicy', 'Concurrency Policy'], ['spec', 'suspend', 'Suspend'], ['spec', 'startingDeadlineSeconds', 'Starting Deadline Seconds']],
  },
  job: {
    label: 'Job', is: [/^Pods Statuses:\s/], lines: /^(Backoff Limit|Active Deadline Seconds|Pods Statuses|Suspend):\s+\S/, bad: failing,
    keys: [['spec', 'backoffLimit', 'Backoff Limit'], ['spec', 'activeDeadlineSeconds', 'Active Deadline Seconds'], ['spec', 'suspend', 'Suspend'], ['status', 'failed', 'Failed Pods']],
  },
  daemonset: {
    label: 'DaemonSet', is: [/^Desired Number of Nodes Scheduled:/], lines: /^(Desired Number of Nodes Scheduled|Number of Nodes Scheduled with Available Pods|Pods Status):\s+\S/, bad: failing,
    keys: [['status', 'desiredNumberScheduled', 'Desired'], ['status', 'numberReady', 'Ready']],
  },
  statefulset: {
    label: 'StatefulSet', is: [/^Update Strategy:\s/, /^Pods Status:\s/], lines: /^(Replicas|Pods Status):\s+\S/, bad: failing,
    keys: [['spec', 'replicas', 'Desired'], ['status', 'replicas', 'Total'], ['status', 'readyReplicas', 'Ready']],
  },
  replicaset: {
    label: 'ReplicaSet', is: [/^Replicas:\s+\d+ current \/ \d+ desired/], lines: /^(Replicas|Pods Status):\s+\S/, bad: failing,
    keys: [['spec', 'replicas', 'Desired'], ['status', 'replicas', 'Total'], ['status', 'readyReplicas', 'Ready']],
  },
  persistentvolumeclaim: {
    label: 'PersistentVolumeClaim', is: [/^StorageClass:/, /^Access Modes:/, /^Status:/], lines: /^(StorageClass|Status|Used By):/, bad: () => false,
    keys: [['spec', 'storageClassName', 'StorageClass'], ['status', 'phase', 'Status']],
  },
  horizontalpodautoscaler: {
    label: 'HorizontalPodAutoscaler', is: [/^Reference:\s/, /^Min replicas:\s/], lines: /^(Reference|Min replicas|Max replicas|\w+ pods):\s+\S|^\s+resource .*<unknown>/,
    bad: (type, status) => (/^(AbleToScale|ScalingActive)$/.test(type) && status === 'False') || (type === 'ScalingLimited' && status === 'True'),
    keys: [['spec', 'minReplicas', 'Min replicas'], ['spec', 'maxReplicas', 'Max replicas']],
  },
  ingress: { label: 'Ingress', is: [/^Rules:\s*$/, /^Default backend:/i], lines: /^(Ingress Class|Address):|<error: |\s\S+:\S+ \((?:<none>)?\)\s*$/, bad: () => false, keys: [['spec', 'ingressClassName', 'Ingress Class']] },
  node: {
    label: 'Node', is: [/^Roles:/], lines: /^(Unschedulable|Taints):/,
    bad: (type, status) => (type === 'Ready' ? status !== 'True' : /^(MemoryPressure|DiskPressure|PIDPressure|NetworkUnavailable)$/.test(type) && status === 'True'),
    keys: [['spec', 'unschedulable', 'Unschedulable']],
  },
  service: { label: 'Service', is: [/^Selector:/, /^Type:\s/, /^Session Affinity:/], lines: /^(Selector|Type|Endpoints|LoadBalancer Ingress):/, bad: () => false, keys: [['spec', 'type', 'Type']] },
};

/** `kubectl get` tables of other objects: the columns that only this kind has, and the cells the rules use. */
export const TABLES: { kind: string; label: string; header: RegExp; cells(row: string[], text: string): string[] }[] = [
  { kind: 'service', label: 'Services', header: /^\s*(NAMESPACE\s+)?NAME\s+TYPE\s+CLUSTER-IP\s+EXTERNAL-IP\s+PORT\(S\)/, cells: (r) => [`Type: ${r[1]}`, `External IP: ${r[3]}`] },
  { kind: 'persistentvolumeclaim', label: 'PersistentVolumeClaims', header: /^\s*(NAMESPACE\s+)?NAME\s+STATUS\s+VOLUME\s+CAPACITY/, cells: (r) => [`Status: ${r[1]}`] },
  { kind: 'node', label: 'Nodes', header: /^\s*NAME\s+STATUS\s+ROLES\s+AGE\s+VERSION/, cells: (r) => [`Status: ${r[1]}`] },
  { kind: 'horizontalpodautoscaler', label: 'HorizontalPodAutoscalers', header: /^\s*(NAMESPACE\s+)?NAME\s+REFERENCE\s+TARGETS\s+MINPODS\s+MAXPODS\s+REPLICAS/, cells: (r, text) => [`Reference: ${r[1]}`, ...(text.includes('<unknown>') ? ['Targets: <unknown>'] : [])] },
];
