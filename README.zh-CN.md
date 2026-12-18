<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
    <img src="assets/hero-light.svg" alt="DSH Workflow Canvas" width="100%" />
  </picture>

  <p><strong>给 DeepSeek Harness 加上一块可视化多智能体协作画布。</strong></p>

  <p>
    <a href="README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
  </p>

  <p>
    <a href="https://xunflash.github.io/dsh-workflow-canvas/">项目官网</a> &nbsp;·&nbsp;
    <a href="#安装">快速安装</a> &nbsp;·&nbsp;
    <a href="#工作原理">工作原理</a> &nbsp;·&nbsp;
    <a href="#用代码编写工作流">Python DSL</a> &nbsp;·&nbsp;
    <a href="#技能包扩展">技能包</a>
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

**DSH Workflow Canvas** 为 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) 提供一块无限可视化工作流画布，让多个 AI 智能体像真正的协作流水线一样运转，而不是全部挤在一条混乱的聊天记录里。

你只需提出需求，**主规划智能体（Lead）**会自动规划好流程图，连上的**子智能体**和**自动化脚本**则严格按依赖顺序依次执行、审查并在发现问题时自动回环返修，把最终结果直接写回画布卡片。

- **可视化多智能体编排** — 在无限画布上一目了然地查看每个智能体、产出卡片、团队频道与上下游依赖。
- **自动依赖调度与循环返修** — 下游严格等待上游真实产出；审查不通过时沿反馈线自动触发下一轮修改，并受限于你声明的轮数上限。
- **支持代码定义画布** — 首选更易读的 **Python DSL**（`with canvas(...)`、`with loop(...)`）编写与导出工作流，也可选用自创的极简图设计语言 **Graphdown** 作为紧凑扩展；两者均纯静态编译，不执行不可信代码。
- **插件式技能包扩展** — 画布内核始终保持精简，编程流水线、视频/短剧制作、调研分析等行业场景都通过 `canvas.json` 技能包按需接入。

## 安装

直接从 GitHub 安装到你的 DeepSeek Harness Profile：

```sh
dsh plugin --profile web add github:Xunflash/dsh-workflow-canvas
```

检查插件是否生效（输出中应包含 `id: dsh-workflow-canvas`）：

```sh
dsh --profile web --dump-config
```

本地源码调试安装：

```sh
dsh plugin --profile web add /path/to/dsh-workflow-canvas
```

## 工作原理

画布内核刻意只保留 **6 种节点** 和 **4 种连线**：

| 节点类型 | 作用 |
| --- | --- |
| `record` | 文本或媒体产物卡片，由子智能体或脚本写回结果。 |
| `agent` | 具备独立角色权限（`writer` / `planner` / `reviewer` / `runner` / `developer`）的执行子智能体。 |
| `lead` | 主规划智能体，负责拆解任务、挑选技能与建图，不越界替代子智能体干活。 |
| `team` | 组内智能体共享的持久讨论频道。 |
| `skill` | 挂载的 `SKILL.md` 指南，仅对连上的智能体生效。 |
| `folder` | 阶段分组容器，可统一给组内节点设置条件（`when`）、通道（`lane`）等属性。 |

| 连线角色 | 含义 |
| --- | --- |
| `source` | 上游输入依赖：上游未产出真实内容前，下游自动等待。 |
| `target` | 产物写回目标：指定智能体完成后把结果写入哪张卡片。 |
| `feedback` | 审查反馈回边：在声明了轮数上限的循环中，把上一轮审查意见传回执行者。 |
| `skill` | 技能挂载线：把技能卡片接到主智能体或子智能体上。 |

## 用代码编写工作流

任何画布都可以直接用直观的 **Python DSL** 编写并纯静态编译成可执行流程图（编译阶段不执行脚本代码）：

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
<summary>可选扩展：Graphdown（极简图设计语言）</summary>

如果你偏好更紧凑的纯文本图描述语法，也可以选用可选扩展 **Graphdown**，它会静态编译为完全一致的编排图：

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

## 技能包扩展

所有业务专属的卡片、角色、脚本与模板都放在 `packs/` 中，内置两套开箱即用的参考技能包：

- **`packs/coding-workflow`** — 软件工程交付闭环（`设计稿 → 编码实现 → 自动自检 → 独立审查` 并支持自动返修）。
- **`packs/media-studio`** — 多场次媒体与短剧制作管线（`剧本 → 分镜展开 → 镜头生成 → 视觉质检 → 1080p 成片合成`）。

你也可以直接在工作区的 `<workspace>/packs/<pack-id>/` 或 `<workspace>/.agents/skills/<pack-id>/` 中放入一份 `canvas.json` 来扩展自己的领域工作流：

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

## 本地开发与验证

需要 **Node.js 22+**，静态检查、有界验证与独立测试均无需安装 DSH 宿主：

```sh
npm ci
npm run check:quality
npm run verify
npm test
```

更多架构细节、质量门禁与提 PR 规范请见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全隔离与漏洞上报请见 [SECURITY.md](SECURITY.md)。

## 开源协议

MIT © [DSH Workflow Canvas Contributors](LICENSE)
