import { change, confident, look, safe, yaml, type Context, type Message, type Rule } from '../context.ts';
import { docs } from '../docs.ts';

const notOver = (ctx: Context, m: Message) => !ctx.hasStarted(m.container) && !(/MountVolume/.test(m.text) && ctx.anyStarted());

/** Kubernetes writes `configmap "app" not found`, and older kubelets quote it as `configmaps "app" not found`. */
function missing(ctx: Context, kind: 'configmap' | 'secret') {
  const re = new RegExp(`\\b${kind}s? "([^"]+)" not found`, 'i');
  const byName = new Map<string, Message>();
  for (const m of ctx.messages) {
    const name = re.exec(m.text)?.[1];
    if (name && notOver(ctx, m)) byName.set(name, m);
  }
  return [...byName].map(([name, m]) => ({ name, m }));
}

const KEY = /couldn't find key (\S+) in (ConfigMap|Secret) (?:[^/\s]+\/)?(\S+)|references non-existent (config|secret) key: (\S+)/;

export const configRules: Rule[] = [
  {
    id: 'configmap-missing', title: 'A ConfigMap the pod needs does not exist',
    about: 'A ConfigMap used by an environment variable or volume was not found.', docs: [docs.configMap, docs.usingConfigMap],
    check: (ctx) => missing(ctx, 'configmap').map(({ name, m }) => ({
      container: m.container,
      explanation: `The pod uses a ConfigMap called "${name}" and Kubernetes cannot find it in the pod's namespace. The container will not start until it exists. Check the spelling, and that it was created in this namespace.`,
      confidence: confident(m, 'Kubernetes names the ConfigMap that is missing.'),
      evidence: [m.span],
      next: [look(`kubectl get configmaps -n ${ctx.ns}`, 'Lists the ones that do exist.')],
      fixes: [change(`kubectl create configmap ${safe(name, '<name>')} -n ${ctx.ns} --from-file=<path>`, 'Creates it from a file. If your ConfigMaps come from Helm or GitOps, fix it there instead.'),
        yaml(`configMapRef:\n  name: ${safe(name, '<name>')}\n  optional: true`, 'Only if the application can run without it.')],
    })),
  },
  {
    id: 'secret-missing', title: 'A Secret the pod needs does not exist',
    about: 'A Secret used by an environment variable or volume was not found.', docs: [docs.secret],
    check: (ctx) => missing(ctx, 'secret').map(({ name, m }) => ({
      container: m.container,
      explanation: `The pod uses a Secret called "${name}" and Kubernetes cannot find it in the pod's namespace. The container will not start until it exists. If an operator creates your Secrets, check whether it failed.`,
      confidence: confident(m, 'Kubernetes names the Secret that is missing.'),
      evidence: [m.span],
      next: [look(`kubectl get secrets -n ${ctx.ns}`, 'Lists names only, not values.')],
      fixes: [change(`kubectl create secret generic ${safe(name, '<name>')} -n ${ctx.ns} --from-literal=<key>=<value>`, 'Creates it by hand. Values typed this way can stay in your shell history, so prefer --from-file or your usual secret tool.')],
    })),
  },
  {
    id: 'config-key-missing', title: 'The ConfigMap or Secret exists, but a key is missing',
    about: 'A named key was not found in an existing ConfigMap or Secret.', docs: [docs.usingConfigMap, docs.secret],
    check: (ctx) => {
      const m = ctx.last((x) => KEY.test(x.text) && notOver(ctx, x));
      if (!m) return [];
      const g = KEY.exec(m.text)!;
      const key = g[1] ?? g[5];
      const kind = g[2] ?? (g[4] === 'config' ? 'ConfigMap' : 'Secret');
      const object = g[3];
      return [{
        container: m.container,
        explanation: `Kubernetes found the ${kind}${object ? ` "${object}"` : ''}, but it has no key called "${key}". Key names are case sensitive, so check for a different spelling or a key that was renamed.`,
        confidence: confident(m, 'Kubernetes names the key that is missing.'),
        evidence: [m.span],
        next: [look(`kubectl describe ${kind.toLowerCase()} ${safe(object, '<name>')} -n ${ctx.ns}`, kind === 'Secret' ? 'Lists the keys and their sizes, not the values.' : 'Lists the keys. It also prints the values.')],
        fixes: [yaml(`env:\n  - name: <VARIABLE>\n    valueFrom:\n      ${kind === 'Secret' ? 'secretKeyRef' : 'configMapKeyRef'}:\n        name: ${safe(object, '<name>')}\n        key: <a key that exists>`, 'Use the key as it is spelled in the object, or add the missing key to the object.')],
      }];
    },
  },
];
