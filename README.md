<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/src/resources/logo-light.svg">
    <img src="frontend/src/resources/logo-dark.svg" alt="Keelglass" height="56">
  </picture>
</h1>

**Clear, calm visibility into your Kubernetes infrastructure — on desktop and web.**

Keelglass is an independent Kubernetes UI distribution based on [Headlamp](https://headlamp.dev/) (Apache 2.0). The name pairs two nautical ideas: the **keel** (the structural backbone that gives a ship stability and direction) and **glass** (optical clarity into what is happening below deck). Kubernetes is the helmsman; **Keelglass gives you visibility into the ship.**

---

## Why Keelglass

Keelglass pairs Headlamp's battle-tested Kubernetes backend, watch engine, and plugin ecosystem with the **Magnesium** design system and a keyboard-first operational workflow:

- **Magnesium Light & Dark themes** — Architectural flat planes, crisp `1 px` hairlines, Space Grotesk + IBM Plex Sans typography, and WCAG AA contrast tuned for long operational sessions. Headlamp's default themes remain selectable at any time.
- **Five-section navigation frame** — A compact `224 px` cluster rail with five clear sections (**Overview**, **Map**, **Workloads**, **Network**, **System**) plus **All clusters**, text tabs, and zero accordion-sidebar clutter. Every Headlamp route and plugin entry stays reachable without changing URLs.
- **Signal-first Workloads view** — Unified workload health across Deployments, StatefulSets, DaemonSets, ReplicaSets, Jobs, CronJobs, JobSets, and LeaderWorkerSets. Starting workloads are distinguished from failed ones, owned ReplicaSets and Jobs are rolled up into their owners so each problem appears once, and tab counters surface failures and permission locks immediately.
- **Contextual side inspector** — Inspect any workload beside the list (docked at `>= 1280 px`, overlay below, full sheet under `600 px`) with live **Logs**, **YAML**, **Events**, and **Details**, plus full keyboard navigation (`Enter`, `↑`/`↓`, `i`/`F6`, `Esc`) and `Cmd+click` / middle-click to open full pages in a new tab.
- **Honest RBAC actions** — Restart, Scale, Delete, Edit YAML, and Rollback directly from the inspector with Headlamp's confirmation dialogs and cancel windows. When your credentials lack permission for an action, Keelglass shows the action disabled with the exact Kubernetes verb and resource required instead of silently hiding it.
- **Multi-cluster & plugin compatible** — Inspect workloads across multiple clusters simultaneously with cluster-isolated selection, while retaining compatibility with Headlamp plugins and standard kubeconfig/RBAC workflows.
- **Web and desktop** — Runs locally as an Electron desktop app against your kubeconfig or in-cluster as a web server.

---

## Quick start

### Preview builds (web image and macOS app)

To build the paired Keelglass web container and macOS desktop preview from source, see [distribution/README.md](./distribution/README.md):

```sh
bash distribution/build.sh web
bash distribution/build.sh desktop
```

### Run from source (development)

From the repository root (requires Node.js `>= 22.12`, npm `>= 11`, and Go):

```sh
# Start backend and frontend together
npm start
```

Or run them separately:

```sh
npm run backend:start
npm run frontend:start
```

Build the Magnesium theme plugin:

```sh
npm --prefix plugins/magnesium run build
```

For full contributor setup, test commands, and architecture notes, see [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/development/frontend.md](./docs/development/frontend.md).

---

## Access and permissions

Keelglass uses Kubernetes [Role-Based Access Control (RBAC)](https://kubernetes.io/docs/reference/access-authn-authz/rbac). What you can view and change depends strictly on the permissions granted to your cluster credentials. Where read permissions are partial (for example, Pods or DaemonSets returning `403 Forbidden`), Keelglass surfaces a consolidated notice and keeps readable workloads available.

---

## Upstream attribution & license

Keelglass is an independent distribution built on [Headlamp](https://headlamp.dev/), released under the [Apache 2.0](./LICENSE) license (see [NOTICE](./NOTICE) for third-party attribution). Each Keelglass release records its upstream Headlamp baseline separately and preserves Headlamp's plugin contracts, Kubernetes configuration compatibility, license, and attribution notices.
