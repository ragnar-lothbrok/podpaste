import type { Command, Container, DocLink, Fact, Fix, Level, Line, Pod, PodEvent, Role, Span, StateInfo } from './types.ts';
import { podIsHealthy } from './parse.ts';

/** Any status or event message, whichever part of the input it came from. */
export interface Message { text: string; span: Span; reason: string; container?: string; loose?: boolean; event?: PodEvent }

export interface Match {
  container?: string;
  /** Set by rules about a Job, CronJob or Deployment, so that a message pasted on its own is not blamed on a pod. */
  workload?: { object?: string; namespace?: string };
  role?: Role;
  title?: string;
  explanation: string;
  confidence: [Level, string];
  evidence: (Span | undefined)[];
  next?: Command[];
  fixes?: Fix[];
}

export interface Rule {
  id: string;
  title: string;
  /** Shown in the rule list. */
  about: string;
  docs: DocLink[];
  check(ctx: Context): Match[];
}

const SAFE_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

/** Pasted text ends up in commands people copy, so only plain names are allowed through. */
export const safe = (value: string | undefined, placeholder: string) =>
  value && value.length <= 253 && SAFE_NAME.test(value) ? value : placeholder;

export const safeImage = (value: string | undefined) =>
  value && /^[\w][\w./:@-]*$/.test(value) ? value : '<image>';

export const look = (run: string, why: string): Command => ({ run, why, changesCluster: false });
export const yaml = (body: string, why: string): Fix => ({ kind: 'yaml', body, why, changesCluster: true });
export const change = (body: string, why: string): Fix => ({ kind: 'command', body, why, changesCluster: true });
export const local = (body: string, why: string): Fix => ({ kind: 'command', body, why, changesCluster: false });

export class Context {
  readonly messages: Message[] = [];
  readonly healthy: boolean;
  readonly pod: Pod;
  readonly lines: Line[];

  constructor(pod: Pod, lines: Line[]) {
    this.pod = pod;
    this.lines = lines;
    this.healthy = podIsHealthy(pod);
    const add = (f: Fact | undefined, reason: string, container?: string) => {
      if (f) this.messages.push({ text: f.value, span: f.span, reason, container });
    };
    for (const e of pod.events) {
      const container = e.container ?? this.containerIn(e.message);
      this.messages.push({ text: e.message, span: e.span, reason: e.reason, container, loose: e.loose, event: e });
    }
    for (const c of pod.containers) for (const s of [c.state, c.lastState]) add(s?.message, s?.reason?.value ?? '', c.name);
    for (const c of pod.conditions) if (c.status !== 'True') add(c.message, c.reason ?? '');
    add(pod.message, pod.reason?.value ?? '');
  }

