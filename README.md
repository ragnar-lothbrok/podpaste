# podpaste

podpaste explains why a Kubernetes pod is failing, from `kubectl` output that you paste or pipe in. It shows the exact lines behind each answer, and it never contacts a cluster.

It is for developers and operators who have the text but not the access, or not the time: output from a colleague, a ticket, a CI log, or a cluster you cannot reach from your laptop. It uses fixed rules, so the same text always gives the same answer, and nothing you paste leaves your machine.

- **Try it:** [open the page](https://ragnar-lothbrok.github.io/podpaste/) and load a sample, or paste your own text.
- **Use it now:** [Quick start](#quick-start) needs one downloaded file. [Run it locally](#run-it-locally) builds the page and the command from a clone.
- **Docs:** [overview](https://ragnar-lothbrok.github.io/podpaste/docs/), [reference](https://ragnar-lothbrok.github.io/podpaste/docs/reference.html) for the command, the JSON report and the engine, and the [rule list](https://ragnar-lothbrok.github.io/podpaste/docs/rules.html). The same pages are in [`docs/`](docs).

## Features

- Reads `kubectl describe pod`, pod YAML or JSON, events, the pod list and container logs. It works out which is which, also when several are pasted together.
- 46 rules for the common failures: out-of-memory kills, exit codes, image pulls, missing ConfigMaps and Secrets, probes, init containers, scheduling, volumes, eviction and security settings.
- Every answer quotes the lines it is based on, gives a confidence level with the reason, and names the next command to run.
- Suggests a common fix where there is one. Anything that changes the cluster is marked, and nothing suggests deleting something.
- Says so when no rule matches, and lists what else to paste.
- Masks likely secrets, addresses, private hosts and registry names before you share a report.
- Three ways to use it: a web page that keeps everything in the browser, a one-file command line tool, and a TypeScript module.

## Requirements

- **The page:** a current browser. Nothing to install.
- **The command line tool:** Node.js 20 or newer. You do not need `kubectl` or cluster access on the machine that runs it.
- **Working on the code:** Node.js 24 and npm.

## Quick start

Download the tool, which is one file:

```bash
curl -fsSLO https://ragnar-lothbrok.github.io/podpaste/podpaste.mjs
```

Try it on a sample, with no cluster:

```bash
curl -fsSLO https://raw.githubusercontent.com/ragnar-lothbrok/podpaste/main/samples/oom-killed.txt
node podpaste.mjs oom-killed.txt
```

Then use it on a real pod:

```bash
kubectl describe pod my-pod | node podpaste.mjs
```

You can give it several things together, as files or in one pipe. More text gives better answers:

```bash
(kubectl describe pod my-pod; kubectl logs my-pod --previous) | node podpaste.mjs
node podpaste.mjs describe.txt logs.txt pod.yaml
```

It is not on npm.

### A shorter command

If you would rather type `podpaste`, add an alias from the folder that holds the file. Put the same line, with the full path, in your shell profile to keep it:

```bash
alias podpaste="node '$PWD/podpaste.mjs'"
kubectl describe pod my-pod | podpaste
```

To install it for every user of the machine instead, which usually needs admin rights:

```bash
chmod +x podpaste.mjs
sudo ln -s "$PWD/podpaste.mjs" /usr/local/bin/podpaste
```

Keep the `.mjs` ending on the file itself. Early releases of Node.js 20 cannot run it without that.

## Run it locally

These steps take you from a fresh clone to the page and the command running on your own machine. You need git and Node.js 24, which comes with npm. You do not need `kubectl`, a cluster, a database or an account, and there is nothing to configure or sign in to.

1. Get the code.

   ```bash
   git clone https://github.com/ragnar-lothbrok/podpaste.git
   cd podpaste
   ```

2. Install what the build needs. You should see a line that starts with `added` and no errors.

   ```bash
   npm ci
   ```

3. Build it. It finishes without errors and creates `dist/podpaste.mjs`, the command line tool, and the folder `_site`, the web page with the docs.

   ```bash
   npm run build
   ```

4. Run the command on a sample. The first answer should be `1. Container was killed for running out of memory`.

   ```bash
   node dist/podpaste.mjs samples/oom-killed.txt
   ```

5. Start the page. It prints `http://localhost:4378` and keeps running. Open that address, pick a file under "Load a sample", and the answers appear. The docs are at `http://localhost:4378/docs/`.

   ```bash
   npm run dev
   ```

   If the port is taken, choose another one:

   ```bash
   PORT=4380 npm run dev
   ```

**Run the tests.** In another terminal, or after you stop the page. The summary at the end should say `fail 0`. Run the build first, because some tests use the built files.

```bash
npm test
```

To check the types as well, as CI does:

```bash
npm run check
```

**Stop it.** Press Ctrl+C in the terminal where `npm run dev` is running. Nothing else keeps running, and podpaste stores no data, so there is nothing to clean up.

## Options and exit codes

| Option | What it does |
|---|---|
| `--share` | Masks likely secrets, IP addresses, private host names and registry names |
| `--json` | Prints the report as JSON |
| `--rules` | Lists the rules |
| `--version`, `-v` | Prints the version |
| `--help`, `-h` | Prints the help text |

| Exit code | Meaning |
|---|---|
| `0` | The text was read. **This is also the code when a problem was found**, and when no rule matched. |
| `2` | Nothing could be read: empty input, a missing file or an unknown option. |

So a script cannot use the exit code to tell whether the pod has a problem. Look at `findings` in the JSON instead. With [jq](https://jqlang.org/), this succeeds only when there are no findings:

```bash
kubectl describe pod my-pod | node podpaste.mjs --json | jq -e '.findings | length == 0'
```

No findings does not prove that the pod is healthy, only that no rule matched. The fields of the JSON report are described in the [reference](https://ragnar-lothbrok.github.io/podpaste/docs/reference.html#report), and there is a [JSON Schema](docs/report.schema.json).

## Configuration

There is no configuration file and nothing to set up. Two environment variables are read:

| Variable | Effect |
|---|---|
| `NO_COLOR` | When set, terminal output has no colour. Colour is only used on a terminal anyway. |
| `PORT` | The port of the local page server started by `npm run dev`. The default is 4378. |

## What an answer looks like

```text
1. The liveness probe is failing, so Kubernetes restarts the container
   pod api-6d5f9c7b8-m2xkq, container app
   Likely cause. Confidence: high. An event says the container was stopped for a failed liveness probe.

   Kubernetes stopped the container because its liveness probe failed too many times in a row.
   The answer was HTTP 404, so the server is up but the probe path is wrong.

   Evidence:
   line 25 |       Exit Code:    137
   line 52 |   Warning  Unhealthy  8s (x3 over 28s)   kubelet, node-a    Liveness probe failed: HTTP probe failed with statuscode: 404
   line 53 |   Normal   Killing    8s                 kubelet, node-a    Container app failed liveness probe, will be restarted
```

(Shortened.) Each answer has:

- **The exact lines** it is based on, with line numbers.
- **A confidence level and the reason for it.** For example, exit code 137 only proves that something sent SIGKILL. podpaste calls it an out-of-memory kill only when Kubernetes says `OOMKilled`.
- **"Likely cause" or "clue".** A clue, such as a bare exit code, narrows things down but does not explain the failure.
- **The next command** to confirm it.
- **Possible fixes** where there is a common one.

## What it reads

- `kubectl describe pod`
- `kubectl get pod -o yaml` or `-o json`, one pod or a list
- `kubectl get events` as a table, YAML or JSON
- `kubectl get pods`, for the status column
- container logs

The wording of some messages changed over time, and the tests cover both forms. Examples are `had taint` and `had untolerated taint`, `didn't match node selector` and `didn't match Pod's node affinity/selector`, and the events table of kubectl 1.13.

## Rules

<!-- rules:start -->
There are 46 rules.

| Rule | What it looks for | Kubernetes docs |
|---|---|---|
| `oom-killed` | Kubernetes reports the reason OOMKilled. | [Assign memory resources to containers and pods](https://kubernetes.io/docs/tasks/configure-pod-container/assign-memory-resource/), [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) |
| `exit-137` | Exit code 137 without the OOMKilled reason. | [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/), [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `exit-1` | Exit code 1, with the last error lines from the logs when they were pasted. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `exit-126` | Exit code 126 from a shell, usually a missing execute permission. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/), [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `exit-127` | Exit code 127 from a shell: wrong path, or a program missing from the image. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/) |
| `exit-139` | Exit code 139 (SIGSEGV). | [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/), [Debug running pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/) |
| `exit-143` | Exit code 143 (SIGTERM), a normal result of a shutdown request. | [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) |
| `exit-other` | Any other non-zero exit code. | [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `command-finished` | Exit code 0 with restarts: the command ends instead of staying in the foreground. | [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/), [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/) |
| `start-command-missing` | The runtime reports that the executable was not found. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `start-permission-denied` | The runtime reports "permission denied" for the start command. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/), [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `exec-format-error` | "exec format error" in the logs or in a runtime message. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `dependency-unreachable` | Connection or name lookup errors in the logs of a failing container. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Debug init containers](https://kubernetes.io/docs/tasks/debug/debug-application/debug-init-containers/) |
| `crash-loop-no-detail` | CrashLoopBackOff with no exit code or reason in the pasted text. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) |
| `image-not-found` | The registry answered that the image or tag was not found. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-no-credentials` | The registry asked for credentials or rejected them. | [Pull an image from a private registry](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/), [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-denied` | The registry gives one answer for both a wrong name and a private image. | [Pull an image from a private registry](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/), [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-rate-limit` | Rate limit answers such as toomanyrequests or HTTP 429. | [Docker Hub usage and limits](https://docs.docker.com/docker-hub/usage/), [Pull an image from a private registry](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/) |
| `image-wrong-platform` | The image exists but not for the CPU type of the node. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-registry-unreachable` | DNS, timeout, refused connection or certificate errors during a pull. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-name-invalid` | InvalidImageName: the name cannot be parsed. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-never-pull` | ErrImageNeverPull: imagePullPolicy is Never. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `image-pull-secret-missing` | FailedToRetrieveImagePullSecret events. | [Pull an image from a private registry](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/) |
| `image-pull-no-detail` | ErrImagePull or ImagePullBackOff without the registry's answer. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `configmap-missing` | A ConfigMap used by an environment variable or volume was not found. | [ConfigMaps](https://kubernetes.io/docs/concepts/configuration/configmap/), [Configure a pod to use a ConfigMap](https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-configmap/) |
| `secret-missing` | A Secret used by an environment variable or volume was not found. | [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/) |
| `config-key-missing` | A named key was not found in an existing ConfigMap or Secret. | [Configure a pod to use a ConfigMap](https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-configmap/), [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/) |
| `liveness-failed` | Failed liveness checks, with or without a restart. | [Configure liveness, readiness and startup probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) |
| `readiness-failed` | Failed readiness checks on a container that is not ready. | [Configure liveness, readiness and startup probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) |
| `startup-failed` | Failed startup checks on a container that has not started. | [Configure liveness, readiness and startup probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) |
| `unschedulable-resources` | Insufficient CPU, memory or another resource, or too many pods on a node. | [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `unschedulable-taint` | Untolerated taints, in the old and new wording. | [Taints and tolerations](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/) |
| `unschedulable-node-affinity` | nodeSelector or node affinity matches no usable node. | [Assigning pods to nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/) |
| `unschedulable-pod-affinity` | Pod affinity, anti-affinity or topology spread rules. | [Assigning pods to nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/), [Pod topology spread constraints](https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/) |
| `unschedulable-volume` | Unbound or missing volume claims, or a volume tied to another zone or node. | [Persistent volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) |
| `unschedulable-host-port` | A hostPort clashes with another pod. | [Assigning pods to nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `init-failed` | An init container ended with an error or keeps restarting. | [Debug init containers](https://kubernetes.io/docs/tasks/debug/debug-application/debug-init-containers/) |
| `init-still-running` | An init container is still running. It may be waiting for something. | [Debug init containers](https://kubernetes.io/docs/tasks/debug/debug-application/debug-init-containers/) |
| `volume-mount-failed` | FailedMount and FailedAttachVolume events that are not about a missing ConfigMap or Secret. | [Volumes](https://kubernetes.io/docs/concepts/storage/volumes/), [Persistent volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) |
| `volume-multi-attach` | Multi-Attach errors for a volume that allows one node at a time. | [Persistent volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) |
| `evicted` | Evicted pods, with the resource that ran low. | [Node-pressure eviction](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/) |
| `run-as-non-root` | runAsNonRoot is set and the image runs as root or as a named user. | [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `pod-security-blocked` | Pod Security admission rejected the pod. | [Pod security standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/), [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `permission-denied-in-log` | Permission or read-only file system errors in the logs of a failing container. | [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `quota-exceeded` | A resource quota refused the pod. | [Resource quotas](https://kubernetes.io/docs/concepts/policy/resource-quotas/) |
| `pod-network-failed` | FailedCreatePodSandBox events. | [Network plugins](https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/network-plugins/) |
<!-- rules:end -->

## Sharing a report

"Copy masked report" on the page and `--share` on the command line replace likely passwords, tokens, IP addresses, private host names and private registry names with placeholders such as `[secret]` and `[host-1]`.

Masking works by pattern and **can miss things**. It keeps pod, container, namespace and image path names, because the report is hard to follow without them. Read the text before you post it. Without `--share`, the command line output quotes your input as it is.

## What is real and what is a stand-in

- podpaste has no server, no account and no connection to any outside service. Nothing in it is a stand-in for a real integration.
- The files in [`samples/`](samples) and all text in the tests are invented. The pod, image, host and registry names in them do not belong to anyone.
- The test text was written by hand to match the message formats in the Kubernetes source (versions 1.18, 1.24 and 1.31). It was not recorded from live clusters, and podpaste has not yet been checked against one.

## Limits

- It only knows what you paste. Events usually expire after about an hour, so an old failure may have left no trace.
- It explains failures of a pod. It does not check Services, Ingress, DNS, autoscaling or whether the application gives right answers.
- Log rules look for a few common English phrases. A log in another language or an unusual format will not match.
- Messages from storage, network and registry software differ between vendors. The rules cover common wording.
- Windows containers are not covered.
- Masking does not cover IPv6 addresses.
- The rules can be wrong. Run the suggested check before you change anything.

If podpaste gets something wrong, please open an issue with a masked sample.

## Similar tools

- [k8sgpt](https://github.com/k8sgpt-ai/k8sgpt) scans a live cluster with its own analyzers and explains what it finds in plain English.
- [Popeye](https://github.com/derailed/popeye) scans a live cluster for problems in its resources and settings.
- [podwhy](https://github.com/armandomurillodev-debug/podwhy) is a read-only Python tool that uses your kubeconfig to check failing pods in a live cluster. It gathers events, logs and related objects itself, so choose it if you want to check a cluster directly.

If you have access to the cluster, those can look things up that podpaste cannot. podpaste is for when you have only the text.

## Develop

Set up as in [Run it locally](#run-it-locally). The commands you will use:

| Command | What it does |
|---|---|
| `npm run check` | Checks the types |
| `npm run build` | Builds the command line file into `dist/` and the site into `_site/` |
| `npm test` | Runs every test. Run the build first, because some tests use the built files |
| `npm run dev` | Builds, then serves the page at http://localhost:4378 and the docs at http://localhost:4378/docs/ |
| `npm run docs` | Rewrites the docs pages and the rule table above from the code |

CI runs the first four on every pull request and every push to `main`.

### Project layout

| Path | What is in it |
|---|---|
| `src/engine/` | The engine: parser, rules, masking and text output. No page or terminal code. One dependency, the `yaml` parser |
| `src/engine/rules/` | The rules, grouped by kind of failure |
| `src/cli.ts` | The command line tool |
| `src/web/` | The web page |
| `test/` | Tests. `cases.ts` has a match and a near miss for every rule |
| `samples/` | Invented sample input, used by the page and the tests |
| `docs/` | The docs site, plain HTML. Generated by `npm run docs` |
| `scripts/` | Build, docs and sample generators |

The engine can be used on its own:

```ts
import { analyze } from './src/engine/index.ts';
const report = analyze(text);
```

## Contributing

Changes are welcome, and a new rule is the most useful kind. [CONTRIBUTING.md](CONTRIBUTING.md) explains the setup, the tests and how to add a rule.

## Licence

[MIT](LICENSE)
