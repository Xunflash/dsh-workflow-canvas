<div align="center">

# DSH 工作流画布

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
  <img src="assets/hero-light.svg" alt="DSH Workflow Canvas" width="100%" />
</picture>

**DeepSeek Harness 上的领域无关无限画布，用来编排可视化多智能体工作。**

[English](README.md) &nbsp;|&nbsp; **简体中文**

[网站](https://xunflash.github.io/dsh-workflow-canvas/) · [在 DSH 中安装](#在-dsh-中安装) · [核心模型](#核心模型) · [编写工作流](#编写工作流) · [技能包](#技能包) · [验证](#独立验证与开发)

[![CI](https://img.shields.io/github/actions/workflow/status/Xunflash/dsh-workflow-canvas/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI)](https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Xunflash/dsh-workflow-canvas?style=flat-square&logo=github&label=Release&color=d97706)](https://github.com/Xunflash/dsh-workflow-canvas/releases)
[![DSH 插件](https://img.shields.io/badge/DeepSeek%20Harness-DSH%20Plugin-d97706?style=flat-square&labelColor=241c16)](https://github.com/topics/dsh-plugin)
[![Awesome DSH](https://img.shields.io/badge/Awesome-DSH%20Plugin-10b981?style=flat-square&labelColor=241c16)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)
[![网站](https://img.shields.io/badge/Website-Live-2563eb?style=flat-square&logo=githubpages&logoColor=white)](https://xunflash.github.io/dsh-workflow-canvas/)

<br>

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?style=flat-square&logo=nodedotjs&logoColor=white)](package.json)
[![测试](https://img.shields.io/badge/Tests-869%20passing-16a34a?style=flat-square)](https://github.com/Xunflash/dsh-workflow-canvas/actions/workflows/ci.yml)
[![形式化验证](https://img.shields.io/badge/Formal%20Verify-317K%20states-0284c7?style=flat-square)](verification/check-canvas.mjs)
[![许可证](https://img.shields.io/github/license/Xunflash/dsh-workflow-canvas?style=flat-square&color=64748b)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Xunflash/dsh-workflow-canvas?style=flat-square&logo=github&color=eab308)](https://github.com/Xunflash/dsh-workflow-canvas/stargazers)
[![欢迎 PR](https://img.shields.io/badge/PRs-welcome-10b981?style=flat-square)](CONTRIBUTING.md)

</div>

DSH 工作流画布（`dsh-workflow-canvas`）是 DeepSeek Harness 上的一个尽量小的无限画布内核。内核本身不绑定具体行业。编程流水线、媒体制作，以及其他要编排的工作，都作为技能包接入，而不是再往内核里加节点类型。

主智能体负责规划、选择技能包和技能，并建好图。真正生产和讨论的是连上的子智能体。声明为 `executor: "skill-script"` 的包脚本在工作区里运行，带路径检查和超时。Graphdown 和 Python DSL 都会编译成同一份编排文档，编译这一步不会执行文档里的代码。

## 特点

- **小内核。** 只有六种原语和四种边角色。领域卡片、边、角色和模板都放在技能包里。
- **两种静态 DSL。** Graphdown 和 Python DSL 都编译成 `theater-orchestration` 第 1 版。两个编译器都不执行源码。
- **技能包扩展。** 一份 `canvas.json` 就能增加节点类型、边类型、角色、模板、脚本和嵌套技能，不用改内核。
- **有上限、按依赖执行。** 调度器遵守 `source` 顺序。上游没有真实输出时，下游一直等待。循环也不会超过声明的轮数。
- **有限检查和工作区路径隔离。** 验证覆盖 29 张图、317,373 个用例。工作区工具拒绝跑出项目目录。包脚本仍是普通子进程，不是操作系统沙箱。

## 在 DSH 中安装

安装已发布的插件：

```sh
dsh plugin --profile web add github:Xunflash/dsh-workflow-canvas
```

本地开发时，安装一份检出目录：

```sh
dsh plugin --profile web add /path/to/dsh-workflow-canvas
```

确认宿主已经加载：

```sh
dsh --profile web --dump-config
```

插件条目是 `id: ai-theater-canvas`。[`cordis.patch.yml`](cordis.patch.yml) 注册这个 id。

下面这些宿主兼容标识保持不变：包名 `@local/ai-theater-canvas`，工具名 `theater_canvas`，工作区存储 `.ai-theater`，已发布媒体的地址 `/ai-theater/media/<id>`。[`package.json`](package.json) 里的宿主插件版本仍是 `1.0.0`，公开发布里程碑是 `v0.1.0`。宿主重启后，主智能体用 `claimProject` 重新绑定项目会话（`index.js` 负责分发，`src/service/project-mutations.js` 负责实现）。宿主模块经 `src/runtime/host-imports.js` 延迟解析：先看 `DSH_ROOT`，再走 Node 标准解析，然后是全局宿主路径；没有宿主时使用独立运行的回退。

## 核心模型

| 原语 | 是什么 |
| --- | --- |
| `record` | 文本产物。智能体和脚本写它。 |
| `agent` | 连上的子智能体，负责生产或审查。 |
| `lead` | 根规划者。它不是可添加的生产节点。 |
| `team` | 讨论通道，里面的智能体共用它。 |
| `skill` | 挂载的技能，主智能体或子智能体可以读取。 |
| `folder` | 容器。可以把 `when`、`lane` 和 `light` 传给里面的智能体。 |

| 边角色 | 含义 |
| --- | --- |
| `source` | 本轮输入。下游等待生产者。 |
| `feedback` | 有界循环的上一轮结果。只有启用该循环时才合法。 |
| `skill` | 技能挂载。 |
| `target` | 智能体写入的产物。 |

`implements`、`style-ref` 这类领域名字是技能包里的边类型。它们仍然使用上面四种角色之一。

## 架构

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

`compileGraphdownToOrchestration`（`src/canvas/graphdown-parser.js`）和 `compilePythonToOrchestration`（`src/canvas/python-dsl-compiler.js`）生成第 1 版编排，不执行源码。`src/logic.js` 和 `src/workflow/` 里的调度器遵守 `source` 顺序，生产者没有真实输出时下游保持等待，并且只把图重复到声明的循环上限。只有启用了该循环，`feedback` 边才合法。

`coding-workflow` 停在自己的 `skill-script` 检查。只有 `media-studio` 会继续走到工作区媒体发布。发布的媒体经嗅探后存放在 `/ai-theater/media/<id>`。嗅探上限是 512 MB（`src/service/media-publisher.js` 里的 `ARTIFACT_MEDIA_BYTES`）。

## 编写工作流

### Graphdown

下面用的是内置编程包。`loop: 2` 让 `feedback` 边变得合法。`check-suite` 会运行 `run_checks.mjs`，因为这个包把它声明成了 `executor: "skill-script"`。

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

前言里的 `packs` 是最多 16 个包 id 的列表。自定义类型、边和角色 id 使用小写 kebab-case。`loop` 是 1 到 99 的整数，不能和 `review_loop` 同时使用。

### Python DSL

同一张图通过 `compilePythonToOrchestration`（`compile_python` / `export_python`）编译。编译器不执行这段脚本。包里的类型 id 不能当函数调用，要写在 `artifact` 或 `input_node` 的 `type=` 上。`feedback()` 只有写在 `with loop(...)` 里面才合法。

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

## 技能包

`packs/` 里带了两份参考包：

| 包 | 声明了什么 |
| --- | --- |
| `coding-workflow` | 4 种节点、3 种边、2 个角色、1 份 Graphdown 模板，以及 `scripts/run_checks.mjs` |
| `media-studio` | 13 种节点、5 种边、5 个智能体角色、4 份 Graphdown 模板、9 个脚本、6 个嵌套技能 |

这些节点类型是包声明，不是内核内置类型。

`coding-workflow` 的节点类型是 `spec-doc`、`code-change`、`check-suite` 和 `review-report`。边是 `implements`、`verifies` 和 `audits`，角色都是 `source`。智能体角色是 `code-architect`（基础角色 `planner`）和 `code-auditor`（基础角色 `reviewer`）。模板是 `templates/feature-delivery.gd.md`。`check-suite` 运行 `scripts/run_checks.mjs`。

`media-studio` 的节点类型是 `story-brief`、`series-bible`、`episode-plan`、`script-draft`、`director-pack`、`story-audit`、`approval-gate`、`preflight-check`、`style-guide`、`asset-frame`、`media-shot`、`media-audit` 和 `episode-master`。边是 `story-bible-ref`、`identity-ref`、`style-ref`、`prev-frame` 和 `long-take-continue`。角色是 `showrunner`、`story-critic`、`script-writer`、`media-director` 和 `media-auditor`。模板是 `video-storyboard`、`series-episode-pipeline`、`full-episode-multiscene` 和 `image-benchmark-20`。其中四种节点绑定了脚本：`preflight-check`、`asset-frame`、`media-shot` 和 `episode-master`。包目录里一共有九个脚本文件和六个嵌套技能。

一个技能包就是带 `canvas.json` 的目录：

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

`src/canvas/skill-packs.js` 里的 `discoverSkillPacks` 按这个顺序读三个位置：`<workspace>/.agents/skills/*/canvas.json`、`<workspace>/packs/*/canvas.json`，以及内置的 `packs/*/canvas.json`。同一个 id 以先读到的为准。最多加载 40 个包，每份清单不超过 256 KB。

| 清单字段 | 增加什么 |
| --- | --- |
| `nodeTypes` | 卡片、配置字段，以及可选的 `skill-script` 执行器。id 不能占用六种内核原语。 |
| `edgeTypes` | 标签、颜色和线型。`role` 必须是 `source`、`feedback`、`skill` 或 `target`。 |
| `agentRoles` | 基于 `writer`、`planner`、`reviewer`、`runner` 或 `developer` 的标签和工具列表。工具不能超出该基础角色。 |
| `templates` | 放在包内、以 `.orchestration.json`、`.gd.md`、`.graphdown` 或 `.py` 结尾的文件。 |

`scripts/` 不是清单里的数组。加载器列出其中的非符号链接文件，`skill-script` 节点只能点名其中一个。`skills/<name>/SKILL.md` 会变成主智能体可以用 `get_skill` 读取的嵌套技能 id。包根目录的 `SKILL.md` 可有可无。

脚本的标准输入是一个 JSON 对象 `{ cwd, node, inputs }`。`node` 带有 `id`、`type`、`title`、`body`、`prompt`、`data` 和 `media`。标准输出末尾可以是 JSON 对象 `{ ok, body, data, output, media }`。`timeoutSec` 必须是 5 到 1800 的整数，默认 90（`src/runtime/skill-script-executor.js`）。

### 捆绑的智能体技能

`agent/*/SKILL.md` 下有五项技能。任务需要时，主智能体用 `get_skill` 加载其中一项。

| 技能 | 作用 |
| --- | --- |
| `theater-canvas` | 用 `theater_canvas` 编排画布。根会话负责规划和建图，连上的子会话负责生产。 |
| `workflow-builder` | 用 Graphdown、Python DSL 或 theater-orchestration v1 JSON 设计可复用工作流。 |
| `graph-loop` | 为代码、HTML、分析和其它迭代工作建立并监督有界循环。 |
| `plan-interview` | 在真正的设计分叉还没定下来时，用 `ask_user_question` 做一次简短的建图前访谈。 |
| `clear-expression` | 用具体、明白的话写需求、进展和结果。 |

## 独立验证与开发

需要 Node.js 22 或更新版本。下面这些命令不依赖 DSH 宿主。`npm ci` 按锁文件安装开发依赖。

```sh
npm ci
npm run check:quality
npm run verify
npm run smoke:canvas
```

`npm run check:quality` 按顺序跑八道门禁：

1. ESLint（`node scripts/quality-lint.mjs`）
2. JavaScript、CSS 和 HTML 的源码注释禁令（`node scripts/quality-comments.mjs`）
3. 未使用的局部变量（`node scripts/quality-lint.mjs --unused-locals`）
4. 导入环和分层边界（`node scripts/check-import-cycles.mjs`）
5. 仓库卫生检查，包括 `AGENTS.md` 的 2,048 字节上限（`node scripts/check-repo-hygiene.mjs`）
6. 技能镜像是否一致（`node scripts/check-skill-mirrors.mjs`）
7. 质量工具自身的测试（`node --test scripts/quality.test.mjs`）
8. 相对文档链接和私有路径泄漏扫描（`node scripts/check-doc-links.mjs`）

`npm run verify` 就是 `node verification/check-canvas.mjs --strict --mutations`。`PASS_WITHIN_BOUNDS` 只覆盖有限模型里的 29 张图、317,373 个用例，不是全系统证明。`npm run smoke:canvas` 就是 `node verification/canvas-service-smoke.mjs`。

独立测试套件是全部 `test/*.test.js`。CI 在没有安装 `@deepseek-ai/dsh` 时会跳过两个文件：`test/lead-boundary.test.js` 会加载插件入口，`test/worker-image-tool.test.js` 会调用宿主的图像助手。装了该宿主之后，CI 改为运行 `npm test`。

## 仓库布局

| 路径 | 内容 |
| --- | --- |
| `index.js` | DSH 插件入口和 RPC 分发，包括 `claimProject`。 |
| `src/service.js` | 剧场服务的对外入口。发布、变更、导入导出和节点运行器在 `src/service/`。 |
| `src/logic.js` | 从 `src/node-types.js` 和 `src/logic/` 再导出图操作、调度和节点类型助手。 |
| `src/node-types.js` | 六种内置节点类型和五种基础智能体角色。 |
| `src/client/` | 浏览器客户端分片。加载器仍然从 `src/client/index.js` 旁边解析 `client.*.js`。 |
| `src/` | 画布 DSL、逻辑、运行时、服务模块和工作流控制。 |
| `packs/` | 内置技能包（`coding-workflow`、`media-studio`）。 |
| `agent/` | 五项捆绑的智能体技能。 |
| `templates/` | 可复用的编排模板。 |
| `verification/` | 有界形式化检查和独立画布冒烟测试。 |
| `test/` | Node.js 测试套件。 |

## 文档

| 文档 | 用来看什么 |
| --- | --- |
| [English](README.md) | 本页的英文版 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 门禁、模块边界和拉取请求清单 |
| [SECURITY.md](SECURITY.md) | 工作区路径隔离、会话隔离、脚本和密钥 |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | 参与这个项目时的行为约定 |
| [CHANGELOG.md](CHANGELOG.md) | 内核里程碑和发布记录 |
| [LICENSE](LICENSE) | MIT |

## 许可

MIT。见 [LICENSE](LICENSE)。
