import { look, safeImage, yaml, type Context, type Match, type Rule } from '../context.ts';
import { docs } from '../docs.ts';
import type { Level, Span } from '../types.ts';

/** Log lines that match, with the container that exited with an error, if the text shows one. */
function inLog(ctx: Context, re: RegExp) {
  if (ctx.healthy) return undefined;
  const failing = ctx.exits().find((e) => e.code !== 0 && e.reason !== 'OOMKilled');
  const hits = ctx.logHits(re, failing?.c.name);
  if (!hits.length) return undefined;
  const confidence: [Level, string] = failing
    ? ['medium', `The container exited with code ${failing.code} and its log holds this error. Check that the log is from the run that failed.`]
    : ['low', 'Only the log line was found. The text does not show that the container stopped because of it.'];
  const more = failing ? [ctx.logs(failing.c.name, true, 'Confirms this is what the failed run printed.')] : [ctx.describe('Shows whether the container is restarting, and with which exit code.')];
  return { hits, failing, confidence, more, evidence: [...hits, failing?.s.exitCode?.span] as (Span | undefined)[] };
}

const text = (ctx: Context, hits: Span[]) => hits.map((s) => ctx.lines[s[0]].text).join('\n');

const MISSING_CODE = /ModuleNotFoundError: No module named|ImportError: (?:cannot import name|No module named)|Cannot find module '|ERR_MODULE_NOT_FOUND|java\.lang\.(?:ClassNotFoundException|NoClassDefFoundError)|Could not find or load main class|Unable to access jarfile|cannot find package "|cannot load such file -- |Bundler::GemNotFound|Could not find \S+ in (?:any of the sources|locally installed gems)|Failed opening required '|Class "[^"]+" not found|Could not load file or assembly|You must install or update \.NET/;
const PORT_TAKEN = /EADDRINUSE|bind: address already in use|Address already in use|\[Errno 98\]/;
const OWN_MEMORY = /java\.lang\.OutOfMemoryError|JavaScript heap out of memory|fatal error: runtime: out of memory|(?:^|\s)MemoryError\b/;
const CRASH = /(?:^|\s)panic: |Traceback \(most recent call last\)|Exception in thread "[^"]{1,80}"|(?:^|\s)Caused by: |UnhandledPromiseRejection|Uncaught \w{0,40}(?:Error|Exception)|^(?:\S+\s)?Unhandled exception\. |thread '[^']{1,80}' (?:\(\d+\) )?panicked at |:\d+:\s?in [`'][^']{1,80}': .*\(\w*(?:Error|Exception)\)/;
/** Event texts can be pasted without their row. They are about the pull, not about the application. */
const PULL = '^(?!.*(?:Failed to pull|pulling) image)';
const LOGIN = /password authentication failed for user|Access denied for user '|Login failed for user|\b(?:WRONGPASS|NOAUTH)\b|MongoServerError: (?:Authentication failed|bad auth)|ORA-01017|SASL authentication failed/i;
const CERTIFICATE = new RegExp(`${PULL}.*(?:x509: |CERTIFICATE_VERIFY_FAILED|self[- ]signed certificate|unable to verify the first certificate|unable to get local issuer certificate|PKIX path building failed|certificate has expired|ERR_TLS_CERT_ALTNAME_INVALID|remote certificate (?:is|was) (?:invalid|rejected))`, 'i');
const SETTING = /[Ee]nvironment variables? ["'`]?[A-Za-z]\w+["'`]? (?:is |was |must be |has )?(?:not (?:set|defined|found|been set|provided)|required|missing|undefined|empty|set\b)|[Mm]issing (?:required )?(?:environment|env) var|[Rr]equired (?:environment|env) var|(?:^|[\s"'`])[A-Z][A-Z0-9]*_[A-Z0-9_]+["'`]? (?:is|was|must be|has) (?:not (?:set|defined|been set|provided)|required|missing|undefined|empty|set\b)/;

