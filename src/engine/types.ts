/** One line of the pasted text, with where it came from. */
export interface Line { source: string; n: number; text: string }

/** First and last index into the list of lines, both included. */
export type Span = [number, number];

/** A value read from the text, with the lines it was read from. */
export interface Fact<T = string> { value: T; span: Span }

export interface StateInfo {
  kind: 'running' | 'waiting' | 'terminated';
  span: Span;
  reason?: Fact;
  message?: Fact;
  exitCode?: Fact<number>;
}

export interface Container {
  name: string;
  init: boolean;
  span?: Span;
  image?: Fact;
  state?: StateInfo;
  lastState?: StateInfo;
  ready?: Fact<boolean>;
  restarts?: Fact<number>;
  memoryLimit?: Fact;
  probes: { liveness?: Fact; readiness?: Fact; startup?: Fact };
}

export interface PodEvent {
  type?: string;
  reason: string;
  message: string;
  span: Span;
  /** For example `pod/web-1`. Only known from an events table or YAML. */
  object?: string;
  /** Namespace of that object, when the text gives it. */
  namespace?: string;
  container?: string;
  /** A message pasted on its own, without the event row around it. */
  loose?: boolean;
  /** Not an event but a status line or setting of `object`, such as "Backoff Limit: 6". */
  setting?: boolean;
}

export interface LogChunk { span: Span; container?: string }

/** A pod. With `object` set it stands for something else that has events, such as a Job or a ReplicaSet. */
export interface Pod {
  name?: string;
  /** For example `job/nightly`. Objects other than pods have no name, containers or logs here. */
  object?: string;
  /** Status lines and settings of `object`. */
  settings?: Fact[];
  namespace?: string;
  node?: Fact;
  phase?: Fact;
  reason?: Fact;
  message?: Fact;
  restartPolicy?: Fact;
  owner?: Fact;
  /** From the metadata, for example `{ app: 'web' }`. */
  labels?: Record<string, string>;
  /** The STATUS column of `kubectl get pods`. */
  tableStatus?: Fact;
  /** The READY column of `kubectl get pods`, for example `0/1`. */
  tableReady?: Fact;
  conditions: { type: string; status: string; reason?: string; message?: Fact; span: Span }[];
  containers: Container[];
  events: PodEvent[];
  logs: LogChunk[];
}

export type InputKind = 'describe' | 'yaml' | 'json' | 'events' | 'pod table' | 'object table' | 'logs';

export interface Detected { kind: InputKind; source: string; from: number; to: number; note?: string }

export interface Parsed { lines: Line[]; detected: Detected[]; pods: Pod[] }

export type Level = 'high' | 'medium' | 'low';

/** cause: a likely reason. clue: narrows it down but does not explain it alone. */
export type Role = 'cause' | 'clue';

export interface Command { run: string; why: string; changesCluster: boolean }

export interface Fix { kind: 'yaml' | 'command'; body: string; why: string; changesCluster: boolean }

export interface Evidence { source: string; line: number; text: string }

export interface DocLink { label: string; url: string }

export interface Finding {
  rule: string;
  title: string;
  role: Role;
  pod?: string;
  namespace?: string;
  container?: string;
  /** Set when the finding is about something other than a pod, for example `job/nightly` or `replicaset/web-5d4f6c7b8`. */
  object?: string;
  explanation: string;
  confidence: { level: Level; reason: string };
  evidence: Evidence[];
  next: Command[];
  fixes: Fix[];
  docs: DocLink[];
  /** Other findings in the same report that most likely explain this one. */
  explainedBy?: Related[];
}

/** Points to another finding of the report. */
export interface Related { rule: string; title: string; pod?: string; object?: string; namespace?: string }

/** One named pod, with how many findings it has and the title of the first one. */
export interface ReportPod { name?: string; namespace?: string; status?: string; healthyNow: boolean; findings: number; top?: string }

export interface Report {
  tool: string;
  version: string;
  detected: Detected[];
  pods: ReportPod[];
  findings: Finding[];
  /** What else to paste, when the text so far is not enough. */
  askFor: Command[];
  notes: string[];
}

export interface Input { name: string; text: string }
