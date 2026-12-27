import { change, confident, look, safe, yaml, type Context, type Match, type Message, type Rule } from '../context.ts';
import { docs } from '../docs.ts';

type Kind = 'job' | 'cronjob' | 'deployment';

/** One Job, CronJob or Deployment named in the text, with the message a rule matched on. */
interface Found { hit: Message; name: string; ns: string; fact(re: RegExp): Message | undefined; where: Match['workload'] }

/**
 * Events and status lines of objects other than pods, grouped by object.
 * A message pasted on its own names no object, so it forms a group of its own.
 */
function find(ctx: Context, kind: Kind, test: (m: Message) => boolean): Found[] {
  const groups = new Map<string, Message[]>();
  for (const m of ctx.messages) {
    const object = m.event?.object?.toLowerCase();
    if (object ? !object.startsWith(`${kind}/`) : !m.event) continue;
    const key = object ?? '';
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const out: Found[] = [];
  for (const [key, all] of groups) {
    const hit = all.filter((m) => m.reason !== 'Describe' && test(m)).at(-1);
    if (!hit) continue;
    const namespace = all.find((m) => m.event?.namespace)?.event?.namespace ?? (key ? undefined : ctx.pod.namespace);
    out.push({
      hit, name: safe(key.split('/')[1], `<${kind}>`), ns: safe(namespace, '<namespace>'),
      fact: (re) => all.find((m) => m.reason === 'Describe' && re.test(m.text)),
      where: { object: key || undefined, namespace },
    });
  }
  return out;
}

/** The value of a status line such as "Backoff Limit: 6". */
const value = (m: Message | undefined) => m?.text.replace(/^[^:]+:\s*/, '').replace(/s$/, '');

const jobPods = (f: Found) => [
  look(`kubectl get pods -n ${f.ns} -l job-name=${f.name}`, 'Lists the pods this Job made. Failed pods stay until the Job is removed.'),
  look(`kubectl describe pod <pod> -n ${f.ns}`, 'Paste this for one of the failed pods. It holds the exit code and the events.'),
  look(`kubectl logs <pod> -n ${f.ns}`, 'Shows what the failed run printed.'),
];

export const workloadRules: Rule[] = [
  {
    id: 'job-backoff-limit',
    title: 'The Job gave up after its pods kept failing',
    about: 'A Job that reached its backoff limit (BackoffLimitExceeded).',
    docs: [docs.job, docs.debugPods],
    check: (ctx) => find(ctx, 'job', (m) => m.reason === 'BackoffLimitExceeded' || /Job has reached the specified backoff limit/.test(m.text)).map((f) => {
      const limit = f.fact(/^Backoff Limit:/);
      const counts = f.fact(/^(Pods Statuses|Failed Pods):/);
      return {
        workload: f.where, role: 'clue',
        explanation: `Each time a pod of this Job failed, the Job tried again, and it has now used up its retries${limit ? ` (backoff limit ${value(limit)})` : ''}. This says that the pods failed, not why. The reason is in one of the failed pods: its exit code, its events or its log.`,
        confidence: confident(f.hit, 'The Job controller reports that it stopped retrying. Why the pods failed is not part of that message.'),
        evidence: [f.hit.span, limit?.span, counts?.span],
        next: jobPods(f),
      };
    }),
  },
  {
    id: 'job-deadline-exceeded',
    title: 'The Job ran past its deadline and was stopped',
    about: 'DeadlineExceeded on a Job, or on a pod with activeDeadlineSeconds.',
    docs: [docs.job, docs.lifecycle],
    check: (ctx) => {
      const out: Match[] = find(ctx, 'job', (m) => /Job was active longer than specified deadline/.test(m.text)).map((f) => {
        const limit = f.fact(/^Active Deadline Seconds:/);
        return {
          workload: f.where,
          explanation: `The Job was still running when its activeDeadlineSeconds${limit ? ` (${value(limit)} seconds)` : ''} ran out, so Kubernetes stopped its pods and marked it failed. Either the limit is too short for the work, or this run was slow or stuck.`,
          confidence: confident(f.hit, 'The Job controller names the deadline as the reason.'),
          evidence: [f.hit.span, limit?.span],
          next: jobPods(f),
          fixes: [yaml('spec:\n  activeDeadlineSeconds: <seconds the work needs, with some room>', 'Set this in the manifest the Job is created from. For a CronJob it goes under jobTemplate.spec. If earlier runs finished well inside the limit, find out why this one was slow first.')],
        };
      });
      const reason = ctx.pod.reason?.value === 'DeadlineExceeded' ? ctx.pod.reason : undefined;
      if (reason) {
        out.push({
          title: 'The pod ran past its deadline and was stopped',
          explanation: 'The pod was still running when its activeDeadlineSeconds ran out, so the node stopped it. Pods get this setting from a Job, or from their own spec.',
          confidence: ['high', 'Kubernetes gives DeadlineExceeded as the reason for the pod status.'],
          evidence: [reason.span, ctx.pod.message?.span],
          next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.activeDeadlineSeconds}'`, 'Shows the deadline in seconds.'), ctx.logs(undefined, false, 'Shows how far the work got.')],
        });
      }
      return out;
    },
  },
  {
    id: 'cronjob-missed-runs',
    title: 'The CronJob missed scheduled runs',
    about: 'Events that say a CronJob missed its start times or its starting deadline.',
    docs: [docs.cronJob],
    check: (ctx) => find(ctx, 'cronjob', (m) => /Cannot determine if job needs to be started|[Tt]oo many missed start times?|Missed scheduled time to start a job/.test(m.text)).map((f) => {
      const blocked = /Cannot determine if job needs to be started/.test(f.hit.text);
      const late = /Missed scheduled time to start a job/.test(f.hit.text);
      const deadline = f.fact(/^Starting Deadline Seconds:\s*\d/);
      return {
        workload: f.where, role: blocked || late ? 'cause' : 'clue',
        explanation: blocked
          ? 'The CronJob controller counted more than 100 missed start times and has stopped starting jobs for this CronJob. This happens after the CronJob was suspended or the controller was down for a long time, and no starting deadline limits how far back it counts.'
          : late ? `A run could not start within the starting deadline${deadline ? ` (${value(deadline)} seconds)` : ''}, so it was skipped. The controller was busy or down at that time, or the deadline is very short.`
            : 'The controller found many start times in the past with no job. Newer versions of Kubernetes still start the next run and only warn. Older ones stop starting jobs once the count passes 100.',
        confidence: blocked ? confident(f.hit, 'The controller says it cannot decide whether to start a job.')
          : late ? ['medium', 'The event names the missed time. It does not say why the run could not start in time.']
            : ['medium', 'The warning is certain. Whether runs are being skipped depends on the Kubernetes version.'],
        evidence: [f.hit.span, deadline?.span, f.fact(/^Last Schedule Time:/)?.span],
        next: [
          look(`kubectl get cronjob ${f.name} -n ${f.ns}`, 'Shows whether it is suspended and when it last started a job.'),
          look(`kubectl get jobs -n ${f.ns}`, 'Shows which runs did start.'),
        ],
        fixes: [yaml(`spec:\n  startingDeadlineSeconds: ${late ? '<longer than the delay you expect>' : '300'}`,
          late ? 'A longer deadline lets a late run still start.' : 'With a deadline, only start times inside that window are counted, so a long pause no longer blocks the CronJob. 300 is an example.')],
      };
    }),
  },
  {
    id: 'cronjob-previous-still-running',
    title: 'The CronJob skipped a run because the last one is still going',
    about: 'JobAlreadyActive events: concurrency policy Forbid and a run that has not finished.',
    docs: [docs.cronJob, docs.job],
    check: (ctx) => find(ctx, 'cronjob', (m) => m.reason === 'JobAlreadyActive' || /Not starting job because prior execution is running/.test(m.text)).map((f) => ({
      workload: f.where,
      explanation: 'This CronJob has concurrencyPolicy Forbid, which means a new run does not start while an earlier one is active. A run is still active, so the scheduled start was skipped. Usually that run is stuck, or it takes longer than the time between two starts.',
      confidence: confident(f.hit, 'The controller says why it did not start the job.'),
      evidence: [f.hit.span, f.fact(/^Concurrency Policy:/)?.span, f.fact(/^Schedule:/)?.span],
      next: [
        look(`kubectl get jobs -n ${f.ns}`, 'Find the job of this CronJob that has no completion yet, and how long it has run.'),
        look(`kubectl get pods -n ${f.ns} -l job-name=<job>`, 'Shows the pod of that run, which you can then describe.'),
      ],
      fixes: [yaml('spec:\n  jobTemplate:\n    spec:\n      activeDeadlineSeconds: <longest a run may take>', 'Stops a run that hangs, so that the next one can start. Setting concurrencyPolicy to Replace is another choice: it ends the old run when a new one is due.')],
    })),
  },
  {
    id: 'cronjob-bad-schedule',
    title: 'The CronJob schedule or time zone cannot be read',
    about: 'Events about an unparseable schedule or an unknown time zone.',
    docs: [docs.cronJob],
    check: (ctx) => find(ctx, 'cronjob', (m) => /^(UnparseableSchedule|UnParseableCronJobSchedule|InvalidSchedule|UnknownTimeZone)$/.test(m.reason) || /unparseable schedule|invalid schedule: |invalid timeZone: /.test(m.text)).map((f) => {
      const zone = /UnknownTimeZone|invalid timeZone/.test(`${f.hit.reason} ${f.hit.text}`);
      return {
        workload: f.where,
        explanation: zone
          ? 'The controller does not know the time zone in spec.timeZone, so it cannot work out when to start jobs. The name must be one from the IANA time zone list, such as Europe/Berlin, and the control plane must have that list.'
          : 'The controller cannot read spec.schedule, so it starts no jobs. A schedule has five fields: minute, hour, day of month, month and day of week.',
        confidence: confident(f.hit, 'The controller quotes the value it could not read.'),
        evidence: [f.hit.span, f.fact(zone ? /^Time Zone:/ : /^Schedule:/)?.span],
        next: [look(`kubectl get cronjob ${f.name} -n ${f.ns} -o jsonpath='{.spec.schedule}{" "}{.spec.timeZone}'`, 'Shows the schedule and time zone as stored.')],
        fixes: [yaml('spec:\n  schedule: "*/15 * * * *"\n  timeZone: "Etc/UTC"', 'An example: every 15 minutes, in UTC. Leave timeZone out to use the time zone of the control plane.')],
      };
    }),
  },
  {
    id: 'cronjob-suspended',
    title: 'The CronJob is suspended, so it starts no jobs',
    about: 'A CronJob whose Suspend setting is true.',
    docs: [docs.cronJob],
    check: (ctx) => {
      const out: Match[] = [];
      const seen = new Set<string>();
      for (const m of ctx.messages) {
        const object = m.event?.object?.toLowerCase() ?? '';
        if (m.reason !== 'Describe' || !object.startsWith('cronjob/') || !/^Suspend:\s*true$/i.test(m.text) || seen.has(object)) continue;
        seen.add(object);
        const name = safe(object.split('/')[1], '<cronjob>');
        const ns = safe(m.event?.namespace, '<namespace>');
        out.push({
          workload: { object, namespace: m.event?.namespace },
          explanation: 'While spec.suspend is true the controller starts no new jobs for this CronJob. Jobs that already run are not touched. Someone or some tool set this, often for maintenance, and it stays until it is set back.',
          confidence: ['medium', 'The setting is certain. Whether it was left on by mistake is not in the text.'],
          evidence: [m.span],
          next: [look(`kubectl get cronjob ${name} -n ${ns}`, 'The SUSPEND column shows the current value.')],
          fixes: [change(`kubectl patch cronjob ${name} -n ${ns} -p '{"spec":{"suspend":false}}'`, 'Lets it start jobs again. If the CronJob comes from a manifest or a chart, change it there too, or the next deploy will suspend it again.')],
        });
      }
      return out;
    },
  },
  {
    id: 'rollout-stuck',
    title: 'The rollout stopped making progress',
    about: 'A Deployment that passed its progress deadline (ProgressDeadlineExceeded).',
    docs: [docs.deployment, docs.debugPods],
    check: (ctx) => find(ctx, 'deployment', (m) => m.reason === 'ProgressDeadlineExceeded' || /has timed out progressing|exceeded its progress deadline/.test(m.text)).map((f) => ({
      workload: f.where, role: 'clue',
      explanation: 'The Deployment started new pods, and they did not become ready within its progress deadline, which is 600 seconds unless set otherwise. Kubernetes keeps the old pods and waits. It does not roll back by itself. The reason is in the new pods: an image that cannot be pulled, a crash, a failing readiness probe or no room on the nodes.',
      confidence: confident(f.hit, 'The Deployment controller reports the timeout. Why the new pods are not ready is not part of that message.'),
      evidence: [f.hit.span, f.fact(/^Replicas:/)?.span, f.fact(/^NewReplicaSet:/)?.span],
      next: [
        look(`kubectl get pods -n ${f.ns}`, 'Find the newest pods of this Deployment that are not ready.'),
        look(`kubectl describe pod <pod> -n ${f.ns}`, 'Paste this for one of them to see why it is not ready.'),
      ],
      fixes: [change(`kubectl rollout undo deployment/${f.name} -n ${f.ns}`, 'Goes back to the version before this rollout. Use it if the service is suffering while you look. It does not fix the new version.')],
    })),
  },
  {
    id: 'deployment-unavailable',
    title: 'The Deployment has fewer ready pods than it needs',
    about: 'The condition MinimumReplicasUnavailable, or a rollout that is still waiting.',
    docs: [docs.deployment],
    check: (ctx) => find(ctx, 'deployment', (m) => /^(MinimumReplicasUnavailable|RolloutWaiting)$/.test(m.reason) || /Deployment does not have minimum availability/.test(m.text)).flatMap((f) => {
      // The timeout says more, so this one stays quiet when both are present.
      if (find(ctx, 'deployment', (m) => m.reason === 'ProgressDeadlineExceeded').some((x) => x.where?.object === f.where?.object)) return [];
      const waiting = f.hit.reason === 'RolloutWaiting';
      return [{
        workload: f.where, role: 'clue',
        explanation: waiting
          ? 'The rollout has not finished: some new pods are not ready yet. This line is normal for a short time during every rollout. It points to a problem only if the numbers stop changing.'
          : 'Fewer pods are ready than the Deployment allows during an update. This is normal for a short time during a rollout or just after a scale up. If it lasts, some pods cannot start or do not pass their readiness probe.',
        confidence: ['low', waiting ? 'A rollout prints this while it works, so it is not a failure on its own.' : 'The condition is certain, but it is also true for a moment in every healthy rollout.'],
        evidence: [f.hit.span, f.fact(/^(Replicas|Unavailable Replicas):/)?.span],
        next: [
          look(`kubectl get pods -n ${f.ns}`, 'Find the pods of this Deployment that are not ready.'),
          look(`kubectl describe pod <pod> -n ${f.ns}`, 'Paste this for one of them to see why.'),
        ],
      }];
    }),
  },
];