export const logRules: Rule[] = [
  {
    id: 'log-code-missing',
    title: 'The application cannot find code it needs to start',
    about: 'Missing module, class or package errors from Python, Node.js, Java, Go, Ruby, PHP or .NET in the logs.',
    docs: [docs.debugPods, docs.images],
    check: (ctx) => {
      const found = inLog(ctx, MISSING_CODE);
      if (!found) return [];
      const image = safeImage(found.failing?.c.image?.value);
      return [{
        container: found.failing?.c.name,
        explanation: 'The program started and then stopped because a module, class or file it loads is not there. Usually the dependency was not installed when the image was built, the image is not the one you expect, or a volume is mounted over the folder that holds the application and hides its files.',
        confidence: found.confidence,
        evidence: found.evidence,
        next: [
          ...found.more,
          look(`kubectl get pod ${ctx.ref} -o jsonpath='{range .spec.containers[*]}{.name}{" "}{.image}{" "}{.volumeMounts[*].mountPath}{"\\n"}{end}'`, 'Shows the image in use and the folders that volumes are mounted over.'),
          look(`docker run --rm --entrypoint ls ${image} -la <folder of the application>`, 'Runs on your own machine. Lists what the image really holds.'),
        ],
      }];
    },
  },
  {
    id: 'log-port-in-use',
    title: 'The application could not open its port because it is taken',
    about: '"Address already in use" errors in the logs.',
    docs: [docs.debugPods, docs.lifecycle],
    check: (ctx) => {
      const found = inLog(ctx, PORT_TAKEN);
      if (!found) return [];
      return [{
        container: found.failing?.c.name,
        explanation: 'Something else already listens on the port this program wants. All containers of a pod share one network address, so two containers in the same pod cannot use the same port. Other common reasons are a start script that launches the server twice, and a pod with hostNetwork that meets a port in use on the node.',
        confidence: found.confidence,
        evidence: found.evidence,
        next: [
          ...found.more,
          look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.hostNetwork}{"\\n"}{range .spec.containers[*]}{.name}{" "}{.ports[*].containerPort}{"\\n"}{end}'`, 'Shows whether the pod uses the node network, and the ports each container declares.'),
        ],
      }];
    },
  },
  {
    id: 'log-runtime-out-of-memory',
    title: 'The language runtime ran out of memory by its own limit',
    about: 'Java, Node.js, Go or Python out-of-memory errors in the logs, without OOMKilled.',
    docs: [docs.memory, docs.resources],
    check: (ctx) => {
      if (ctx.exits().some((e) => e.reason === 'OOMKilled')) return [];
      const found = inLog(ctx, OWN_MEMORY);
      if (!found) return [];
      const lines = text(ctx, found.hits);
      const fixes = /java\.lang\.OutOfMemoryError/.test(lines)
        ? [yaml('env:\n  - name: JAVA_TOOL_OPTIONS\n    value: "-XX:MaxRAMPercentage=75.0"', 'For Java: by default the heap may use only a quarter of the container memory limit. This lets it use three quarters. It needs a memory limit on the container.')]
        : /JavaScript heap out of memory/.test(lines)
          ? [yaml('env:\n  - name: NODE_OPTIONS\n    value: "--max-old-space-size=<megabytes, below the container limit>"', 'For Node.js: raises its own heap limit. Keep it below the memory limit of the container.')]
          : [];
      return [{
        container: found.failing?.c.name,
        explanation: 'The program itself reported that it could not get more memory and stopped. This is not the same as OOMKilled: here the runtime hit its own ceiling, which can be far below the memory limit of the container. Either that ceiling is too low, or the program needs more memory than expected.',
        confidence: found.confidence,
        evidence: found.evidence,
        next: [...found.more, look(`kubectl top pod ${ctx.ref} --containers`, 'Compares current use with the limit. Needs metrics-server.')],
        fixes,
      }];
    },
  },
  {
    id: 'log-login-refused',
    title: 'A database or service refused the login',
    about: 'Wrong user or password errors from PostgreSQL, MySQL, SQL Server, Oracle, MongoDB or Redis in the logs.',
    docs: [docs.secret, docs.debugPods],
    check: (ctx) => {
      const found = inLog(ctx, LOGIN);
      if (!found) return [];
      return [{
        container: found.failing?.c.name,
        explanation: 'The application reached the other side, which answered and said no. So the network is fine and the user name, the password or the rights of that user are wrong. Common reasons: the Secret holds an old password, the value ends with a line break, or the user was never created in this environment. A pod reads a Secret into environment variables only when it starts, so it keeps the old value until it is restarted.',
        confidence: found.confidence,
        evidence: found.evidence,
        next: [
          ...found.more,
          look(`kubectl get pod ${ctx.ref} -o jsonpath='{range .spec.containers[*].env[*]}{.name}{" "}{.valueFrom.secretKeyRef.name}{" "}{.valueFrom.secretKeyRef.key}{"\\n"}{end}'`, 'Shows which Secret and key each setting comes from. It does not print the values.'),
        ],
      }];
    },
  },
  {
    id: 'log-certificate-rejected',
    title: 'The application does not trust a certificate',
    about: 'TLS errors in the logs: an unknown issuer, a self-signed or expired certificate, or the wrong name.',
    docs: [docs.secret, docs.debugPods],
    check: (ctx) => {
      const found = inLog(ctx, CERTIFICATE);
      if (!found) return [];
      const lines = text(ctx, found.hits);
      const why = /expired|not yet valid/i.test(lines) ? 'The certificate is outside its dates. Renew it, and check the clock of the node if the dates look right.'
        : /ALTNAME|not valid for|valid for .* not |NameMismatch|doesn't contain any IP SANs/i.test(lines) ? 'The certificate is for another name than the one the application calls. Use a name that is on the certificate.'
          : 'The application does not know who issued the certificate. Small base images often have no list of trusted issuers, and a company or cluster issuer has to be added by hand.';
      return [{
        container: found.failing?.c.name,
        explanation: `The connection was made, but the secure part failed. ${why} Turning the check off hides the problem and lets anyone in between read the traffic.`,
        confidence: found.confidence,
        evidence: found.evidence,
        next: [...found.more, look('openssl s_client -connect <host>:<port> -servername <host> -showcerts', 'Runs where you can reach the service. Shows the issuer, the names and the dates of the certificate.')],
      }];
    },
  },
  {
    id: 'log-setting-missing',
    title: 'The application stopped because a setting is missing',
    about: 'Log lines that say a required environment variable is not set.',
    docs: [docs.usingConfigMap, docs.secret],
    check: (ctx) => {
      const found = inLog(ctx, SETTING);
      if (!found) return [];
      return [{
        container: found.failing?.c.name,
        explanation: 'The application says that it needs an environment variable that it did not get. Kubernetes does not check this, because it does not know what the application needs. Look for a name that is spelled differently, a variable set on another container of the pod, or a ConfigMap that lacks the key.',
        confidence: found.confidence,
        evidence: found.evidence,
        next: [
          ...found.more,
          look(`kubectl get pod ${ctx.ref} -o jsonpath='{range .spec.containers[*]}{.name}{": "}{.env[*].name}{" "}{.envFrom[*].configMapRef.name}{"\\n"}{end}'`, 'Lists the names of the variables each container gets, without their values.'),
        ],
        fixes: [yaml('env:\n  - name: <THE_VARIABLE>\n    valueFrom:\n      configMapKeyRef:\n        name: <configmap>\n        key: <key>', 'Sets the variable from a ConfigMap. Use secretKeyRef for a password.')],
      }];
    },
  },
  {
    id: 'log-unhandled-error',
    title: 'The application crashed on an error it did not handle',
    about: 'A Go or Rust panic, a Python traceback or an uncaught Java, Node.js, Ruby, PHP or .NET exception in the logs.',
    docs: [docs.debugPods, docs.failureReason],
    check: (ctx) => {
      const found = inLog(ctx, CRASH);
      // A rule that names the error says more than this one, so it stays quiet then.
      if (!found || [MISSING_CODE, PORT_TAKEN, OWN_MEMORY, LOGIN, CERTIFICATE, SETTING].some((re) => inLog(ctx, re))) return [];
      // A Python traceback ends with the line that names the error, so quote that line too.
      const extra: Span[] = [];
      for (const [i] of found.hits) {
        if (!/Traceback \(most recent call last\)/.test(ctx.lines[i].text)) continue;
        const chunk = ctx.pod.logs.find((l) => l.span[0] <= i && i <= l.span[1]);
        for (let j = i + 1; chunk && j <= Math.min(chunk.span[1], i + 80); j++) {
          if (/^(?:\S+\s)?[A-Za-z_][\w.]*(?:Error|Exception|Exit|Interrupt|Warning)\b/.test(ctx.lines[j].text)) { extra.push([j, j]); break; }
        }
      }
      const go = /(?:^|\s)panic: /.test(text(ctx, found.hits));
      const match: Match = {
        container: found.failing?.c.name, role: 'clue',
        explanation: `The log shows the program stopped on an error that nothing in it caught. The quoted lines name the error, and the lines after them in the log show where it happened. ${go ? 'A Go panic ends the process with exit code 2.' : 'Most runtimes end with exit code 1 in this case.'} Kubernetes only restarts the container, so the fix is in the application or in what it was given to work with.`,
        confidence: found.confidence,
        evidence: [...found.evidence, ...extra],
        next: found.more,
      };
      return [match];
    },
  },
];
