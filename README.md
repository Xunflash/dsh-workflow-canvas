<div align="center">

# DSH Workflow Canvas

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
  <img src="assets/hero-light.svg" alt="DSH Workflow Canvas" width="100%" />
</picture>

**A domain-neutral infinite canvas for visual multi-agent work on DeepSeek Harness.**

**English** &nbsp;|&nbsp; [简体中文](README.zh-CN.md)

[Website](https://xunflash.github.io/dsh-workflow-canvas/) · [Install in DSH](#install-in-dsh) · [Core Model](#core-model) · [Authoring](#authoring-workflows) · [Skill Packs](#skill-packs) · [Verification](#standalone-verification-and-development)

[![CI](https://img.shields.io/github/actions/workflow/status/Xunflash/dsh-workflow-canvas/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Xunflash/dsh-workflow-canvas?style=flat-square&logo=github&label=Release&color=d97706)](https://github.com/Xunflash/dsh-workflow-canvas/releases)
[![DSH Plugin](https://img.shields.io/badge/DeepSeek%20Harness-DSH%20Plugin-d97706?style=flat-square&labelColor=241c16)](https://github.com/topics/dsh-plugin)
[![Awesome DSH](https://img.shields.io/badge/Awesome-DSH%20Plugin-10b981?style=flat-square&labelColor=241c16)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)
[![Website](https://img.shields.io/badge/Website-Live-2563eb?style=flat-square&logo=githubpages&logoColor=white)](https://xunflash.github.io/dsh-workflow-canvas/)

<br>

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?style=flat-square&logo=nodedotjs&logoColor=white)](package.json)
[![Tests](https://img.shields.io/badge/Tests-869%20passing-16a34a?style=flat-square)](https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml)
[![Formal Verify](https://img.shields.io/badge/Formal%20Verify-317K%20states-0284c7?style=flat-square)](verification/check-canvas.mjs)
[![License](https://img.shields.io/github/license/Xunflash/dsh-workflow-canvas?style=flat-square&color=64748b)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Xunflash/dsh-workflow-canvas?style=flat-square&logo=github&color=eab308)](https://github.com/Xunflash/dsh-workflow-canvas/stargazers)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-10b981?style=flat-square)](CONTRIBUTING.md)

</div>

DSH Workflow Canvas (`dsh-workflow-canvas`) is a small infinite-canvas kernel for DeepSeek Harness. The kernel stays domain-neutral. Programming pipelines, media production, and any other workflow arrive as skill packs, not as new built-in node types.

The lead plans, selects packs and skills, and builds the graph. Connected children do the production and the discussion. Pack scripts declared as `executor: "skill-script"` run inside the workspace with a path check and a timeout. Graphdown and the Python DSL both compile to the same orchestration document, and that compile step does not execute the document.

## Highlights

- **Minimal kernel.** Six primitives and four edge roles. Domain cards, edges, roles, and templates stay in skill packs.
- **Two static DSLs.** Graphdown and the Python DSL both compile to `theater-orchestration` version 1. Neither compiler runs the source.
- **Skill packs.** A `canvas.json` manifest adds node types, edge types, roles, templates, scripts, and nested skills without changing the kernel.
- **Bounded, ordered execution.** The scheduler follows source order, holds a dependent until its producer has a real output, and repeats a graph only up to the declared loop cap.
- **Finite checks and a path jail.** Verification covers 29 graphs and 317,373 cases. Workspace tools reject paths outside the project. A pack script is still an ordinary child process, not an OS sandbox.

## Install in DSH

Install the published plugin:

```sh
dsh plugin --profile web add github:Xunflash/dsh-workflow-canvas
```

Install a local checkout while developing:

```sh
dsh plugin --profile web add /path/to/dsh-workflow-canvas
```

Confirm the host loaded it:

```sh
dsh --profile web --dump-config
```

The plugin entry is `id: ai-theater-canvas`. [`cordis.patch.yml`](cordis.patch.yml) registers that id.

Host compatibility identifiers stay unchanged. The package name is `@local/ai-theater-canvas`, the tool name is `theater_canvas`, the workspace store is `.ai-theater`, and published media is served at `/ai-theater/media/<id>`. [`package.json`](package.json) keeps the DSH host plugin version at `1.0.0`; the public release milestone is `v0.1.0`. After a host restart, the lead rebinds a project with the `claimProject` RPC (`index.js` dispatches it; `src/service/project-mutations.js` implements it). Host modules resolve lazily through `src/runtime/host-imports.js`: `DSH_ROOT`, standard Node resolution, then global host paths, with standalone fallbacks when the host is absent.

## Core Model

| Primitive | What it is |
| --- | --- |
| `record` | A text artifact. Agents and scripts write it. |
| `agent` | A connected child that produces or reviews work. |
| `lead` | The root planner. It is not an addable production node. |
| `team` | A discussion channel shared by the agents inside it. |
| `skill` | A mounted skill the lead or a child can read. |
| `folder` | A container. It can pass `when`, `lane`, and `light` to agents inside it. |

| Edge role | What it means |
| --- | --- |
| `source` | This round's input. Downstream waits for the producer. |
| `feedback` | The previous round of a bounded loop. Legal only when that loop is enabled. |
| `skill` | A skill mount. |
| `target` | The artifact an agent writes. |

A domain name such as `implements` or `style-ref` is a pack edge type. It still uses one of these four roles.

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

`compileGraphdownToOrchestration` (`src/canvas/graphdown-parser.js`) and `compilePythonToOrchestration` (`src/canvas/python-dsl-compiler.js`) produce a version-1 orchestration. They do not execute the source. The scheduler in `src/logic.js` and `src/workflow/` respects source order, holds a dependent until its producer has a real output, and repeats a graph only up to the declared loop cap. `feedback` edges are legal only when that loop is enabled.

`coding-workflow` stops at its `skill-script` checks. Only `media-studio` continues into workspace media publishing. Published media is sniffed and stored under `/ai-theater/media/<id>`. The sniff limit is 512 MB (`ARTIFACT_MEDIA_BYTES` in `src/service/media-publisher.js`).

## Authoring Workflows

### Graphdown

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

Frontmatter `packs` is a list of up to 16 pack ids. Custom type, edge, and role ids are lowercase kebab-case. `loop` is an integer from 1 to 99, and it cannot be combined with `review_loop`.

### Python DSL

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

## Skill Packs

Two reference packs ship in `packs/`:

| Pack | What it declares |
| --- | --- |
| `coding-workflow` | 4 node types, 3 edge types, 2 roles, 1 Graphdown template, and `scripts/run_checks.mjs` |
| `media-studio` | 13 node types, 5 edge types, 5 agent roles, 4 Graphdown templates, 9 scripts, and 6 nested skills |

Those node types are pack declarations. They are not kernel builtins.

`coding-workflow` node types are `spec-doc`, `code-change`, `check-suite`, and `review-report`. Its edges are `implements`, `verifies`, and `audits`, all with role `source`. Its roles are `code-architect` (`planner`) and `code-auditor` (`reviewer`). The template is `templates/feature-delivery.gd.md`. `check-suite` runs `scripts/run_checks.mjs`.

`media-studio` node types are `story-brief`, `series-bible`, `episode-plan`, `script-draft`, `director-pack`, `story-audit`, `approval-gate`, `preflight-check`, `style-guide`, `asset-frame`, `media-shot`, `media-audit`, and `episode-master`. Its edges are `story-bible-ref`, `identity-ref`, `style-ref`, `prev-frame`, and `long-take-continue`. Its roles are `showrunner`, `story-critic`, `script-writer`, `media-director`, and `media-auditor`. Templates are `video-storyboard`, `series-episode-pipeline`, `full-episode-multiscene`, and `image-benchmark-20`. Four node types bind a script: `preflight-check`, `asset-frame`, `media-shot`, and `episode-master`. The pack directory contains nine script files and six nested skills.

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

Script stdin is one JSON object `{ cwd, node, inputs }`. `node` carries `id`, `type`, `title`, `body`, `prompt`, `data`, and `media`. Stdout may end in a JSON object `{ ok, body, data, output, media }`. `timeoutSec` must be an integer from 5 to 1800; the default is 90 (`src/runtime/skill-script-executor.js`).

### Bundled agent skills

Five skills ship under `agent/*/SKILL.md`. The lead loads one with `get_skill` when the task needs it.

| Skill | Role |
| --- | --- |
| `theater-canvas` | Orchestrate the canvas with `theater_canvas`. The root plans and builds; connected children produce. |
| `workflow-builder` | Design a reusable workflow in Graphdown, the Python DSL, or theater-orchestration v1 JSON. |
| `graph-loop` | Build and supervise a bounded loop for code, HTML, analysis, and other iterative work. |
| `plan-interview` | Run a short pre-build interview with `ask_user_question` when a real design fork is still open. |
| `clear-expression` | Write requirements, progress, and results in plain concrete language. |

## Standalone Verification and Development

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
5. Repo hygiene, including the 2,048-byte `AGENTS.md` budget (`node scripts/check-repo-hygiene.mjs`)
6. Skill-mirror parity (`node scripts/check-skill-mirrors.mjs`)
7. Quality-tool tests (`node --test scripts/quality.test.mjs`)
8. Relative doc links and the private-path leak scan (`node scripts/check-doc-links.mjs`)

`npm run verify` is `node verification/check-canvas.mjs --strict --mutations`. A `PASS_WITHIN_BOUNDS` result covers 29 graphs and 317,373 cases in the finite models only. It is not a whole-system proof. `npm run smoke:canvas` is `node verification/canvas-service-smoke.mjs`.

The standalone suite is every `test/*.test.js` file except the two CI skips when `@deepseek-ai/dsh` is absent: `test/lead-boundary.test.js` loads the plugin entry, and `test/worker-image-tool.test.js` calls the host image helper. With that host installed, CI runs `npm test` instead.

## Repository Layout

| Path | What it holds |
| --- | --- |
| `index.js` | DSH plugin entry and RPC dispatch, including `claimProject`. |
| `src/service.js` | Theater service facade. Publishing, mutations, import/export, and the node runner live in `src/service/`. |
| `src/logic.js` | Re-exports graph, scheduling, and node-type helpers from `src/node-types.js` and `src/logic/`. |
| `src/node-types.js` | The six built-in node types and the five base agent roles. |
| `src/client/` | Browser client chunks. The loader still resolves `client.*.js` next to `src/client/index.js`. |
| `src/` | Canvas DSLs, logic, runtime, service modules, and workflow control. |
| `packs/` | Bundled skill packs (`coding-workflow`, `media-studio`). |
| `agent/` | The five bundled agent skills. |
| `templates/` | Reusable orchestration templates. |
| `verification/` | Bounded formal checks and the standalone canvas smoke test. |
| `test/` | The Node.js test suite. |

## Documentation

| Document | Read it for |
| --- | --- |
| [Simplified Chinese](README.zh-CN.md) | This page in Simplified Chinese |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Gates, module boundaries, and the pull-request checklist |
| [SECURITY.md](SECURITY.md) | Workspace jail, session isolation, scripts, and secrets |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Expected behavior for people working on this project |
| [CHANGELOG.md](CHANGELOG.md) | Kernel milestone and releases |
| [LICENSE](LICENSE) | MIT |

## License

MIT. See [LICENSE](LICENSE).
