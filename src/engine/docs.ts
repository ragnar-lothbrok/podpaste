import type { DocLink } from './types.ts';

const k = (label: string, path: string): DocLink => ({ label, url: `https://kubernetes.io/docs/${path}` });

export const docs = {
  lifecycle: k('Pod lifecycle', 'concepts/workloads/pods/pod-lifecycle/'),
  debugPods: k('Debug pods', 'tasks/debug/debug-application/debug-pods/'),
  failureReason: k('Determine the reason for pod failure', 'tasks/debug/debug-application/determine-reason-pod-failure/'),
  debugRunning: k('Debug running pods', 'tasks/debug/debug-application/debug-running-pod/'),
  memory: k('Assign memory resources to containers and pods', 'tasks/configure-pod-container/assign-memory-resource/'),
  resources: k('Resource management for pods and containers', 'concepts/configuration/manage-resources-containers/'),
  command: k('Define a command and arguments for a container', 'tasks/inject-data-application/define-command-argument-container/'),
  images: k('Images', 'concepts/containers/images/'),
  privateRegistry: k('Pull an image from a private registry', 'tasks/configure-pod-container/pull-image-private-registry/'),
  configMap: k('ConfigMaps', 'concepts/configuration/configmap/'),
  usingConfigMap: k('Configure a pod to use a ConfigMap', 'tasks/configure-pod-container/configure-pod-configmap/'),
  secret: k('Secrets', 'concepts/configuration/secret/'),
  probes: k('Configure liveness, readiness and startup probes', 'tasks/configure-pod-container/configure-liveness-readiness-startup-probes/'),
  init: k('Debug init containers', 'tasks/debug/debug-application/debug-init-containers/'),
  taints: k('Taints and tolerations', 'concepts/scheduling-eviction/taint-and-toleration/'),
  assign: k('Assigning pods to nodes', 'concepts/scheduling-eviction/assign-pod-node/'),
  spread: k('Pod topology spread constraints', 'concepts/scheduling-eviction/topology-spread-constraints/'),
  pv: k('Persistent volumes', 'concepts/storage/persistent-volumes/'),
  volumes: k('Volumes', 'concepts/storage/volumes/'),
  eviction: k('Node-pressure eviction', 'concepts/scheduling-eviction/node-pressure-eviction/'),
  security: k('Configure a security context', 'tasks/configure-pod-container/security-context/'),
  podSecurity: k('Pod security standards', 'concepts/security/pod-security-standards/'),
  quota: k('Resource quotas', 'concepts/policy/resource-quotas/'),
  network: k('Network plugins', 'concepts/extend-kubernetes/compute-storage-net/network-plugins/'),
  job: k('Jobs', 'concepts/workloads/controllers/job/'),
  cronJob: k('CronJob', 'concepts/workloads/controllers/cron-jobs/'),
  deployment: k('Deployments', 'concepts/workloads/controllers/deployment/'),
  hubLimits: { label: 'Docker Hub usage and limits', url: 'https://docs.docker.com/docker-hub/usage/' } as DocLink,
};
