<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
    <img src="assets/hero-light.svg" alt="DSH Workflow Canvas" width="100%" />
  </picture>

  <p><strong>Turn DeepSeek Harness into a visual multi-agent workflow studio.</strong></p>

  <p>
    <strong>English</strong> &nbsp;|&nbsp; <a href="README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="https://xunflash.github.io/dsh-workflow-canvas/">Website</a> &nbsp;·&nbsp;
    <a href="#install">Install</a> &nbsp;·&nbsp;
    <a href="#how-it-works">How It Works</a> &nbsp;·&nbsp;
    <a href="#write-workflows-as-code">Python DSL</a> &nbsp;·&nbsp;
    <a href="#skill-packs">Skill Packs</a>
  </p>

  <p>
    <a href="https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Xunflash/dsh-workflow-canvas/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI" /></a>
    <a href="https://github.com/Xunflash/dsh-workflow-canvas/releases"><img src="https://img.shields.io/github/v/release/Xunflash/dsh-workflow-canvas?style=flat-square&logo=github&label=Release&color=4f46e5" alt="Release" /></a>
    <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/DeepSeek%20Harness-DSH%20Plugin-4f46e5?style=flat-square&labelColor=18181b" alt="DSH Plugin" /></a>
    <a href="https://github.com/awesome-dsh-plugin/awesome-dsh-plugin"><img src="https://img.shields.io/badge/Awesome-DSH%20Plugin-10b981?style=flat-square&labelColor=18181b" alt="Awesome DSH Plugin" /></a>
    <a href="https://xunflash.github.io/dsh-workflow-canvas/"><img src="https://img.shields.io/badge/Website-Live-06b6d4?style=flat-square&logo=githubpages&logoColor=white" alt="Website" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/Xunflash/dsh-workflow-canvas?style=flat-square&color=52525b" alt="License: MIT" /></a>
  </p>
</div>

---

**DSH Workflow Canvas** adds an infinite visual canvas to [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) so multiple AI agents can collaborate like a real production pipeline instead of a single noisy chat thread.

You describe a goal, the **lead** agent lays out the graph, and connected **child agents** + **scripts** run automatically in dependency order — reviewing, looping back on issues, and writing outputs directly onto canvas cards.

- **Visual multi-agent orchestration** — see every agent, artifact, team channel, and dependency at a glance on an infinite canvas.
- **Automatic dependency & review loops** — downstream nodes wait for real upstream outputs; review failures loop back automatically up to your declared round limit.
- **Workflows as code** — author or export any canvas with a clean **Python DSL** (`with canvas(...)`, `with loop(...)`), plus optional **Graphdown** notation for ultra-compact graph definitions. Both compile statically without executing untrusted code.
- **Plug-in Skill Packs** — keep the canvas clean and add domain workflows (coding pipelines, video production, research, etc.) via simple `canvas.json` packs.

## Install

Install directly into your DeepSeek Harness profile from GitHub:

```sh
dsh plugin --profile web add github:Xunflash/dsh-workflow-canvas
```

Verify the plugin is loaded (`id: dsh-workflow-canvas` appears in the output):

```sh
dsh --profile web --dump-config
```

To develop from a local clone:

```sh
dsh plugin --profile web add /path/to/dsh-workflow-canvas
```

## How It Works

The canvas kernel stays minimal with **6 node primitives** and **4 wire roles**:

| Node | What it does |
| --- | --- |
| `record` | A text or media artifact card written by an agent or script. |
| `agent` | A connected child agent with a scoped role (`writer`, `planner`, `reviewer`, `runner`, `developer`). |
| `lead` | The root planner that selects skills and builds the graph without doing child production itself. |
| `team` | A shared discussion channel for agents grouped inside it. |
| `skill` | A mounted `SKILL.md` guide attached only to connected agents. |
| `folder` | A visual group that passes conditions (`when`), scheduling lanes (`lane`), and model hints to its children. |

| Wire Role | Meaning |
| --- | --- |
| `source` | Input dependency — downstream waits until upstream finishes. |
| `target` | Output writeback — the card an agent owns and writes to. |
| `feedback` | Review back-edge — returns prior-round feedback inside a bounded loop. |
| `skill` | Mounts a skill card onto the lead or a child agent. |

## Write Workflows as Code

Any canvas graph can be written in a familiar **Python DSL** and compiled statically onto the canvas (no code execution during compilation):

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

<details>
<summary>Optional extension: Graphdown (minimalist graph notation)</summary>

Prefer an ultra-compact text shorthand? Graphdown compiles to the exact same orchestration graph:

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

</details>

## Skill Packs

Domain workflows live in `packs/` instead of bloating the core canvas. Two reference packs are included:

- **`packs/coding-workflow`** — end-to-end engineering delivery (`Spec → Builder → Automated Checks → Auditor` with a bounded feedback loop).
- **`packs/media-studio`** — multi-scene media & short-drama production (`Script → Storyboard Expansion → Shots → Visual QA → 1080p Master`).

Create your own pack by adding a `canvas.json` under `<workspace>/packs/<your-pack>/` or `<workspace>/.agents/skills/<your-pack>/`:

```json
{
  "kind": "theater-skill-pack",
  "version": 1,
  "id": "my-workflow",
  "nodeTypes": [],
  "edgeTypes": [],
  "agentRoles": [],
  "templates": []
}
```

## Development

Requires **Node.js 22+**. Standalone checks and tests run without installing DSH:

```sh
npm ci
npm run check:quality
npm run verify
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for architecture details, quality gates, and PR guidelines, and [SECURITY.md](SECURITY.md) for workspace isolation and security reporting.

## License

MIT © [DSH Workflow Canvas Contributors](LICENSE)
