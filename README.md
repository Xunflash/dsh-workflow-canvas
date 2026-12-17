# DSH Workflow Canvas

[![CI](https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-DSH-111827)](https://github.com/Xunflash/dsh-workflow-canvas)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >=22](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](package.json)

DSH Workflow Canvas (`dsh-workflow-canvas`) is a small infinite-canvas kernel for DeepSeek Harness (DSH) visual multi-agent work. The kernel stays domain-neutral. Programming pipelines, media production, and anything else you want to orchestrate arrive as skill packs, not as new built-in node types.

The public release milestone is `v0.1.0`. [`package.json`](package.json) keeps the DSH host plugin version at `1.0.0`.

The built-in graph has six primitives:

| Primitive | Role |
| --- | --- |
| `record` | A text artifact. Agents and scripts write it. |
| `agent` | A connected child that produces or reviews work. |
| `lead` | The root planner. It is not an addable production node. |
| `team` | A discussion channel shared by the agents inside it. |
| `skill` | A mounted skill the lead or a child can read. |
| `folder` | A container. It can pass `when`, `lane`, and `light` to agents inside it. |

Edges use four roles: `source` (this round's input), `feedback` (the previous round of a bounded loop), `skill` (a skill mount), and `target` (the artifact an agent writes). A domain name such as `implements` or `style-ref` is a pack edge type that still uses one of those four roles.

The lead plans, selects packs and skills, and builds the graph. Connected children do the production and the discussion. Pack scripts declared as `executor: "skill-script"` run inside the workspace with a path check and a timeout. Graphdown and the Python DSL both compile to the same orchestration document, and that compile step does not execute the document.

## 概述

DSH Workflow Canvas（`dsh-workflow-canvas`）是一个尽量小的无限画布内核，用来把多个智能体的分工画成一张可执行的图。内核只内置六种与具体行业无关的节点：`record`、`agent`、`lead`、`team`、`skill`、`folder`。连线只有四种角色：`source`、`feedback`、`skill`、`target`。编程、媒体制作等领域里的节点、边、角色和模板，都放在技能包里声明，不写进内核。

主智能体负责读材料、选择技能包、建图和连线。真正写结果的是连上的子智能体，以及技能包里的 `skill-script`。Graphdown 和 Python DSL 都会静态编译成同一份编排；编译本身不会执行文档里的代码。循环有明确的轮数上限，下游会等待上游的真实输出。

## Architecture

```mermaid
flowchart LR
  Lead["Lead planning"] --> Author["Graphdown / Python DSL"]
  Author --> Loop["Scheduler and bounded graph loop"]
  Loop --> Packs["Skill packs"]
  Packs --> Coding["coding-workflow"]
  Packs --> Media["media-studio"]
  Coding --> Checks["skill-script checks"]
  Media --> Script["skill-script"]
  Script --> Publish["Workspace media publishing"]
```

`compileGraphdownToOrchestration` and `compilePythonToOrchestration` produce a version-1 orchestration. The scheduler in `logic.js` and `src/workflow/` respects source order, holds a dependent until its producer has a real output, and repeats a graph only up to the declared loop cap. `feedback` edges are legal only when that loop is enabled.

Two reference packs ship in `packs/`:

- `coding-workflow` declares 4 node types (spec, change, check, and review), 3 edge types, 2 roles, 1 Graphdown template, and `scripts/run_checks.mjs`.
- `media-studio` declares 13 node types, 5 edge types, 5 agent roles, and 4 Graphdown templates in `packs/media-studio/canvas.json`, plus 9 pack scripts and 6 nested skills. Those node types are pack declarations. They are not kernel builtins.

Published media is sniffed and stored under `/ai-theater/media/<id>`. The sniff limit is 512 MB (`ARTIFACT_MEDIA_BYTES` in `src/service/media-publisher.js`).

## Quickstart

### Standalone verification and development

You need Node.js 22 or newer. These commands do not need a DSH host. `npm ci` installs dev dependencies from the lockfile.

```sh
npm ci
npm run check:quality
npm run verify
npm run smoke:canvas
```

`npm run check:quality` runs eight gates, in order:

1. ESLint (`node scripts/quality-lint.mjs`)
2. Source-comment ban for JavaScript, CSS, and HTML (`node scripts/quality-comments.mjs`)
3. Unused locals (`node scripts/quality-lint.mjs --unused-locals`)
4. Import cycles and layer boundaries (`node scripts/check-import-cycles.mjs`)
5. Repo hygiene, including the `AGENTS.md` size budget (`node scripts/check-repo-hygiene.mjs`)
6. Skill-mirror parity (`node scripts/check-skill-mirrors.mjs`)
7. Quality-tool tests (`node --test scripts/quality.test.mjs`)
8. Relative doc links and the private-path leak scan (`node scripts/check-doc-links.mjs`)

`npm run verify` is `node verification/check-canvas.mjs --strict --mutations`. A `PASS_WITHIN_BOUNDS` result covers the finite models only. `npm run smoke:canvas` is `node verification/canvas-service-smoke.mjs`.

The standalone suite is every `test/*.test.js` file except the two CI skips when `@deepseek-ai/dsh` is absent: `test/lead-boundary.test.js` loads the plugin entry, and `test/worker-image-tool.test.js` calls the host image helper. With that host installed, CI runs `npm test` instead.

### DSH host integration

The package ships as `@local/ai-theater-canvas` for a DeepSeek Harness (DSH) host (`@deepseek-ai/dsh`). Host compatibility identifiers stay unchanged: the package name `@local/ai-theater-canvas`, the tool name `theater_canvas`, the workspace store `.ai-theater`, and the media route `/ai-theater/media/<id>`. [`cordis.patch.yml`](cordis.patch.yml) registers the plugin. Host modules resolve lazily through `src/runtime/host-imports.js`: `DSH_ROOT`, standard Node resolution, then global host paths, with standalone fallbacks when the host is absent. After a host restart, the lead rebinds a project with the `claimProject` RPC (`index.js` dispatches it; `src/service/project-mutations.js` implements it).

### A Graphdown workflow

This uses the bundled coding pack. `loop: 2` is what makes the `feedback` edge legal. `check-suite` runs `run_checks.mjs` because the pack declares `executor: "skill-script"`.

```text
---
canvas: Feature Delivery
packs: [coding-workflow]
loop: 2
auto_run: false
---

## graph
brief:record "Task Brief"
brief -> architect:code-architect "Architect" => spec:spec-doc "Implementation Spec"
spec --implements--> builder:developer "Builder" => impl:code-change "Code Change"
impl --verifies--> checks:check-suite "Check Suite"
[spec, impl, checks] --audits--> auditor:code-auditor "Auditor" => report:review-report "Review Report"
report -.feedback.-> builder
```

Frontmatter `packs` is a list of pack ids. Custom type, edge, and role ids are lowercase kebab-case. `loop` is an integer from 1 to 99, and it cannot be combined with `review_loop`.

### A Python DSL workflow

The same graph compiles through `compilePythonToOrchestration` (`compile_python` / `export_python`). The compiler does not execute the script. Pack type ids are not callable: pass them as `type=` on `artifact` or `input_node`. `feedback()` is legal only inside `with loop(...)`.

```python
with canvas("Feature Delivery", packs=["coding-workflow"], auto_run=False):
    brief = input_node("Task Brief", id="brief", frozen=True, body="Ship the requested change.")
    with loop(max_rounds=2):
        spec = planner(
            "Architect",
            id="architect",
            role="code-architect",
            inputs=[brief],
            output=artifact("Implementation Spec", id="spec", type="spec-doc"),
        )
        impl = developer(
            "Builder",
            id="builder",
            inputs=[typed(spec, "implements"), feedback("report")],
            output=artifact("Code Change", id="impl", type="code-change"),
        )
        checks = artifact(
            "Check Suite",
            id="checks",
            type="check-suite",
            inputs=[typed(impl, "verifies")],
        )
        reviewer(
            "Auditor",
            id="auditor",
            role="code-auditor",
            inputs=[typed(spec, "audits"), typed(impl, "audits"), typed(checks, "audits")],
            output=artifact("Review Report", id="report", type="review-report"),
        )
```

## Bundled agent skills

Five skills ship under `agent/*/SKILL.md`. The lead loads one with `get_skill` when the task needs it.

| Skill | Role |
| --- | --- |
| `theater-canvas` | Orchestrate the canvas with `theater_canvas`. The root plans and builds; connected children produce. |
| `workflow-builder` | Design a reusable workflow in Graphdown, the Python DSL, or theater-orchestration v1 JSON. |
| `graph-loop` | Build and supervise a bounded loop for code, HTML, analysis, and other iterative work. |
| `plan-interview` | Run a short pre-build interview with `ask_user_question` when a real design fork is still open. |
| `clear-expression` | Write requirements, progress, and results in plain concrete language. |

## Skill packs

A pack is a directory with `canvas.json`:

```json
{
  "kind": "theater-skill-pack",
  "version": 1,
  "id": "coding-workflow",
  "nodeTypes": [],
  "edgeTypes": [],
  "agentRoles": [],
  "templates": []
}
```

`discoverSkillPacks` in `src/canvas/skill-packs.js` reads three places, in order: `<workspace>/.agents/skills/*/canvas.json`, `<workspace>/packs/*/canvas.json`, and the bundled `packs/*/canvas.json`. The first id wins. At most 40 packs are loaded, and each manifest must be at most 256 KB.

| Manifest field | What it adds |
| --- | --- |
| `nodeTypes` | Cards, config fields, and an optional `skill-script` executor. Ids cannot reuse the six kernel primitives. |
| `edgeTypes` | A label, color, and pattern whose `role` is `source`, `feedback`, `skill`, or `target`. |
| `agentRoles` | A label and tool list based on `writer`, `planner`, `reviewer`, `runner`, or `developer`. Tools cannot exceed that base role. |
| `templates` | A file ending in `.orchestration.json`, `.gd.md`, `.graphdown`, or `.py`, stored inside the pack. |

`scripts/` is not a manifest array. The loader lists non-symlink files there, and a `skill-script` node can name only one of those files. `skills/<name>/SKILL.md` becomes a nested skill id the lead can read with `get_skill`. A pack-level `SKILL.md` is optional.

Script stdin is JSON `{ node, inputs, data, cwd }`. Stdout may be a final JSON object `{ ok, body, data, output, media }`. `timeoutSec` must be an integer from 5 to 1800; the default is 90.

## Repository layout

| Path | What it holds |
| --- | --- |
| `index.js` | DSH plugin entry and RPC dispatch, including `claimProject`. |
| `service.js` | Theater service facade. Publishing, mutations, import/export, and the node runner live in `src/service/`. |
| `logic.js` | Re-exports graph, scheduling, and node-type helpers from `node-types.js` and `src/logic/`. |
| `node-types.js` | The six built-in node types and the five base agent roles. |
| `src/` | Canvas DSLs, logic, runtime, service modules, and workflow control. |
| `packs/` | Bundled skill packs (`coding-workflow`, `media-studio`). |
| `agent/` | The five bundled agent skills. |
| `templates/` | Reusable orchestration templates. |
| `verification/` | Bounded formal checks and the standalone canvas smoke test. |
| `test/` | The Node.js test suite. |

## Documentation

| Document | Read it for |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Gates, module boundaries, and the pull-request checklist |
| [SECURITY.md](SECURITY.md) | Workspace jail, session isolation, scripts, and secrets |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Expected behavior for people working on this project |
| [CHANGELOG.md](CHANGELOG.md) | Kernel milestone and releases |
| [LICENSE](LICENSE) | MIT |

## License

MIT. See [LICENSE](LICENSE).
