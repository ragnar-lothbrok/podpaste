import { exitEvidence, look, startFailed, yaml, type Context, type Rule } from '../context.ts';
import { docs } from '../docs.ts';
import type { Container, Span, StateInfo } from '../types.ts';

const ERROR_LINE = /\b(error|exception|fatal|panic|traceback|failed|cannot|unable to|refused|denied|missing|undefined|not found|no such)\b/i;

/** Exits where the process itself ran. OOM kills and runtime start errors have rules of their own. */
function appExits(ctx: Context, test: (code: number) => boolean) {
  return ctx.exits().filter((e) => test(e.code) && e.reason !== 'OOMKilled' && !startFailed(e.s) && !startMessage(ctx, e.c.name));
}

const START_PROBLEM = /executable file not found in \$PATH|exec: "[^"]*": (?:stat [^:]+: )?(?:no such file or directory|permission denied|is a directory)|exec format error/;
const startMessage = (ctx: Context, container: string) => ctx.last((m) => m.container === container && START_PROBLEM.test(m.text));

const livenessKill = (ctx: Context, name: string) =>
  ctx.last((m) => m.container === name && m.reason === 'Killing' && /failed (liveness|startup) probe/.test(m.text));

const more = (ctx: Context, c: Container) => [ctx.logs(c.name, true, 'Shows what the container printed in the run that failed.')];

/** Status codes of Windows. kubectl prints them as a large number, or as a negative one. */
const WINDOWS: Record<string, [title: string, explanation: string, role: 'cause' | 'clue']> = {
  '0xC0000005': ['the program read memory it may not use', 'This is an access violation, the Windows form of a segmentation fault. It is a bug in the program or in a native library it loads.', 'clue'],
  '0xC0000135': ['a DLL the program needs is missing', 'The program did not start because Windows could not find a library. Small images such as Nano Server leave out many of them. Install what the program needs, for example the Visual C++ runtime, or use the Server Core image.', 'cause'],
  '0xC0000139': ['a DLL is there, but in the wrong version', 'The program asked a library for a function it does not have. The image holds another version of the library than the program was built for.', 'cause'],
  '0xC0000142': ['a DLL failed to start', 'A library the program loads could not set itself up. This often means that the image lacks a part of Windows the library needs.', 'cause'],
  '0xC000013A': ['the program was told to stop', 'Windows sends this when a container is stopped, much like Ctrl+C. It is normal during a rollout.', 'clue'],
  '0xC0000409': ['the program stopped itself after it found damaged memory', 'Programs also use this code to end at once on an error they do not expect.', 'clue'],
  '0xE0434352': ['a .NET program stopped on an error it did not handle', 'The log has the name of the exception and where it happened.', 'clue'],
};
function windowsCode(n: number): [hex: string, title: string, explanation: string, role: 'cause' | 'clue'] | undefined {
  const hex = `0x${(n >>> 0).toString(16).toUpperCase()}`;
  const known = WINDOWS[hex];
  return known && [hex, ...known];
}

