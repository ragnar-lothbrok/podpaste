// The hand-written text of the docs pages. scripts/docs.ts turns it into docs/*.html. Run: npm run docs

export const index = (ruleCount: number) => `<h1>Why is this pod failing?</h1>
<p class="lead">podpaste reads <code>kubectl</code> output that you paste or pipe in, and explains why a Kubernetes pod is failing. It shows the exact lines behind each answer and never contacts a cluster.</p>
<p><a href="../">Open the tool in your browser</a>, <a href="#run-locally">run it locally</a>, or read on.</p>

<h2>Who it is for</h2>
<ul>
  <li>Developers who got a wall of <code>kubectl describe</code> output and want to know which part matters.</li>
  <li>People helping a colleague from a ticket, a chat message or a CI log, with no access to the cluster.</li>
  <li>Teams that may not send cluster details to an outside service. Nothing leaves the browser tab or the terminal.</li>
</ul>

<h2>What it does</h2>
<ul class="cards">
  <li><strong>Reads what you have</strong><span>describe output, pod YAML or JSON, events, the pod list and container logs, alone or pasted together. Also the Jobs, Deployments, Services, volume claims, autoscalers and nodes around the pod.</span></li>
  <li><strong>Shows its evidence</strong><span>Every answer quotes the input lines it rests on, with line numbers.</span></li>
  <li><strong>Says how sure it is</strong><span>Each answer has a confidence level and the reason. Exit code 137 alone is not called an out-of-memory kill.</span></li>
  <li><strong>Gives the next step</strong><span>A command to confirm the answer, and a common fix where there is one. Anything that changes the cluster is marked.</span></li>
  <li><strong>Same text, same answer</strong><span>${ruleCount} fixed rules, each linked to the Kubernetes documentation. See the <a href="rules.html">rule list</a>.</span></li>
  <li><strong>Copes with a whole namespace</strong><span>From four pods on, a summary lists the failing pods first, with one line each, and counts the healthy ones.</span></li>
  <li><strong>Masks before sharing</strong><span>Likely secrets, addresses, private hosts and registries are replaced before you copy a report. Masking can miss things.</span></li>
</ul>

<h2>An example</h2>
<p>Given the output of <code>kubectl describe pod</code> for a pod in <code>CrashLoopBackOff</code>, an answer looks like this (shortened):</p>
<pre><code>1. The liveness probe is failing, so Kubernetes restarts the container
   pod api-6d5f9c7b8-m2xkq, container app
   Likely cause. Confidence: high. An event says the container was stopped for a failed liveness probe.

   Kubernetes stopped the container because its liveness probe failed too many times in a row.
   The answer was HTTP 404, so the server is up but the probe path is wrong.

   Evidence:
   line 25 |       Exit Code:    137
   line 52 |   Warning  Unhealthy  8s (x3 over 28s)   kubelet, node-a    Liveness probe failed: HTTP probe failed with statuscode: 404
   line 53 |   Normal   Killing    8s                 kubelet, node-a    Container app failed liveness probe, will be restarted

   To confirm:
   $ kubectl logs api-6d5f9c7b8-m2xkq -n shop -c app
     Shows whether the server started and on which port.</code></pre>

<h2>How the parts fit</h2>
<p><img class="diagram" src="diagrams/architecture.svg" width="1120" height="680" alt="Your machine holds the browser tab and the terminal, each with its own copy of the engine. GitHub Pages only serves the files, once. The cluster is never contacted."></p>
<ol class="flow">
  <li><strong>Your text</strong>Pasted into the page, piped into the command, or given as files.</li>
  <li><strong>Parser</strong>Works out what each part is and builds one picture per pod.</li>
  <li><strong>Rules</strong>Each rule checks that picture and returns matches with line numbers.</li>
  <li><strong>Report</strong>Causes first, then clues, with commands and fixes.</li>
  <li><strong>Output</strong>The web page, terminal text or JSON. Masked if you ask.</li>
</ol>
<p>Steps 2 to 4 are one TypeScript module, the engine, with no page or terminal code in it. The web page and the command line tool are thin layers over it, so they always agree. The <a href="reference.html">reference</a> covers the command, the report format and the engine. The README has the <a href="https://github.com/ragnar-lothbrok/podpaste#architecture-and-design">architecture diagram, the data model and the design decisions</a>.</p>

<h2>Three ways to use it</h2>
<h3>In the browser</h3>
<p><a href="../">The page</a> answers as you paste. It has samples to try, and it loads nothing from other sites.</p>
<h3>On the command line</h3>
<p>One file, which needs Node.js 20 or newer:</p>
<pre><code>curl -fsSLO https://ragnar-lothbrok.github.io/podpaste/podpaste.mjs
kubectl describe pod my-pod | node podpaste.mjs</code></pre>
<h3>In your own code</h3>
<p>Call <code>analyze(text)</code> from the engine and use the report object. See the <a href="reference.html#engine">engine section</a>.</p>

<h2 id="run-locally">Run it locally</h2>
<p>These steps take you from a fresh clone to the page and the command running on your own machine. You need <strong>git</strong> and <strong>Node.js 24</strong>, which comes with npm. You do not need <code>kubectl</code>, a cluster, a database or an account, and there is nothing to configure or sign in to.</p>
<ol class="steps">
  <li><strong>Get the code.</strong>
<pre><code>git clone https://github.com/ragnar-lothbrok/podpaste.git
cd podpaste</code></pre></li>
  <li><strong>Install what the build needs.</strong>
<pre><code>npm ci</code></pre>
  You should see a line that starts with <code>added</code> and no errors.</li>
  <li><strong>Build it.</strong>
<pre><code>npm run build</code></pre>
  It finishes without errors and creates <code>dist/podpaste.mjs</code>, the command line tool, and the folder <code>_site</code>, the web page with these docs.</li>
  <li><strong>Run the command on a sample.</strong>
<pre><code>node dist/podpaste.mjs samples/oom-killed.txt</code></pre>
  The first answer should be <code>1. Container was killed for running out of memory</code>.</li>
  <li><strong>Start the page.</strong>
<pre><code>npm run dev</code></pre>
  It prints <code>http://localhost:4378</code> and keeps running. Open that address, pick a file under "Load a sample", and the answers appear. These docs are at <code>http://localhost:4378/docs/</code>. If the port is taken, choose another one:
<pre><code>PORT=4380 npm run dev</code></pre></li>
</ol>
<h3>Run the tests</h3>
<p>In another terminal, or after you stop the page:</p>
<pre><code>npm test</code></pre>
<p>The summary at the end should say <code>fail 0</code>. Run the build first, because some tests use the built files. To check the types as well, as CI does:</p>
<pre><code>npm run check</code></pre>
<h3>Stop it</h3>
<p>Press <kbd>Ctrl</kbd>+<kbd>C</kbd> in the terminal where <code>npm run dev</code> is running. Nothing else keeps running, and podpaste stores no data, so there is nothing to clean up.</p>

<h2>What it does not do</h2>
<ul>
  <li>It only knows what you paste. Events usually expire after about an hour.</li>
  <li>It looks for known problems. It does not check whether the application gives right answers, and it cannot test a network connection or a name lookup.</li>
  <li>Log rules look for common English error text of Python, Node.js, Java, Go, Ruby, PHP, .NET and Rust programs. Other languages and formats will not match.</li>
  <li>The test text was written by hand from the message formats in the Kubernetes source (1.18, 1.24 and 1.31), not recorded from live clusters.</li>
</ul>
<p>If you can reach the cluster, a tool that queries it directly can look up things that podpaste cannot.</p>`;

