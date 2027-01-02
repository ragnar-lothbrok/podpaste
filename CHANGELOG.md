# Changelog

What changed in each version. podpaste is not on npm, so a version is a state of the `main` branch and of the page.

## 0.3.0

- Reads StatefulSets, DaemonSets, ReplicaSets, Services, Ingresses, PersistentVolumeClaims, HorizontalPodAutoscalers and Nodes, from describe output, YAML and JSON. The `kubectl get` tables of services, claims, nodes and autoscalers are read too.
- New rules: a Service with no ready pods or no external address, an Ingress that points to nothing, a claim without a volume, an autoscaler without metrics or at its maximum, a node that is not ready, full or closed, and sets with missing pods.
- New log rules: a refused login, a rejected certificate and a missing setting. Start-up errors of Ruby, PHP, .NET and Rust programs are recognised.
- Windows containers: a wrong Windows version and the common system exit codes.
- A failed name lookup gets its own explanation, with a difference between an unknown name and a name server that does not answer.
- Findings that belong together are linked: a stuck rollout, a Job that gave up, a set with missing pods or a Service without pods points to what is wrong with its pods, and a waiting pod or a refused connection points to the claim or the Service behind it.
- `--markdown` prints the report for a ticket, and `--pod NAME` shows one pod only. On the page the masked report can be saved as a file or taken as Markdown.
- The engine is also built as one file without dependencies, with types, so the npm package is ready. It is not published.
- New look for the page and the docs, with a light and a dark version and a recorder panel: a cause line, twelve warning lights and a tape of the crash.

## 0.2.0

- Reads Jobs, CronJobs, Deployments and ReplicaSet events, with rules for a Job that gave up, a CronJob that starts nothing and a rollout that is stuck.
- Start-up errors of Python, Node.js, Java and Go programs in the logs.
- A summary with one line per pod, `--summary` and `--fail-on-cause`.
- The docs site, the JSON Schema of the report, and draw.io diagrams.

## 0.1.0

- First version: the page, the command line tool and the engine, with rules for exit codes, image pulls, configuration, probes, scheduling, volumes, network and security settings.