export const exitRules: Rule[] = [
  {
    id: 'oom-killed',
    title: 'Container was killed for running out of memory',
    about: 'Kubernetes reports the reason OOMKilled.',
    docs: [docs.memory, docs.resources],
    check: (ctx) => ctx.pod.containers.flatMap((c) => {
      const s = [c.state, c.lastState].find((x) => x?.kind === 'terminated' && x.reason?.value === 'OOMKilled');
      if (!s) return [];
      const limit = c.memoryLimit;
      return [{
        container: c.name,
        explanation: limit
          ? `The kernel killed a process in this container for using too much memory. Its memory limit is ${limit.value}. Either the limit is too low for normal use, or the application keeps growing.`
          : 'The kernel killed a process in this container for using too much memory. No memory limit appears in the pasted text, so this could be the container limit or the node itself running short.',
        confidence: ['high', 'Kubernetes gives OOMKilled as the reason, which is stronger than an exit code.'],
        evidence: [...exitEvidence(s), limit?.span],
        next: [
          look(`kubectl top pod ${ctx.ref} --containers`, 'Compares current use with the limit. Needs metrics-server.'),
          ...more(ctx, c),
        ],
        fixes: [yaml(`resources:\n  requests:\n    memory: "<normal use>"\n  limits:\n    memory: "<peak use plus some room>"`,
          'Set the limit from measured peak use. If memory never levels off, look for a leak first, because a higher limit only delays the kill.')],
      }];
    }),
  },
  {
    id: 'exit-137',
    title: 'Exit code 137: the process was killed with SIGKILL',
    about: 'Exit code 137 without the OOMKilled reason.',
    docs: [docs.lifecycle, docs.failureReason],
    check: (ctx) => appExits(ctx, (n) => n === 137).map(({ c, s, reason }) => {
      const probe = livenessKill(ctx, c.name);
      return {
        container: c.name, role: 'clue',
        explanation: '137 is 128 plus signal 9 (SIGKILL). On its own it does not prove an out-of-memory kill. The same code appears when a container ignores SIGTERM and is stopped by force, after a failed liveness probe, or when something else kills the process. '
          + (probe ? 'Here the events show a failed probe led to the restart, which fits better than memory.'
            : reason === 'ContainerStatusUnknown' ? 'Here the reason is ContainerStatusUnknown, which means the node lost track of the container, often after a node restart or eviction.'
              : 'Kubernetes did not report OOMKilled here, but a kill of a child process can go unreported.'),
        confidence: probe ? ['high', 'The code gives the signal, and an event names the probe that led to it.'] : ['low', 'The code proves a SIGKILL but not who sent it.'],
        evidence: [...exitEvidence(s), probe?.span],
        next: [
          ctx.describe('Look for OOMKilled, a Killing event or an eviction.'),
          look(`kubectl get events -n ${ctx.ns} --sort-by=.lastTimestamp`, 'Shows what happened just before the kill. Events usually expire after about an hour.'),
          ...more(ctx, c),
        ],
      };
    }),
  },
  {
    id: 'exit-1',
    title: 'Exit code 1: the application stopped with an error',
    about: 'Exit code 1, with the last error lines from the logs when they were pasted.',
    docs: [docs.debugPods, docs.failureReason],
    check: (ctx) => appExits(ctx, (n) => n === 1).map(({ c, s }) => {
      const hits = ctx.logHits(ERROR_LINE, c.name);
      return {
        container: c.name, role: 'clue',
        explanation: hits.length
          ? 'The process started, then ended itself with a general error. Kubernetes only restarted it. The quoted log lines are the last ones that look like errors.'
          : 'The process started, then ended itself with a general error. The reason is in the application log, not in the pod status.',
        confidence: hits.length ? ['medium', 'The exit code is certain. The log lines were picked by common error words, so check that they belong to this container and run.']
          : ['low', 'Exit code 1 means a general error and says nothing about the cause.'],
        evidence: [...exitEvidence(s), ...hits],
        next: more(ctx, c),
      };
    }),
  },
  {
    id: 'exit-126',
    title: 'Exit code 126: the command was found but could not be run',
    about: 'Exit code 126 from a shell, usually a missing execute permission.',
    docs: [docs.command, docs.security],
    check: (ctx) => appExits(ctx, (n) => n === 126).map(({ c, s }) => ({
      container: c.name,
      explanation: 'A shell uses 126 when the file exists but cannot be executed. The usual reasons are a missing execute permission, a path that is a directory, or a volume mounted without execute rights.',
      confidence: ['medium', 'This is a shell convention. An application can also choose to exit with 126.'],
      evidence: [...exitEvidence(s), ...ctx.logHits(/permission denied|cannot execute/i, c.name)],
      next: more(ctx, c),
      fixes: [{ kind: 'command', body: 'RUN chmod +x /path/to/your-script.sh', why: 'Add this to the Dockerfile and rebuild, if the script lacks the execute permission.', changesCluster: false }],
    })),
  },
  {
    id: 'exit-127',
    title: 'Exit code 127: the command was not found',
    about: 'Exit code 127 from a shell: wrong path, or a program missing from the image.',
    docs: [docs.command],
    check: (ctx) => appExits(ctx, (n) => n === 127).map(({ c, s }) => ({
      container: c.name,
      explanation: 'A shell uses 127 when it cannot find the command. Either the name or path is wrong, or the program is not in this image. Slim images often lack tools such as bash or curl.',
      confidence: ['medium', 'This is a shell convention. A missing shared library can also give 127.'],
      evidence: [...exitEvidence(s), ...ctx.logHits(/not found|no such file or directory|error while loading shared libraries/i, c.name)],
      next: more(ctx, c),
      fixes: [yaml('command: ["/full/path/to/program"]\nargs: ["--flag"]', 'Use the full path of a program that exists in the image. In Kubernetes, command replaces the image ENTRYPOINT and args replaces CMD.')],
    })),
  },
  {
    id: 'exit-139',
    title: 'Exit code 139: the process crashed with a segmentation fault',
    about: 'Exit code 139 (SIGSEGV).',
    docs: [docs.failureReason, docs.debugRunning],
    check: (ctx) => appExits(ctx, (n) => n === 139).map(({ c, s }) => ({
      container: c.name,
      explanation: '139 is 128 plus signal 11 (SIGSEGV): the program touched memory it should not. This is a fault in the program or one of its native libraries, not a Kubernetes setting. Common triggers are a native module built for another base image and a recent library upgrade.',
      confidence: ['medium', 'The code identifies the signal, but not which library or call failed.'],
      evidence: [...exitEvidence(s), ...ctx.logHits(/segmentation fault|SIGSEGV|core dumped/i, c.name)],
      next: [...more(ctx, c), look(`kubectl get pod ${ctx.ref} -o jsonpath='{.status.containerStatuses[*].imageID}'`, 'Gives the exact image, so you can compare it with the last one that worked.')],
    })),
  },
  {
    id: 'exit-143',
    title: 'Exit code 143: the process was asked to stop',
    about: 'Exit code 143 (SIGTERM), a normal result of a shutdown request.',
    docs: [docs.lifecycle],
    check: (ctx) => appExits(ctx, (n) => n === 143).map(({ c, s }) => {
      const probe = livenessKill(ctx, c.name);
      return {
        container: c.name, role: 'clue',
        explanation: `143 is 128 plus signal 15 (SIGTERM), the polite request to stop. It is what you expect during a rollout, a scale down, a node drain or a restart after a failed liveness probe. ${probe ? 'Here the events show a failed probe led to it.' : 'Find out what asked it to stop.'}`,
        confidence: probe ? ['high', 'An event names the probe that led to the stop.'] : ['low', 'The code shows the signal but not who sent it.'],
        evidence: [...exitEvidence(s), probe?.span],
        next: [ctx.events('Look for Killing, Preempted or NodeNotReady around the finish time.')],
      };
    }),
  },
  {
    id: 'exit-windows',
    title: 'A Windows program stopped with a system error code',
    about: 'Large exit codes that Windows itself defines, such as 3221225477 (0xC0000005).',
    docs: [docs.windows, docs.failureReason],
    check: (ctx) => appExits(ctx, (n) => windowsCode(n) !== undefined).map(({ c, s, code }) => {
      const [hex, title, explanation, role] = windowsCode(code)!;
      return {
        container: c.name, role, title: `Exit code ${code}: ${title}`,
        explanation: `${code} is ${hex} in the form Windows documents it. ${explanation}`,
        confidence: role === 'cause' ? ['medium', 'Windows defines this code, so what happened is certain. Which file or line is not in the code.'] : ['low', 'The code says how it ended and not why.'],
        evidence: [...exitEvidence(s), ...ctx.logHits(ERROR_LINE, c.name)],
        next: more(ctx, c),
      };
    }),
  },
  {
    id: 'exit-other',
    title: 'The container exited with an error code of its own',
    about: 'Any other non-zero exit code.',
    docs: [docs.failureReason],
    check: (ctx) => appExits(ctx, (n) => ![0, 1, 126, 127, 137, 139, 143].includes(n) && !windowsCode(n)).map(({ c, s, code }) => ({
      container: c.name, role: 'clue',
      title: `Exit code ${code}: the container stopped with an error`,
      explanation: code > 128 && code < 160
        ? `By shell convention, ${code} is 128 plus signal ${code - 128}. Signal 6 is an abort raised by the program itself. Check the log for the reason.`
        : `Kubernetes gives ${code} no meaning of its own. The application chose it, so its documentation or log has the reason.`,
      confidence: ['low', 'The code alone does not name a cause.'],
      evidence: [...exitEvidence(s), ...ctx.logHits(ERROR_LINE, c.name)],
      next: more(ctx, c),
    })),
  },
  {
    id: 'command-finished',
    title: 'The container finished normally, so Kubernetes restarted it',
    about: 'Exit code 0 with restarts: the command ends instead of staying in the foreground.',
    docs: [docs.lifecycle, docs.command],
    check: (ctx) => ctx.pod.containers.flatMap((c) => {
      if (c.init || /^(Never|OnFailure)$/.test(ctx.pod.restartPolicy?.value ?? '') || /^Job\//.test(ctx.pod.owner?.value ?? '')) return [];
      if (ctx.healthy && c.state?.kind === 'running') return [];
      const zero = (s?: StateInfo) => s?.kind === 'terminated' && s.exitCode?.value === 0 && s.reason?.value !== 'OOMKilled';
      const s = [c.state, c.lastState].find((x) => x?.kind === 'terminated');
      if (!s || !zero(s) || !c.restarts?.value || livenessKill(ctx, c.name)) return [];
      return [{
        container: c.name,
        explanation: 'The command ended with exit code 0, which means success. Pods made by a Deployment, StatefulSet or DaemonSet are expected to keep running, so Kubernetes starts the container again each time and backs off. Often the command is a one-off script, a shell with no terminal, or a server that moved itself to the background.',
        confidence: ['high', 'The last run finished with exit code 0 and the container has been restarted.'],
        evidence: [...exitEvidence(s), c.restarts.span],
        next: [...more(ctx, c), look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.containers[*].command}{.spec.containers[*].args}'`, 'Shows the command. Empty means the image default is used.')],
        fixes: [
          yaml('# If it should keep running, start the server in the foreground:\ncommand: ["nginx", "-g", "daemon off;"]', 'A container lives as long as its first process. The nginx command is an example.'),
          yaml('# If it is meant to end, run it as a Job:\napiVersion: batch/v1\nkind: Job\nmetadata:\n  name: <name>\nspec:\n  template:\n    spec:\n      restartPolicy: Never\n      containers:\n        - name: <container>\n          image: <image>', 'A Job treats exit code 0 as done and does not restart it.'),
        ],
      }];
    }),
  },
  {
    id: 'start-command-missing',
    title: 'The start command does not exist in the image',
    about: 'The runtime reports that the executable was not found.',
    docs: [docs.command, docs.debugPods],
    check: (ctx) => {
      const m = ctx.last((x) => /executable file not found in \$PATH|exec: "[^"]*": (?:stat [^:]+: )?no such file or directory/.test(x.text));
      if (!m || ctx.hasStarted(m.container)) return [];
      const cmd = /exec: "([^"]*)"/.exec(m.text)?.[1];
      const spaced = cmd?.trim().includes(' ');
      return [{
        container: m.container,
        explanation: `The container runtime could not find ${cmd ? `"${cmd}"` : 'the command'} in the image, so the application never started. ${spaced ? 'The name contains a space, which means a whole command line was given as one item. Each word needs its own item in the list.' : 'Check the spelling, the path, and that the program is in this image.'}`,
        confidence: [m.loose ? 'medium' : 'high', 'The runtime names the missing file.'],
        evidence: [m.span],
        next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.containers[*].command}{.spec.containers[*].args}'`, 'Shows the command Kubernetes was given.')],
        fixes: [yaml('command: ["/bin/sh", "-c"]\nargs: ["echo one && echo two"]', 'Use one list item per word, or run a line through a shell if the image has one.')],
      }];
    },
  },
  {
    id: 'start-permission-denied',
    title: 'The start command is not allowed to run',
    about: 'The runtime reports "permission denied" for the start command.',
    docs: [docs.command, docs.security],
    check: (ctx) => {
      const m = ctx.last((x) => /exec: "[^"]*": (?:permission denied|is a directory)|exec \S+: permission denied/.test(x.text));
      if (!m || ctx.hasStarted(m.container)) return [];
      return [{
        container: m.container,
        explanation: 'The start command exists but the runtime was refused when it tried to run it. Most often the file has no execute permission. It can also be a directory, or a file the configured user cannot read.',
        confidence: [m.loose ? 'medium' : 'high', 'The runtime quotes the file and the refusal.'],
        evidence: [m.span],
        next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.securityContext}{.spec.containers[*].securityContext}'`, 'Shows which user the container runs as.')],
        fixes: [{ kind: 'command', body: 'RUN chmod +x /path/to/entrypoint.sh', why: 'Add this to the Dockerfile and rebuild the image.', changesCluster: false }],
      }];
    },
  },
  {
    id: 'exec-format-error',
    title: 'The program cannot run on this node: wrong format or CPU type',
    about: '"exec format error" in the logs or in a runtime message.',
    docs: [docs.images],
    check: (ctx) => {
      const m = ctx.last((x) => /exec format error/i.test(x.text));
      const hits = ctx.logHits(/exec format error/i);
      if (!m && !hits.length) return [];
      return [{
        container: m?.container ?? (ctx.pod.containers.length === 1 ? ctx.pod.containers[0].name : undefined),
        explanation: 'Linux refused to run the file because it is not in a format this machine understands. Usually the image was built for another CPU type, for example on an Apple Silicon laptop (arm64) for amd64 nodes. A start script without a first line such as #!/bin/sh gives the same message.',
        confidence: ['medium', 'The message is exact, but it has two common causes: CPU type and a missing script header.'],
        evidence: [m?.span, ...hits],
        next: [look('kubectl get nodes -L kubernetes.io/arch', 'Shows the CPU type of each node.'), look('docker buildx imagetools inspect <image>', 'Lists the CPU types the image was built for.')],
        fixes: [{ kind: 'command', body: 'docker buildx build --platform linux/amd64,linux/arm64 -t <image> --push .', why: 'Builds for both common CPU types. This pushes an image but does not touch the cluster.', changesCluster: false }],
      }];
    },
  },
  {
    id: 'dependency-unreachable',
    title: 'The application could not reach something it depends on',
    about: 'Connection or name lookup errors in the logs of a failing container.',
    docs: [docs.debugPods, docs.dns, docs.init],
    check: (ctx) => {
      if (ctx.healthy) return [];
      const hits = ctx.logHits(/\b(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN)\b|connection refused|no such host|could not translate host name|Temporary failure in name resolution|UnknownHostException|Name or service not known/i);
      if (!hits.length) return [];
      const failing = ctx.exits().find((e) => e.code !== 0);
      const lines = hits.map((h) => ctx.lines[h[0]].text).join('\n');
      const unknown = /ENOTFOUND|no such host|could not translate host name|UnknownHostException|Name or service not known/i.test(lines);
      const noAnswer = /EAI_AGAIN|Temporary failure in name resolution/i.test(lines);
      return [{
        container: failing?.c.name,
        title: unknown || noAnswer ? 'The application could not look up a host name' : undefined,
        explanation: noAnswer ? 'The name server of the cluster gave no answer, so the name itself may be right. If other pods have the same problem, look at the cluster DNS. If only this one does, a network policy may block its DNS traffic.'
          : unknown ? 'The name server answered that this host name does not exist. Either the Service is not there, the name has a typing mistake, or the Service is in another namespace. A short name such as "db" only works inside one namespace. From another one, use "db.<namespace>".'
            : 'The log shows a failed connection. If the application exits when a database or service is not ready, the pod will keep restarting until that service answers.',
        confidence: failing ? ['medium', 'The container also exited with an error, which fits, but the log line alone does not prove it caused the exit.'] : ['low', 'Only the log was pasted, so it is not known whether the container stopped because of this.'],
        evidence: [...hits, failing?.s.exitCode?.span],
        next: [
          look(`kubectl get service,endpointslices -n ${ctx.ns}`, 'Checks that the service exists and has ready addresses behind it.'),
          ...(noAnswer ? [look('kubectl get pods -n kube-system -l k8s-app=kube-dns', 'The DNS pods of most clusters have this label. They must be running and ready.')] : []),
          ...(unknown ? [look('kubectl get service -A', 'Shows whether the Service lives in another namespace.')] : []),
          ...(failing ? [ctx.logs(failing.c.name, true, 'Confirms this is the last thing logged before the exit.')] : [ctx.describe('Shows whether the container is restarting.')]),
        ],
      }];
    },
  },
  {
    id: 'crash-loop-no-detail',
    title: 'The container keeps stopping, but the text does not say why',
    about: 'CrashLoopBackOff with no exit code or reason in the pasted text.',
    docs: [docs.debugPods, docs.lifecycle],
    check: (ctx) => {
      if (ctx.healthy) return [];
      const known = new Set(ctx.exits().map((e) => e.c.name));
      const zero = ctx.pod.containers.some((c) => [c.state, c.lastState].some((s) => s?.exitCode));
      const waiting = ctx.pod.containers.filter((c) => c.state?.reason?.value === 'CrashLoopBackOff' && (c.lastState?.exitCode ? startFailed(c.lastState) && !startMessage(ctx, c.name) : !known.has(c.name)));
      const table = /^(CrashLoopBackOff|Error|RunContainerError)$/.test(ctx.pod.tableStatus?.value ?? '') && !zero ? ctx.pod.tableStatus : undefined;
      const event = ctx.last((m) => m.reason === 'BackOff' && /restarting failed container/.test(m.text));
      const spans: (Span | undefined)[] = waiting.length ? waiting.flatMap((c) => [c.state!.reason!.span, c.lastState?.reason?.span]) : table ? [table.span] : event && !zero ? [event.span] : [];
      if (!spans.length) return [];
      return [{
        container: waiting[0]?.name ?? event?.container, role: 'clue',
        explanation: 'CrashLoopBackOff means the container starts, stops, and Kubernetes waits longer before each new try. It is the result of a problem, not the problem itself. The exit code and the log of the last run are needed to go further.',
        confidence: ['low', 'The restarts are certain. The cause is not in the pasted text.'],
        evidence: spans,
        next: [ctx.describe('Gives the exit code and the reason under Last State.'), ctx.logs(waiting[0]?.name, true, 'Shows what the failed run printed.')],
      }];
    },
  },
];
