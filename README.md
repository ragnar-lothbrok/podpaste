# podpaste

podpaste is a Kubernetes pod troubleshooting tool. Paste or pipe in `kubectl` output and it explains why the pod is failing: CrashLoopBackOff, OOMKilled, ImagePullBackOff, a pod stuck in Pending and more. It shows the exact lines behind each answer, and it never contacts a cluster.

It is for developers and operators who have the text but not the access, or not the time: output from a colleague, a ticket, a CI log, or a cluster you cannot reach from your laptop. It uses fixed rules, so the same text always gives the same answer, and nothing you paste leaves your machine.

- **Try it:** [open the page](https://ragnar-lothbrok.github.io/podpaste/) and load a sample, or paste your own text.
- **Docs:** [overview](https://ragnar-lothbrok.github.io/podpaste/docs/), [reference](https://ragnar-lothbrok.github.io/podpaste/docs/reference.html) for the command, the JSON report and the engine, and the [rule list](https://ragnar-lothbrok.github.io/podpaste/docs/rules.html). The same pages are in [`docs/`](docs).

**Contents:** [Features](#features) · [How to use it](#how-to-use-it) · [Architecture and design](#architecture-and-design) · [Run it locally](#run-it-locally) · [Options and exit codes](#options-and-exit-codes) · [What an answer looks like](#what-an-answer-looks-like) · [Rules](#rules) · [Sharing a report](#sharing-a-report) · [Limits](#limits) · [Develop](#develop) · [Contributing](#contributing)

![The recorder: a cause line, twelve warning lights and a tape of the crash, next to the pasted text](docs/screenshots/desktop-light.png)

## Features

- Reads `kubectl describe pod`, pod YAML or JSON, events, the pod list and container logs. It works out which is which, also when several are pasted together.
- Also reads what stands around the pod: Jobs, CronJobs, Deployments, StatefulSets, DaemonSets, ReplicaSets, Services, Ingresses, volume claims, autoscalers and nodes. So it explains a rollout that is stuck, a Service with no pods behind it, a claim that gets no volume, or a node that is not ready.
- 73 rules for the common failures: out-of-memory kills, exit codes, image pulls, missing ConfigMaps and Secrets, probes, init containers, scheduling, volumes, eviction, security settings, Jobs, rollouts, Services, nodes, Windows containers, refused logins, rejected certificates and common start-up errors in the logs of Python, Node.js, Java, Go, Ruby, PHP, .NET and Rust programs.
- When four or more pods are pasted, for example a whole namespace, a summary lists the failing pods first with one line each.
- Every answer quotes the lines it is based on, gives a confidence level with the reason, and names the next command to run.
- Links findings that belong together, when both are in the text: a stuck rollout to the image its pods cannot pull, a Service to its failing pods, a waiting pod to the volume claim behind it.
- Suggests a common fix where there is one. Anything that changes the cluster is marked, and nothing suggests deleting something.
- Says so when no rule matches, and lists what else to paste.
- Masks likely secrets, addresses, private hosts and registry names before you share a report, as plain text or as Markdown for a ticket.
- Three ways to use it: a web page that keeps everything in the browser, a one-file command line tool, and a TypeScript module.

## How to use it

You need one thing: text that `kubectl` printed, from you or from someone else.

### On the page

The page opens with a sample, so you can see what an answer looks like.

1. Open [the page](https://ragnar-lothbrok.github.io/podpaste/). There is nothing to install and no sign-in.
2. Paste the text into the box. It replaces the sample. You can also use "Open files" or drag files onto it. You can put several outputs one after another, in any order. To see how it works first, pick a file under "Load a sample".
3. Read the recorder. The cause line has the most likely cause. Twelve warning lights show which areas have a finding: red for a cause, amber for a clue. The tape shows the last run, the events and the state now. Click a light to go to its answer, or a mark on the tape or a line number to go to that line of your text.
4. Run the command under "To confirm" before you change anything. Open "Possible fix" when you are sure. Anything that changes the cluster is marked.
5. If you see "What to paste next", run those commands and paste their output below what you already have.
6. To ask someone for help, press "Share a masked report" and read the preview. Then copy it or save it as a file, as plain text or as Markdown.

### On the command line

You need Node.js 20 or newer. Download the tool, which is one file:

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

It is not on npm. To install it as a package from a clone, run `npm pack` there and then `npm install -g` with the file it makes.

#### A shorter command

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

### What to paste

| What you see | What to paste |
|---|---|
| `CrashLoopBackOff` or many restarts | `kubectl describe pod my-pod` and `kubectl logs my-pod --previous` |
| `ImagePullBackOff` or `ErrImagePull` | `kubectl describe pod my-pod`, while its events are still there |
| `Pending` | `kubectl describe pod my-pod` |
| `CreateContainerConfigError` or stuck in `ContainerCreating` | `kubectl describe pod my-pod`, or `kubectl get pod my-pod -o yaml` if the events are gone |
| `Init:Error` or `Init:CrashLoopBackOff` | `kubectl describe pod my-pod` and `kubectl logs my-pod -c my-init-container --previous` |
| A Deployment that does not finish | `kubectl describe deployment my-app`, and `kubectl describe pod` of one of its new pods |
| No pod appears at all | `kubectl get events`, which shows what the ReplicaSet or Job ran into |
| A Job that failed | `kubectl describe job my-job`, and `kubectl describe pod` of one of its pods |
| A CronJob that starts nothing | `kubectl describe cronjob my-cronjob` |
| A Service or an address that does not answer | `kubectl describe service my-app`, and `kubectl describe ingress my-app` if there is one |
| A volume claim that stays Pending | `kubectl describe pvc my-claim` |
| An autoscaler that does nothing | `kubectl describe hpa my-app` |
| Pods stuck on one node | `kubectl get nodes`, and `kubectl describe node` of that node |
| Many things at once | `kubectl get pods` and `kubectl get events` of the namespace |

Paste the `kubectl logs my-pod` line together with the log. That line tells podpaste which pod the log belongs to.

### When there is no answer

- **"No rule matched"** does not mean that the pod is fine. Paste more: the describe output and the log of the failed run help most.
- **Only a clue, such as an exit code:** the cause is in the log or in the events, and "What to paste next" says which one is missing.
- **The events are gone:** they usually expire after about an hour. Restarting the pod brings new ones, but it also removes the log of the failed run, so save that first.
- **The answer looks wrong:** please open an issue with a masked sample.

## Architecture and design

podpaste is one engine with two thin front ends. It has no server, no database and no account. Everything runs where you start it: in your browser tab or in your terminal.

### Architecture

![Your machine holds the browser tab and the terminal, each with its own copy of the engine. GitHub Pages only serves the files, once. The cluster is never contacted](docs/diagrams/architecture.svg)

Editable source: [`architecture.drawio`](docs/diagrams/architecture.drawio), which opens in draw.io.

The only network traffic is the download of the files from GitHub Pages. After that nothing is sent anywhere: the page has no code that makes a request, and its content security policy sets `connect-src 'none'`, so the browser would block one. The command line tool only reads files or standard input and writes to standard output.

| Part | What it does | Where the code is |
|---|---|---|
| Engine | Splits the text into parts, reads pods and other objects from it, runs the rules and builds the report. Also masks a report and renders it as text. No page or terminal code | `src/engine/` |
| Parser | Works out what each part of the text is (describe, YAML, JSON, events, pod list, other lists, logs) and builds one picture per pod | `src/engine/parse.ts` |
| Rules | 73 fixed rules. Each one checks the picture of a pod and returns matches with the lines they rest on | `src/engine/rules/` |
| Linking | Finds which findings explain each other, such as a stuck rollout and the pods behind it | `src/engine/relate.ts` |
| Masking | Replaces likely secrets, addresses, private hosts and registries in a finished report | `src/engine/mask.ts` |
| Text output | Turns a report into plain text or Markdown, with the pod summary | `src/engine/render.ts` |
| Web page | A text box and the answers next to it. Builds the answers with `textContent` only | `src/web/` |
| Command line tool | Reads files or standard input, prints text or JSON, sets the exit code | `src/cli.ts` |
| Build | Bundles the engine into `dist/podpaste.mjs` for the terminal and into `_site/app.js` for the page, and copies the docs into `_site/docs` | `scripts/build.mjs` |
| Docs site | Plain HTML pages and the JSON Schema of the report, generated from the rule definitions | `docs/`, `scripts/docs.ts`, `scripts/pages.ts` |
| Samples | Invented input for the page and the tests | `samples/`, `scripts/samples.ts` |
| GitHub Actions | On every pull request and every push to `main`: type check, build, tests. On `main` it also publishes `_site` to GitHub Pages | `.github/workflows/ci.yml` |

### Main flows

What happens to your text:

![Your text is split and read, the rules run, the report is built and shown. Masking is a separate step that also reads the whole text](docs/diagrams/text-to-answer.svg)

Editable source: [`text-to-answer.drawio`](docs/diagrams/text-to-answer.drawio), which opens in draw.io.

Paste text into the page and get an answer:

```mermaid
sequenceDiagram
  actor U as You
  participant P as Web page
  participant E as Engine
  U->>P: Paste kubectl output
  P->>E: analyze(text)
  E->>E: Split the text into parts
  E->>E: Read pods, events and logs
  E->>E: Run every rule on every pod
  E-->>P: Report with findings and line numbers
  P-->>U: Answers, each with its evidence
  U->>P: Share a masked report
  P->>E: maskReport(report, text)
  E-->>P: Masked report
  P-->>U: Preview to read before copying
```

Pipe output into the command line tool in a script:

```mermaid
sequenceDiagram
  actor S as Shell or script
  participant C as Command line tool
  participant E as Engine
  S->>C: Text on standard input, or file names
  C->>C: Read the options and the input
  C->>E: analyze(inputs)
  E-->>C: Report
  opt --share
    C->>E: maskReport(report, input)
    E-->>C: Masked report
  end
  alt --json
    C-->>S: Report as JSON
  else text
    C->>E: renderText(report)
    E-->>C: Plain text
    C-->>S: Text report
  end
  C-->>S: Exit code 0, 2 or 3
```

### Data model

There is no database. These are the structures the engine works with. The parser fills the left side, the rules read a pod, and the report on the right side is what comes out. The types are in `src/engine/types.ts` and `src/engine/context.ts`.

![The structures: Input becomes Parsed, which holds lines, detected parts and pods. Rules read a pod and give findings. The report holds the findings with their evidence, commands, fixes and links](docs/diagrams/data-model.svg)

Editable source: [`data-model.drawio`](docs/diagrams/data-model.drawio), which opens in draw.io.

- **Line numbers travel with the data.** Every value the parser reads keeps the lines it came from, as a span of two indexes into `lines`. A rule hands spans back, and the engine copies those input lines into `Evidence` unchanged.
- **Other objects are entries of their own.** A Job, a Deployment, a Service or a node uses the same structure as a pod, with `object` set, for example `job/nightly-report`, its events, and its status lines in `settings`. So the problems of two objects are never mixed. A finding about one has `object` in place of `pod`.
- **`ReportPod`** is one line of the summary: name, namespace, status, whether the pod is healthy now, how many findings name it and the title of the first.
- **Where state is kept:** in memory only. The page holds your text in the text box and the last report in a variable. It uses no cookies, no local storage and nothing in the address. Reloading the page clears it. The command line tool keeps nothing between runs.
- **What is read:** plain text. That is `kubectl describe` output, YAML and JSON objects, the events and pod tables, and log lines, in one paste or in several files.
- **What is written:** the report, as text or as JSON, to the page or to standard output. No file is written. The JSON form is described by [`docs/report.schema.json`](docs/report.schema.json), and a test checks real reports against it.

### Design decisions

- **Fixed rules, no model and no service.** The same text always gives the same answer, the tool works offline, and nothing you paste has to leave your machine.
- **One engine, two front ends.** The page and the command line tool are thin layers over the same module, so they cannot disagree.
- **Text in, never a cluster connection.** It reads what you paste, so it also works for output from a colleague, a ticket or a cluster you cannot reach. The price is that it only knows what is in the text.
- **Evidence is copied, not rewritten.** Each answer quotes the input lines with their numbers, so you can check it against your own text.
- **Cause or clue, with a confidence level.** A bare exit code or a Job that gave up narrows things down but does not explain a failure, and the report says so.
- **Rules match wording that Kubernetes itself prints.** The message formats were taken from the Kubernetes source, and every rule has a text that must match and a close one that must not.
- **Pasted names are checked before they go into a command.** Only plain Kubernetes names are used. Anything else becomes a placeholder, so pasted text cannot smuggle in a shell command.
- **The page builds its output with `textContent` only**, and its content security policy allows no network requests, so pasted text cannot become markup or be sent away.
- **Masking is a separate last step.** It runs on the finished report and needs the whole input, because a value may look private in one place only. It works by pattern and can miss things.
- **One runtime dependency, bundled in.** The `yaml` parser is built into the single file you download, so there is nothing to install.

## Requirements

- **The page:** a current browser. Nothing to install.
- **The command line tool:** Node.js 20 or newer. You do not need `kubectl` or cluster access on the machine that runs it.
- **Working on the code:** Node.js 24 and npm.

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
| `--markdown` | Prints the report as Markdown, for a ticket or a pull request |
| `--pod` and a name | Shows one pod only, with what explains its problem. `shop/web-1` names the namespace too |
| `--summary` | Prints one line per pod and leaves out the details of each finding |
| `--fail-on-cause` | Exits with code 3 when a likely cause was found |
| `--rules` | Lists the rules |
| `--version`, `-v` | Prints the version |
| `--help`, `-h` | Prints the help text |

| Exit code | Meaning |
|---|---|
| `0` | The text was read. **This is also the code when a problem was found**, and when no rule matched. |
| `2` | Nothing could be read: empty input, a missing file or an unknown option. |
| `3` | Only with `--fail-on-cause`: a likely cause was found. |

So without an option, a script cannot use the exit code to tell whether the pod has a problem. Two ways to do that:

```bash
kubectl describe pod my-pod | node podpaste.mjs --fail-on-cause
```

This exits with code 3 when at least one finding is a likely cause with high or medium confidence, and it is not about a pod that is running and ready now. Clues, such as a bare exit code or a stuck rollout, do not count, because they do not explain a failure on their own.

For any other test, look at `findings` in the JSON. With [jq](https://jqlang.org/), this succeeds only when there are no findings at all:

```bash
kubectl describe pod my-pod | node podpaste.mjs --json | jq -e '.findings | length == 0'
```

No findings, or exit code 0, does not prove that the pod is healthy, only that no rule matched. The fields of the JSON report are described in the [reference](https://ragnar-lothbrok.github.io/podpaste/docs/reference.html#report), and there is a [JSON Schema](docs/report.schema.json).

### Many pods at once

When the text names four or more pods, the report starts with a summary: pods with findings first, then pods that are not healthy and that no rule explains, and a count of the healthy ones. The details of each finding follow as usual. `--summary` prints only the summary, for any number of pods.

```bash
kubectl get pods -n shop | node podpaste.mjs --summary
```

```text
Pods: 6 named, 2 with findings, 0 not healthy and not explained, 4 healthy
  orders-58c7d9f4b6-zk2vd  CrashLoopBackOff  The container keeps stopping, but the text does not say why
  web-5d4f6c7b8-q9w2r      ImagePullBackOff  The image could not be pulled, but the text does not say why
```

The pod list alone rarely holds the cause. Paste `kubectl describe pod` of a failing pod to get it.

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
- `kubectl describe` of a Job, CronJob, Deployment, StatefulSet, DaemonSet, ReplicaSet, Service, Ingress, PersistentVolumeClaim, HorizontalPodAutoscaler or Node, and the same objects as YAML or JSON: a few settings, the conditions and the events
- `kubectl get service`, `kubectl get pvc`, `kubectl get nodes` and `kubectl get hpa`, for the status, the targets and the external address
- `kubectl rollout status`, for the lines that say a rollout is waiting or timed out
- container logs, for connection, login and certificate errors and common start-up errors of Python, Node.js, Java, Go, Ruby, PHP, .NET and Rust programs

The wording of some messages changed over time, and the tests cover both forms. Examples are `had taint` and `had untolerated taint`, `didn't match node selector` and `didn't match Pod's node affinity/selector`, and the events table of kubectl 1.13.

## Rules

<!-- rules:start -->
There are 73 rules.

| Rule | What it looks for | Kubernetes docs |
|---|---|---|
| `oom-killed` | Kubernetes reports the reason OOMKilled. | [Assign memory resources to containers and pods](https://kubernetes.io/docs/tasks/configure-pod-container/assign-memory-resource/), [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) |
| `exit-137` | Exit code 137 without the OOMKilled reason. | [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/), [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `exit-1` | Exit code 1, with the last error lines from the logs when they were pasted. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `exit-126` | Exit code 126 from a shell, usually a missing execute permission. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/), [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `exit-127` | Exit code 127 from a shell: wrong path, or a program missing from the image. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/) |
| `exit-139` | Exit code 139 (SIGSEGV). | [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/), [Debug running pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/) |
| `exit-143` | Exit code 143 (SIGTERM), a normal result of a shutdown request. | [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) |
| `exit-windows` | Large exit codes that Windows itself defines, such as 3221225477 (0xC0000005). | [Windows containers in Kubernetes](https://kubernetes.io/docs/concepts/windows/intro/), [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `exit-other` | Any other non-zero exit code. | [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
| `command-finished` | Exit code 0 with restarts: the command ends instead of staying in the foreground. | [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/), [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/) |
| `start-command-missing` | The runtime reports that the executable was not found. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `start-permission-denied` | The runtime reports "permission denied" for the start command. | [Define a command and arguments for a container](https://kubernetes.io/docs/tasks/inject-data-application/define-command-argument-container/), [Configure a security context](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/) |
| `exec-format-error` | "exec format error" in the logs or in a runtime message. | [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `dependency-unreachable` | Connection or name lookup errors in the logs of a failing container. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [DNS for services and pods](https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/), [Debug init containers](https://kubernetes.io/docs/tasks/debug/debug-application/debug-init-containers/) |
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
| `job-backoff-limit` | A Job that reached its backoff limit (BackoffLimitExceeded). | [Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `job-deadline-exceeded` | DeadlineExceeded on a Job, or on a pod with activeDeadlineSeconds. | [Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/), [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) |
| `cronjob-missed-runs` | Events that say a CronJob missed its start times or its starting deadline. | [CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/) |
| `cronjob-previous-still-running` | JobAlreadyActive events: concurrency policy Forbid and a run that has not finished. | [CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/), [Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/) |
| `cronjob-bad-schedule` | Events about an unparseable schedule or an unknown time zone. | [CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/) |
| `cronjob-suspended` | A CronJob whose Suspend setting is true. | [CronJob](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/) |
| `rollout-stuck` | A Deployment that passed its progress deadline (ProgressDeadlineExceeded). | [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `deployment-unavailable` | The condition MinimumReplicasUnavailable, or a rollout that is still waiting. | [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/) |
| `service-no-endpoints` | A Service whose Endpoints are empty. | [Debug services](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/), [Service](https://kubernetes.io/docs/concepts/services-networking/service/) |
| `service-load-balancer-pending` | A Service of type LoadBalancer without an external address. | [Service](https://kubernetes.io/docs/concepts/services-networking/service/) |
| `ingress-backend-missing` | An Ingress rule whose Service is missing or has no ready pods. | [Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/), [Debug services](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/) |
| `volume-claim-pending` | A PersistentVolumeClaim that stays Pending, with the reason when an event gives one. | [Persistent volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/), [Storage classes](https://kubernetes.io/docs/concepts/storage/storage-classes/) |
| `autoscaler-no-metrics` | A HorizontalPodAutoscaler with the condition ScalingActive False, or unknown targets. | [Horizontal pod autoscaling](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/), [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) |
| `autoscaler-at-maximum` | A HorizontalPodAutoscaler with the condition ScalingLimited and the reason TooManyReplicas. | [Horizontal pod autoscaling](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/) |
| `node-not-ready` | A node with the condition Ready False or Unknown, or the status NotReady. | [Node status](https://kubernetes.io/docs/reference/node/node-status/), [Troubleshooting clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/) |
| `node-under-pressure` | A node with MemoryPressure, DiskPressure or PIDPressure. | [Node-pressure eviction](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/), [Node status](https://kubernetes.io/docs/reference/node/node-status/) |
| `node-cordoned` | A node with SchedulingDisabled, which is what kubectl cordon and drain set. | [Node status](https://kubernetes.io/docs/reference/node/node-status/), [Taints and tolerations](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/) |
| `set-pods-missing` | A StatefulSet, DaemonSet or ReplicaSet with fewer running or ready pods than it wants. | [StatefulSets](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/), [DaemonSet](https://kubernetes.io/docs/concepts/workloads/controllers/daemonset/) |
| `windows-version-mismatch` | A Windows container that was built for another Windows version than the node runs. | [Windows containers in Kubernetes](https://kubernetes.io/docs/concepts/windows/intro/), [Assigning pods to nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/) |
| `log-code-missing` | Missing module, class or package errors from Python, Node.js, Java, Go, Ruby, PHP or .NET in the logs. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Images](https://kubernetes.io/docs/concepts/containers/images/) |
| `log-port-in-use` | "Address already in use" errors in the logs. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) |
| `log-runtime-out-of-memory` | Java, Node.js, Go or Python out-of-memory errors in the logs, without OOMKilled. | [Assign memory resources to containers and pods](https://kubernetes.io/docs/tasks/configure-pod-container/assign-memory-resource/), [Resource management for pods and containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/) |
| `log-login-refused` | Wrong user or password errors from PostgreSQL, MySQL, SQL Server, Oracle, MongoDB or Redis in the logs. | [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `log-certificate-rejected` | TLS errors in the logs: an unknown issuer, a self-signed or expired certificate, or the wrong name. | [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/), [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/) |
| `log-setting-missing` | Log lines that say a required environment variable is not set. | [Configure a pod to use a ConfigMap](https://kubernetes.io/docs/tasks/configure-pod-container/configure-pod-configmap/), [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/) |
| `log-unhandled-error` | A Go or Rust panic, a Python traceback or an uncaught Java, Node.js, Ruby, PHP or .NET exception in the logs. | [Debug pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/), [Determine the reason for pod failure](https://kubernetes.io/docs/tasks/debug/debug-application/determine-reason-pod-failure/) |
<!-- rules:end -->

## Sharing a report

"Share a masked report" on the page and `--share` on the command line replace likely passwords, tokens, IP addresses, private host names and private registry names with placeholders such as `[secret]` and `[host-1]`.

Masking works by pattern and **can miss things**. It keeps pod, container, namespace and image path names, because the report is hard to follow without them. Read the text before you post it. Without `--share`, the command line output quotes your input as it is.

## What is real and what is a stand-in

- podpaste has no server, no account and no connection to any outside service. Nothing in it is a stand-in for a real integration.
- The files in [`samples/`](samples) and all text in the tests are invented. The pod, image, host and registry names in them do not belong to anyone.
- The test text was written by hand to match the message formats in the Kubernetes source (versions 1.18, 1.24 and 1.31). It was not recorded from live clusters, and podpaste has not yet been checked against one.

## Limits

- It only knows what you paste. Events usually expire after about an hour, so an old failure may have left no trace.
- A log without its `kubectl logs my-pod` line is tied to a pod only when there is one pod to choose from, or one failing pod.
- It finds known problems in the text. It does not test a connection or a name lookup, and it does not know whether the application gives right answers.
- The YAML of an Ingress does not say whether its Services exist. Paste its describe output.
- For a Job that gave up, a stuck rollout or a Service without pods, the reason is in the pods. Paste one of them too, and the report links the two.
- Log rules look for common English error text of Python, Node.js, Java, Go, Ruby, PHP, .NET and Rust programs. A log in another language, another runtime or an unusual format will not match.
- Messages from storage, network and registry software differ between vendors. The rules cover common wording.
- Windows containers: a wrong Windows version and the most common system exit codes are covered. Problems inside Windows itself are not.
- The rules can be wrong. Run the suggested check before you change anything.

If podpaste gets something wrong, please open an issue with a masked sample.

## Decisions made for the owner to confirm

These were product choices made while building versions 0.2.0 and 0.3.0. Each took the cautious side and is easy to change.

| Choice | What was chosen | Why, and where to change it |
|---|---|---|
| Name of the exit code option | `--fail-on-cause` | Says what it does. It is off unless asked for, so existing scripts keep exit code 0. In `src/cli.ts`. |
| Exit code for a found cause | `3` | Code 1 is what Node.js uses when the tool itself crashes, and 2 already means nothing could be read. A script can tell all three apart. In `src/cli.ts`. |
| What counts as a found cause | Role "likely cause", confidence high or medium, and not about a pod that is running and ready now | Clues and low confidence would fail a pipeline on a guess. `hasLikelyCause` in `src/cli.ts`. |
| When the pod summary appears | From four named pods on, and always with `--summary` | One to three pods fit on a screen without it. `SUMMARY_FROM` in `src/engine/render.ts`. |
| What the summary replaces | Nothing. The details still follow, unless `--summary` is given | Hiding details by default could hide the answer. |
| A Job that gave up, and a stuck rollout | Shown as a clue, not a cause | The message only says that the pods failed, not why. |
| Rolling back a stuck rollout | Offered as a possible fix, marked as changing the cluster | It restores the old version but does not repair the new one. Remove the `fixes` entry of `rollout-stuck` in `src/engine/rules/workloads.ts` to drop it. |
| A suspended CronJob | Reported with medium confidence | The setting is certain, but it may be intended. |
| A volume claim that waits for its first pod | Shown as a clue that says this is normal | Many storage classes work like this, so calling it a fault would be wrong. |
| Version | 0.3.0 | New rules and options, nothing removed. In `package.json` and `src/engine/index.ts`. |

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
| `npm run shots` | Retakes the pictures in `docs/screenshots/` and the preview picture for shared links. Needs Chrome and a build |
| `npm run docs` | Rewrites the docs pages, the diagrams and the rule table above from the code |

CI runs the first three on every pull request and every push to `main`. The page tests open the built page in headless Chrome. They are skipped when Chrome is not installed; set `CHROME_PATH` if it is in an unusual place.

### Project layout

| Path | What is in it |
|---|---|
| `src/engine/` | The engine: parser, rules, masking and text output. No page or terminal code. One dependency, the `yaml` parser |
| `src/engine/objects.ts` | What is read from each kind of object that is not a pod |
| `src/engine/rules/` | The rules, grouped by kind of failure. `workloads.ts` has Jobs, CronJobs and rollouts, `objects.ts` Services, volume claims, autoscalers, nodes and sets, `logs.ts` the start-up errors found in logs |
| `src/cli.ts` | The command line tool |
| `src/web/` | The web page. `theme.css` has the colours, type and spacing for the page and the docs, `recorder.ts` decides what the lights and the tape show |
| `test/` | Tests. `cases.ts` has a match and a near miss for every rule |
| `samples/` | Invented sample input, used by the page and the tests |
| `docs/` | The docs site, plain HTML, and the diagrams in `docs/diagrams/`. Generated by `npm run docs` |
| `scripts/` | Build, docs, diagram, sample and screenshot generators |

The engine can be used on its own. `npm run build` also writes it to `dist/engine.mjs`, one file without dependencies:

```ts
import { analyze } from './src/engine/index.ts';
const report = analyze(text);
```

## Contributing

Changes are welcome, and a new rule is the most useful kind. [CONTRIBUTING.md](CONTRIBUTING.md) explains the setup, the tests and how to add a rule.

## Licence

[MIT](LICENSE)