  /** Works out which container an event is about, when the text allows it. */
  private containerIn(message: string): string | undefined {
    const list = this.pod.containers;
    const image = /image "([^"]+)"/.exec(message)?.[1];
    if (image) {
      const hits = list.filter((c) => c.image?.value === image);
      return hits.length === 1 ? hits[0].name : undefined;
    }
    const named = /[Cc]ontainer[ :=]+"?([a-z0-9][a-z0-9-]*)"?/.exec(message)?.[1];
    if (named && list.some((c) => c.name === named)) return named;
    return list.length === 1 ? list[0].name : undefined;
  }

  container(name?: string): Container | undefined { return this.pod.containers.find((c) => c.name === name); }

  /** True once a container has run, so an earlier pull, config or mount error is over. */
  hasStarted(name?: string): boolean {
    const ran = (c: Container) => !cannotStart(c) && (c.state?.kind === 'running' || (c.state?.exitCode !== undefined && !startFailed(c.state))
      || (c.lastState?.exitCode !== undefined && !startFailed(c.lastState)) || c.ready?.value === true);
    const c = this.container(name);
    return c ? ran(c) : this.pod.containers.length > 0 && this.pod.containers.every(ran);
  }

  /** True once any container got past the volume and network steps, which come before the image pull. */
  anyStarted(): boolean { return this.pod.containers.some((c) => cannotStart(c) || this.hasStarted(c.name)); }

  isScheduled(): boolean {
    return !!this.pod.node || this.pod.events.some((e) => e.reason === 'Scheduled')
      || this.pod.conditions.some((c) => c.type === 'PodScheduled' && c.status === 'True');
  }

  /** The most recent message that matches, since kubectl lists events oldest first. */
  last(test: (m: Message) => boolean): Message | undefined { return this.messages.filter(test).at(-1); }

  /** Exits of every container, last run first when the container has already restarted. */
  exits(): { c: Container; s: StateInfo; code: number; reason: string }[] {
    const out = [];
    for (const c of this.pod.containers) {
      const s = [c.state, c.lastState].find((x) => x?.kind === 'terminated' && x.exitCode);
      if (s?.exitCode) out.push({ c, s, code: s.exitCode.value, reason: s.reason?.value ?? '' });
    }
    return out;
  }

  /** Searches container logs. Returns the last few hits, which are nearest to the failure. */
  logHits(re: RegExp, container?: string, max = 3): Span[] {
    const hits: Span[] = [];
    for (const chunk of this.pod.logs) {
      // `kubectl logs ... -c name` in the paste says whose log it is.
      if (container && chunk.container && chunk.container !== container) continue;
      for (let i = chunk.span[0]; i <= chunk.span[1]; i++) if (re.test(this.lines[i].text)) hits.push([i, i]);
    }
    return hits.slice(-max);
  }

  get ref(): string { return `${safe(this.pod.name, '<pod>')} -n ${safe(this.pod.namespace, '<namespace>')}`; }
  get ns(): string { return safe(this.pod.namespace, '<namespace>'); }
  /** The object to edit. Pods made by a controller cannot be fixed by editing the pod. */
  get workload(): string {
    const [kind, name] = (this.pod.owner?.value ?? '').split('/');
    if (kind === 'ReplicaSet') return `deployment/${safe(name?.replace(/-[a-z0-9]+$/, ''), '<name>')}`;
    if (/^(StatefulSet|DaemonSet)$/.test(kind)) return `${kind.toLowerCase()}/${safe(name, '<name>')}`;
    return '<deployment/name>';
  }

  describe(why: string): Command { return look(`kubectl describe pod ${this.ref}`, why); }
  logs(container: string | undefined, previous: boolean, why: string): Command {
    return look(`kubectl logs ${this.ref}${container ? ` -c ${safe(container, '<container>')}` : ''}${previous ? ' --previous' : ''}`, why);
  }
  events(why: string): Command {
    return look(`kubectl get events -n ${this.ns} --field-selector involvedObject.name=${safe(this.pod.name, '<pod>')}`, why);
  }
}

/** Stuck before start right now, even if an earlier run worked. A pull can fail on a restart, for example. */
const cannotStart = (c: Container) => c.state?.kind === 'waiting'
  && /^(ErrImagePull|ImagePullBackOff|InvalidImageName|ErrImageNeverPull|CreateContainerConfigError|CreateContainerError|RunContainerError)$/.test(c.state.reason?.value ?? '');

/** The runtime could not start the process, so any exit code is the runtime's and not the app's. */
export const startFailed = (s: StateInfo) => /^(StartError|ContainerCannotRun|RunContainerError|CreateContainerError)$/.test(s.reason?.value ?? '');

export const exitEvidence = (s: StateInfo): (Span | undefined)[] => [s.span, s.reason?.span, s.exitCode?.span];

/** A message pasted without its event row carries less context, so confidence drops one step. */
export function confident(m: Message, reason: string): [Level, string] {
  return m.loose ? ['medium', `${reason} The message was pasted without its event row, so it may be out of date.`] : ['high', reason];
}