export const reference = `<h1>Reference</h1>
<p class="lead">The command line tool, the JSON report and the engine module. There is no server and no HTTP API: everything runs where you start it.</p>

<h2 id="input">Input</h2>
<div class="scroll"><table>
  <thead><tr><th>Shown as</th><th>What it is</th><th>What is read from it</th></tr></thead>
  <tbody>
    <tr><td><code>describe</code></td><td><code>kubectl describe pod</code></td><td>Status, containers, states, exit codes, probes, memory limit and events.</td></tr>
    <tr><td><code>describe</code></td><td><code>kubectl describe</code> of a Job, CronJob, Deployment, StatefulSet, DaemonSet, ReplicaSet, Service, Ingress, PersistentVolumeClaim, HorizontalPodAutoscaler or Node</td><td>A few status lines, such as the backoff limit, the replica counts or the endpoints, the conditions that report a problem, and the events. Other kinds of object: only their events.</td></tr>
    <tr><td><code>yaml</code>, <code>json</code></td><td><code>kubectl get pod -o yaml</code> or <code>-o json</code>, also lists and Event objects</td><td>The same, plus status messages that describe leaves out. The kinds in the row above are read for their settings and conditions, except an Ingress, whose YAML does not say whether its Services exist. Other kinds are skipped and named.</td></tr>
    <tr><td><code>events</code></td><td><code>kubectl get events</code>, or the Events part of a describe</td><td>Reason, message and the pod or other object each event belongs to.</td></tr>
    <tr><td><code>pod table</code></td><td><code>kubectl get pods</code></td><td>The STATUS column.</td></tr>
    <tr><td><code>object table</code></td><td><code>kubectl get</code> of services, pvc, nodes or hpa</td><td>The type and external address, the status, or the targets.</td></tr>
    <tr><td><code>logs</code></td><td>Anything else</td><td>Searched for connection, login and certificate errors and for common start-up errors of Python, Node.js, Java, Go, Ruby, PHP, .NET and Rust programs. A pasted <code>kubectl logs my-pod -c name</code> line ties the log to that pod and container.</td></tr>
  </tbody>
</table></div>
<p>Several outputs can be pasted together in any order, with shell prompts and code fences in between. Terminal colours and Windows line ends are removed first.</p>

<h2 id="cli">Command line</h2>
<pre><code>kubectl describe pod my-pod | node podpaste.mjs
node podpaste.mjs [options] [file ...]</code></pre>
<p>With no file, or with <code>-</code> as the file, it reads standard input.</p>
<div class="scroll"><table>
  <thead><tr><th>Option</th><th>What it does</th></tr></thead>
  <tbody>
    <tr><td><code>--share</code></td><td>Masks likely secrets, IP addresses, private host names and registry names in the output. Masking can miss things.</td></tr>
    <tr><td><code>--json</code></td><td>Prints the report as JSON instead of text.</td></tr>
    <tr><td><code>--markdown</code></td><td>Prints the report as Markdown, for a ticket or a pull request. Your text stays inside code blocks, so it cannot add links or formatting.</td></tr>
    <tr><td><code>--pod NAME</code></td><td>Shows one pod only, with what explains its problem. Use <code>shop/web-1</code> when two namespaces have a pod of that name.</td></tr>
    <tr><td><code>--summary</code></td><td>Prints one line per pod and leaves out the details of each finding. Useful when a whole namespace was pasted.</td></tr>
    <tr><td><code>--fail-on-cause</code></td><td>Exits with code 3 when a likely cause was found. See the exit codes below.</td></tr>
    <tr><td><code>--rules</code></td><td>Lists the rule ids with one line each.</td></tr>
    <tr><td><code>--version</code>, <code>-v</code></td><td>Prints the version.</td></tr>
    <tr><td><code>--help</code>, <code>-h</code></td><td>Prints the help text.</td></tr>
  </tbody>
</table></div>
<div class="scroll"><table>
  <thead><tr><th>Exit code</th><th>Meaning</th></tr></thead>
  <tbody>
    <tr><td><code>0</code></td><td>The text was read. This is also the code when a problem was found, and when no rule matched.</td></tr>
    <tr><td><code>2</code></td><td>Nothing could be read: empty input, a missing file, an unknown option, or a pod for <code>--pod</code> that is not in the text.</td></tr>
    <tr><td><code>3</code></td><td>Only with <code>--fail-on-cause</code>: at least one finding is a likely cause with high or medium confidence, and it is not about a pod that is running and ready now. Clues, such as a bare exit code or a stuck rollout, do not count.</td></tr>
  </tbody>
</table></div>
<p>Without <code>--fail-on-cause</code> the exit code never says whether a problem was found, so a script should pass that option or read <code>findings</code> from the JSON. Code 0 does not prove that the pod is healthy, only that no rule found a likely cause. Colour is used only on a terminal, and not when the <code>NO_COLOR</code> environment variable is set.</p>

<h2 id="report">The JSON report</h2>
<p>This is what <code>--json</code> prints and what <code>analyze()</code> returns. A <a href="report.schema.json">JSON Schema</a> is available, and a test keeps it in step with the code.</p>
<div class="scroll"><table>
  <thead><tr><th>Field</th><th>Type</th><th>Meaning</th></tr></thead>
  <tbody>
    <tr><td><code>tool</code>, <code>version</code></td><td>string</td><td>Always <code>podpaste</code>, and the version that made the report.</td></tr>
    <tr><td><code>detected</code></td><td>array</td><td>What each part of the input was read as: <code>kind</code>, <code>source</code> (file name, <code>stdin</code> or <code>input</code>), <code>from</code> and <code>to</code> line, and sometimes a <code>note</code>.</td></tr>
    <tr><td><code>pods</code></td><td>array</td><td>Each named pod: <code>name</code>, <code>namespace</code>, <code>status</code>, <code>healthyNow</code> (running and ready, or completed), the number of <code>findings</code> that name it and <code>top</code>, the title of the first one.</td></tr>
    <tr><td><code>findings</code></td><td>array</td><td>The answers. Causes come before clues, and higher confidence first.</td></tr>
    <tr><td><code>askFor</code></td><td>array</td><td>Commands whose output would help, when no clear cause was found.</td></tr>
    <tr><td><code>notes</code></td><td>array of string</td><td>Remarks about the whole report, such as the masking notice.</td></tr>
  </tbody>
</table></div>
<h3>A finding</h3>
<div class="scroll"><table>
  <thead><tr><th>Field</th><th>Type</th><th>Meaning</th></tr></thead>
  <tbody>
    <tr><td><code>rule</code></td><td>string</td><td>The id of the rule, as in the <a href="rules.html">rule list</a>.</td></tr>
    <tr><td><code>title</code></td><td>string</td><td>One sentence that says what is wrong.</td></tr>
    <tr><td><code>role</code></td><td><code>cause</code> or <code>clue</code></td><td>A clue, such as a bare exit code, narrows things down but does not explain the failure alone.</td></tr>
    <tr><td><code>pod</code>, <code>namespace</code>, <code>container</code></td><td>string, optional</td><td>Where it applies, when the text says so.</td></tr>
    <tr><td><code>object</code></td><td>string, optional</td><td>Set in place of <code>pod</code> when the finding is about something other than a pod, such as a Job, a Deployment or a ReplicaSet, for example <code>job/nightly-report</code>.</td></tr>
    <tr><td><code>explanation</code></td><td>string</td><td>What it means and what usually causes it.</td></tr>
    <tr><td><code>confidence</code></td><td>object</td><td><code>level</code> is <code>high</code>, <code>medium</code> or <code>low</code>. <code>reason</code> says why.</td></tr>
    <tr><td><code>evidence</code></td><td>array</td><td>The input lines it rests on: <code>source</code>, <code>line</code> (counted from 1) and <code>text</code>, copied as it is.</td></tr>
    <tr><td><code>next</code></td><td>array</td><td>Commands to confirm: <code>run</code>, <code>why</code> and <code>changesCluster</code>.</td></tr>
    <tr><td><code>fixes</code></td><td>array</td><td>Possible fixes: <code>kind</code> (<code>yaml</code> or <code>command</code>), <code>body</code>, <code>why</code> and <code>changesCluster</code>.</td></tr>
    <tr><td><code>explainedBy</code></td><td>array, optional</td><td>Other findings in the same report that most likely explain this one: <code>rule</code>, <code>title</code> and <code>pod</code> or <code>object</code>. For example, a stuck rollout is explained by the image its new pods cannot pull.</td></tr>
    <tr><td><code>docs</code></td><td>array</td><td>Documentation links: <code>label</code> and <code>url</code>.</td></tr>
  </tbody>
</table></div>
<p class="note">Names from your text are put into suggested commands only when they are plain Kubernetes names. Anything else becomes a placeholder such as <code>&lt;pod&gt;</code>, so a pasted name cannot smuggle in a shell command.</p>
<h3>Example</h3>
<p>The report for the sample <code>missing-secret-key.txt</code>:</p>
<!-- example:start -->
<!-- example:end -->

<h2 id="engine">The engine module</h2>
<p>The engine is in <code>src/engine</code> of the repository. It is not published as a package, so copy or bundle it. It has one dependency, the <code>yaml</code> parser, and runs in a browser or in Node.js. Node.js 24 can import the TypeScript files directly:</p>
<pre><code>import { analyze, maskReport, renderText } from './src/engine/index.ts';

const report = analyze(text);
console.log(renderText(maskReport(report, text)));</code></pre>
<div class="scroll"><table>
  <thead><tr><th>Export</th><th>What it does</th></tr></thead>
  <tbody>
    <tr><td><code>analyze(input, rules?)</code></td><td>Takes a string, or a list of <code>{ name, text }</code> for several files, and returns a report. It has no side effects. Pass your own rule list to replace the built-in one.</td></tr>
    <tr><td><code>maskReport(report, input)</code></td><td>Returns a copy of the report with likely private values replaced. It needs the full input, because a value may look private in one place only.</td></tr>
    <tr><td><code>renderText(report, paint?)</code></td><td>Returns the report as plain text. <code>paint</code> can add terminal colours.</td></tr>
    <tr><td><code>renderText(report, paint, { summaryOnly: true })</code></td><td>The same, with one line per pod and no details.</td></tr>
    <tr><td><code>renderMarkdown(report)</code></td><td>Returns the report as Markdown. Pasted text stays inside code blocks.</td></tr>
    <tr><td><code>onlyPod(report, name)</code></td><td>The part of the report about one pod, with what explains it. <code>undefined</code> when the text has no such pod. <code>name</code> can be <code>shop/web-1</code>.</td></tr>
    <tr><td><code>place(finding)</code></td><td>What a finding is about, for example <code>pod web-1, container app</code>.</td></tr>
    <tr><td><code>podSummary(report)</code></td><td>Returns one row per named pod: pods with findings first, then pods that are not healthy and not explained, then healthy ones. The page and the text output both use it.</td></tr>
    <tr><td><code>isAbout(finding, pod)</code></td><td>Says whether a finding belongs to an entry of <code>pods</code>. It compares the name and the namespace.</td></tr>
    <tr><td><code>SUMMARY_FROM</code></td><td>The number of pods, 4, from which the summary is shown without being asked for.</td></tr>
    <tr><td><code>Masker</code></td><td>The class behind <code>maskReport</code>. <code>new Masker(input).mask(text)</code> masks any text the same way.</td></tr>
    <tr><td><code>parse(inputs)</code></td><td>The first step alone: the lines, what was detected, and one object per pod.</td></tr>
    <tr><td><code>rules</code></td><td>The built-in rules. Each has <code>id</code>, <code>title</code>, <code>about</code>, <code>docs</code> and a <code>check</code> function.</td></tr>
    <tr><td><code>NAME</code>, <code>VERSION</code></td><td>The tool name and version.</td></tr>
  </tbody>
</table></div>
<p>To add a rule, see <a href="https://github.com/ragnar-lothbrok/podpaste/blob/main/CONTRIBUTING.md">CONTRIBUTING.md</a>.</p>

<h2 id="masking">Masking</h2>
<p>Masking replaces values with placeholders and keeps the same placeholder for the same value, so the report stays readable.</p>
<div class="scroll"><table>
  <thead><tr><th>Replaced with</th><th>What</th></tr></thead>
  <tbody>
    <tr><td><code>[secret]</code></td><td>Values of keys such as password, token and api key, login details inside addresses, bearer tokens, private keys, and common token shapes.</td></tr>
    <tr><td><code>[host-1]</code></td><td>Private registry hosts, node names, hosts in addresses, and names ending in <code>.internal</code>, <code>.local</code>, <code>.svc</code> and similar.</td></tr>
    <tr><td><code>[ip-1]</code></td><td>IPv4 addresses, except <code>127.0.0.1</code> and <code>0.0.0.0</code>.</td></tr>
  </tbody>
</table></div>
<p>Kept as they are: pod, container, namespace and image path names, well-known public registries, Kubernetes label names, and image digests. IPv6 addresses are not masked. Masking works by pattern and can miss things, so read a report before you post it.</p>`;

