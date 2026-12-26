import { exitEvidence, look, yaml, type Context, type Rule } from '../context.ts';
import { docs } from '../docs.ts';
import type { Container } from '../types.ts';

function hint(text: string): string {
  const code = /statuscode: (\d+)/.exec(text)?.[1];
  if (code === '404') return ' The answer was HTTP 404, so the server is up but the probe path is wrong.';
  if (code === '401' || code === '403') return ` The answer was HTTP ${code}, so the probe path asks for a login. Probes should use a path without one.`;
  if (code?.startsWith('5')) return ` The answer was HTTP ${code}, so the server is up but reports a fault of its own.`;
  if (/connection refused/.test(text)) return ' The connection was refused: nothing was listening on that port. The port may be wrong, the server may still be starting, or it may listen only on 127.0.0.1.';
  if (/deadline exceeded|Client\.Timeout|i\/o timeout|timed out/.test(text)) return ' The check ran out of time. The application may be slow or overloaded, or timeoutSeconds is too short (the default is 1 second).';
  return '';
}

const failures = (ctx: Context, kind: string) => ctx.last((m) => new RegExp(`^${kind} probe (failed|errored)`, 'i').test(m.text));
const probeSpan = (ctx: Context, name: string | undefined, kind: keyof Container['probes']) => ctx.container(name)?.probes[kind]?.span;
const checks = (ctx: Context, name?: string) => [
  ctx.logs(name, false, 'Shows whether the server started and on which port.'),
  look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.containers[*].ports}'`, 'Compare with the port the probe uses.'),
];

export const probeRules: Rule[] = [
  {
    id: 'liveness-failed', title: 'The liveness probe is failing, so Kubernetes restarts the container',
    about: 'Failed liveness checks, with or without a restart.', docs: [docs.probes],
    check: (ctx) => {
      const fail = failures(ctx, 'Liveness');
      const kill = ctx.last((m) => /failed liveness probe/.test(m.text));
      if (!fail && !kill) return [];
      const name = kill?.container ?? fail?.container;
      const c = ctx.container(name);
      const calm = ctx.healthy && !kill;
      const last = [c?.state, c?.lastState].find((s) => s?.kind === 'terminated');
      return [{
        container: name, role: calm ? 'clue' : 'cause',
        title: kill ? undefined : 'The liveness probe has failed at least once',
        explanation: `${kill ? 'Kubernetes stopped the container because its liveness probe failed too many times in a row.' : 'A liveness check failed. Kubernetes restarts the container only after failureThreshold failures in a row, and the text shows no restart from it.'}${hint(fail?.text ?? '')}`,
        confidence: kill ? ['high', 'An event says the container was stopped for a failed liveness probe.'] : ['medium', 'The failed check is certain. No event shows that it caused a restart.'],
        evidence: [fail?.span, kill?.span, probeSpan(ctx, name, 'liveness'), ...(kill && last ? exitEvidence(last) : [])],
        next: [...checks(ctx, name), ctx.logs(name, true, 'Shows what the container was doing before it was stopped.')],
        fixes: [yaml('startupProbe:\n  httpGet:\n    path: <same path as the liveness probe>\n    port: <same port>\n  periodSeconds: 5\n  failureThreshold: 30', 'If the application is only slow to start, this gives it up to 150 seconds before the liveness probe begins.'),
          yaml('livenessProbe:\n  timeoutSeconds: 5\n  failureThreshold: 3', 'If checks time out under load. A liveness probe should not test a database or other service, since a restart will not repair that.')],
      }];
    },
  },
  {
    id: 'readiness-failed', title: 'The readiness probe is failing, so the pod gets no traffic',
    about: 'Failed readiness checks on a container that is not ready.', docs: [docs.probes],
    check: (ctx) => {
      const m = failures(ctx, 'Readiness');
      if (!m || ctx.healthy || ctx.container(m.container)?.ready?.value) return [];
      const c = ctx.container(m.container);
      const crashing = c?.state?.kind === 'waiting' || c?.state?.kind === 'terminated';
      return [{
        container: m.container, role: crashing ? 'clue' : 'cause',
        explanation: `The container runs but its readiness check fails, so Services do not send traffic to this pod. A readiness probe never restarts a container.${hint(m.text)}${crashing ? ' This container is also stopping, so fix that first.' : ''}`,
        confidence: m.loose || !c ? ['medium', 'The failed check is certain, but the text does not show whether the pod became ready later.'] : ['high', 'The check failed and the container is still not ready.'],
        evidence: [m.span, c?.ready?.span, probeSpan(ctx, m.container, 'readiness')],
        next: [...checks(ctx, m.container), look(`kubectl get endpointslices -n ${ctx.ns}`, 'Shows whether the pod is listed as ready behind its Service.')],
        fixes: [yaml('readinessProbe:\n  httpGet:\n    path: /<path that answers 200>\n    port: <port the server listens on>\n  timeoutSeconds: 3', 'Match the path and port to what the application really serves.')],
      }];
    },
  },
  {
    id: 'startup-failed', title: 'The startup probe is failing, so the container never gets going',
    about: 'Failed startup checks on a container that has not started.', docs: [docs.probes],
    check: (ctx) => {
      const m = failures(ctx, 'Startup');
      const kill = ctx.last((x) => /failed startup probe/.test(x.text));
      const name = kill?.container ?? m?.container;
      if ((!m && !kill) || ctx.healthy || ctx.container(name)?.ready?.value) return [];
      return [{
        container: name,
        explanation: `The startup check has not passed. Until it does, the other probes wait, and once the allowed failures are used up Kubernetes restarts the container.${hint(m?.text ?? '')}`,
        confidence: kill ? ['high', 'An event says the container was stopped for a failed startup probe.'] : ['medium', 'The failed check is certain, but a few failures while starting are normal.'],
        evidence: [m?.span, kill?.span, probeSpan(ctx, name, 'startup')],
        next: checks(ctx, name),
        fixes: [yaml('startupProbe:\n  periodSeconds: 10\n  failureThreshold: 30', 'Allows up to 300 seconds. The time allowed is periodSeconds multiplied by failureThreshold.')],
      }];
    },
  },
];
