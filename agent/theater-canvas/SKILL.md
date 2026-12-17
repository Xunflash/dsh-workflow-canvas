---
name: theater-canvas
description: Orchestrate visual canvas workflows with theater_canvas. Use directly to build nodes, edges, skills, Graphdown workflows (default), and Python DSL graphs without asking for permission on routine structure; the root agent plans and orchestrates while connected child agents execute production.
---

# Theater Canvas

## 1. Authority & Starting Checklist

In authorized production tasks, inspect the active project with `get_project` and discover node types, workflow capabilities, models, worker environment, skills, and DSL guides with `capabilities`. Do not read canvas storage files under `.ai-theater`, and do not use the canvas to develop the `dsh-workflow-canvas` repository.

- **Root agent role**: read workspace inputs, design graph topology, select skills, declare custom node/edge/role types, and submit the graph atomically. Never use native file-write/edit/shell/`run_code` tools or spawn an alternate agent team to bypass connected canvas subagents.
- **Child agent role**: connected child sessions execute production, write artifacts back with `edit_node` (or `write_file`/`run_check` where allowed), and exchange short facts over `team_post`. Child sessions cannot call `theater_canvas` or spawn mirrored graphs/teams.
- **Skill selection**: load only the skills needed for the task via `get_skill`:
  - Read `plan-interview` when `capabilities.planInterview` is enabled and an open-ended or multi-branch request has genuine design tradeoffs to align via `ask_user_question` before building (skip automatically when disabled, when the user gave a concrete blueprint, or when told to build directly).
  - Read `workflow-builder` when designing any new multi-stage workflow, custom node/card type, multi-agent topology, Graphdown document (`compile_graphdown`), or Python DSL script (`compile_python`).
  - Read or attach `clear-expression` (e.g., on summarizer/reporter/dispatcher roles or teams) so requirements, card updates, and final summaries use plain, concrete, natural human language instead of jargon or telegram fragments.
  - Read `get_skill` with `capabilityId: "graph-loop"` for bounded generic iteration (HTML, code, analysis).
  - Inspect `capabilities.skillPacks` for domain Skill Packs (e.g., `coding-workflow`, `media-studio`, or workspace packs under `.agents/skills/<pack>/canvas.json` / `packs/<pack>/canvas.json`). Import a pack in Graphdown via `packs: [pack-id]` or in Python DSL via `canvas(..., packs=["pack-id"])` instead of recreating domain types by hand.
  - When a workflow capability declares a paired skill, load it via `capabilityId` so the method matches the runtime protocol; load user-customized production skills by `skill` name without overwriting workspace copies.
- **Direct action**: this guide is already mounted in the system prompt — do not re-read or glob skill files just to confirm basic syntax. You may read task inputs and source files in the current workspace. Never ask the user to choose a fixed "mode" or hand-author internal JSON.

## 2. `theater_canvas` Actions

Always check `ok`, `error`, `detail`, and `node.id` in tool responses.

- `list_projects` / `get_project` (pass `nodeId` for full node body) / `create_project` (`title`).
- `capabilities`: returns registered `nodeTypes`, `agentRoles`, `skillPacks`, `models`, `defaultModel`, `sessionModel`, `modelInheritanceHint`, `workerEnvironment`, `skills`, `graphdownGuide`, `pythonDslGuide`, and `workflowCapabilities`.
- `get_skill`: pass `skill` name or `capabilityId`.
- `compile_graphdown` (**default first-class DSL for authoring workflows**): statically compiles compact Graphdown text (`code` string or workspace-relative `.gd.md`/`.graphdown`/`.md` `file` — YAML frontmatter + unified `## types` schema/cards + `## edges` + `## roles` + `## graph` Mermaid arrows/`@team`/`@folder`/`@for` + `## @node_id` Markdown body blocks) into `theater-orchestration` v1 without executing arbitrary code. Pass `dryRun: true` to validate before importing; omit `dryRun` (default `false`) to atomically import and lay out. When the user provided an explicit concrete task, the import auto-schedules immediately; when the user asked ONLY to build/scaffold a canvas without a concrete task to run, leave the entry Task Input node empty (`frozen: false`) and set `auto_run: false` in frontmatter so nothing auto-runs until a real task is provided.
- `patch_nodes`: incrementally update one or more nodes' `body`, `prompt`, `data`, `title`, `checks`, `thinking`, `frozen`, or `paused` via `{ nodeId: bodyOrPatch }` or `[{ id, ... }]` without re-emitting the entire graph; validates atomically against declared schemas and preserves all edges and types.
- `export_graphdown`: decompiles the active project into clean, editable Graphdown source (optionally writes a workspace-relative `.gd.md`/`.graphdown`/`.md` file; refuses to overwrite non-Graphdown files).
- `compile_python` / `export_python`: bounded Python static AST compiler and decompiler sharing the exact same `theater-orchestration` v1 engine. Use `compile_python` when you need complex programmatic calculations or nested Python expressions, and use `export_python` anytime to export any Graphdown-authored canvas to maintainable Python.
- `import_orchestration` / `export_orchestration`: import or export `theater-orchestration` v1 JSON objects or workspace-relative `.json` files. Valid imports atomically save and auto-schedule; `exportStale: true` in `workflow_status` signals that live edits diverged from the last exported file.
- `list_templates` / `instantiate_template`: discover and instantiate reusable workflow templates; valid instantiations save and auto-schedule automatically.
- `upsert_nodes` / `upsert_node`: create or update nodes in a batch (cross-reference sibling IDs in `upstream`) or individually. For atomic bounded loops without Graphdown/Python, call `upsert_nodes` with `nodes` and `workflow` together.
- `connect` (`from`, `to`, `role`, optional `edgeType`, `priority`, `loopLimit`) / `disconnect` (`edgeId`) / `delete_node` (`nodeId`).
- `assign_skills`: bind skill arrays using `{ type, skills }` entries where `type` is a node type ID, `group:text|config|media|agent`, `role:<roleId>`, or `team:<teamNodeId>`. Pass `skills: []` to explicitly disable auto-selection for that selector.
- `preview`: inspect compiled `context.packet`, `manifest`, source budgets, and truncations for a node; for an `agent` node, inspect its active/completed child worker sessions.
- `message`: steer a running child agent (`nodeId`, `text`), or queue a targeted supplemental instruction that reschedules an idle/completed agent within its round cap.
- `discuss`: create a self-contained planning-and-synthesis graph over selected `nodeIds` with a `note` goal.
- `configure_workflow` / `workflow_status` / `workflow_control`: inspect round/session/check evidence and operate capability controls (`start`, `pause`, `resume`, `apply`, etc.) according to their `confirmation` rules.
- `report_diagnostic`: record or resolve structured diagnostics (`message`, `kind`, `nodeId`, `sessionId`).
- `generate`: retained in schema for compatibility, **always rejected for root sessions** (`lead-cannot-produce`). Production runs through the scheduler, connected child agents, and executable `skill-script` nodes; never manually generate from the root session.

## 3. Minimal Kernel Primitives, Fields & Skill-Pack Extensions

Layout and edge routing are enforced by code — never compute coordinates manually. The canvas kernel intentionally ships only **6 domain-agnostic built-in node primitives** and **4 canonical edge roles**; all domain workflows (coding, video/media, research, evaluation) extend the kernel through **Skill Packs** (`canvas.json` + `SKILL.md` + `scripts/` + `templates/`) or inline declarations.

- **Built-in `node.type` (6 kernel primitives)**: `record`, `agent`, `lead`, `team`, `skill`, `folder`. Domain node types (such as `spec-doc`, `check-suite`, `story-brief`, `media-shot`) are imported from `capabilities.skillPacks` (`packs: [...]`) or declared in `nodeTypes`.
- **Core fields**:
  - `body`: agent task instructions (on `agent` nodes) or artifact text content (`record` and custom text/media nodes).
  - `prompt`: optional explicit prompt on custom executable nodes.
  - `file` + optional `range: [start, end]`: read workspace file content directly into an input text node (`record` or custom text type); the tool returns `excerpt` and `bodyChars`.
  - `data`: typed custom input configuration (validated against `configFields`; domain keys like `duration`, `aspectRatio`, `resolution`, `verdict`, `mediaUrl` are freely available); `output`: read-only structured execution result.
  - `executor: "skill-script"`: declarative executable node backed by a sandboxed script inside a Skill Pack's `scripts/` directory (`script: { skill, name, args?, timeoutSec? }`). Upstream `source` payloads arrive on stdin as JSON and structured `{ ok, body, data, output }` returns on stdout; any workspace image/video/audio file referenced by a `display: "media"` or `display: "image"` card field is validated and published automatically to `/ai-theater/media/<id>`.
  - `frozen: true`: locks finished/reference inputs against regeneration.
  - `thinking`: optional reasoning effort (`""`, `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"`). Omit `provider` and `model` to inherit `sessionModel`.
  - `context`: `{ mode: "linked"|"explicit"|"none", nodeIds, excludeNodeIds, session: "fresh"|"reuse", includeTarget: false, includeSkills: true, includeTeam: true, maxChars: 64000, maxSourceChars: 64000 }`. Set `includeTarget: true` only when revising existing target content.
  - `report`: `"auto"` (default: report on failure, review-needed, or stage completion), `"always"`, or `"never"`.
- **Built-in edge `role` (4 canonical roles)** — custom `edgeTypes` from Skill Packs or `## edges` add domain semantics, labels, colors, and dash patterns on top of these:
  - `source` (default): upstream material and strict same-round execution dependency.
  - `target`: write-back edge from an `agent` to its output artifact (not a `source` dependency cycle). Supports `priority` (higher writes first) and optional positive `loopLimit` (`1`–`99`).
  - `feedback`: previous-round output snapshot fed into the next round of a `graph-loop` (empty on Round 1; never releases an unfinished current-round `source`).
  - `skill`: mounts a `skill` node onto an `agent`, `lead`, or executable node.

## 4. Subagent Roles, Checks & Skill Assignment

Built-in node bodies and final prompts are produced by internal child agents launched at generation time; registered plugin executors may return structured results directly.

- **`writer`**: has `edit_node` only. Never ask a `writer` to call `read_file` or `glob`. Feed workspace files via `file` input nodes connected by `source`, or choose `planner` / a read-capable custom role from `capabilities`.
- **`planner`**: read-only analyst (`edit_node`, `glob`, `read_file`, `read_image`).
- **`reviewer`**: read-only independent evaluator (`edit_node`, `git_read`, `glob`, `read_file`, `read_image`, plus `run_skill_script` automatically when attached skills include `scripts/`).
- **`runner`**: executes allowlisted `checks` and reads files/screenshots (`edit_node`, `run_check`, `run_skill_script`, `glob`, `read_file`, `read_image`).
- **`developer`**: edits workspace files (`write_file` supports full `content` or exact `replacements`), runs `checks`, and runs attached skill scripts (`run_skill_script`). If existing files already satisfy the task, do not manufacture unnecessary edits.
- **Custom roles & host MCP passthrough**: custom roles in `## roles` select a subset of their base role's tools and may optionally declare `(mcp=[host_tool])` to inherit safe host MCP tools without adding shell bypasses.
- **`checks`** (optional, on `developer`/`runner` agents): up to 4 commands, <=512 chars each. Allowlist: `node --test`, `node --check <files>`, `git status`, `git diff`, `git add -A`, `git commit -m <msg>`, plus reusable capability tokens `auto:node-test`, `auto:node-check`, and `auto:git-read` (letting workers verify workspace files without pre-guessing filenames at build time). No shell, pipes, `node -e`, or arbitrary CLIs. Zero discovered tests is a failure. Do not add Git checks when no Git repository exists.
- **Skill mounting & executable skill scripts**: unoverridden type skill mappings are governed by canvas settings; inspect `capabilities.skills` and attach domain verification or craft skills that match positive task needs. When an attached skill ships executable helpers under `scripts/`, `developer`, `runner`, and `reviewer` agents automatically gain `run_skill_script` to run them inside the workspace sandbox. Never select media skills because the prompt says "no video". Default lead skills attach only on initial project creation and stay removed if disconnected.
- **Control flow, lanes & topology sizing**:
  - Use `when: "node.data.flag == 'yes'"` (on nodes or `@folder`) so inactive branches settle as `skipped` with **0 LLM calls**, and `until:` on bounded loops to exit once acceptance is met.
  - Use `lane: "name"` on consecutive lightweight steps to reuse one live cached session while keeping distinct visual cards; keep `fresh` for parallel fan-out and independent blind review. Use `light_thinking: low` + `(light)` for mechanical routing/logging steps.
  - **Topology sizing**:
    - When the user explicitly lists specific stages/nodes to include, honor every requested node faithfully.
    - When translating or replicating a reference methodology or multi-playbook skill, model its **structural execution engine** in a compact **6–16 concrete agents** (depth ≤ 4): pass catalog/playbook selection as **data** (e.g., `route.data.playbook`) into parameterized stages rather than statically unrolling 10–30 mutually-exclusive folders, use `when:` only for genuinely distinct execution topologies (2–4 structural branches), and fold micro-checklist reminders into the owning stage instead of spawning prose-only nodes.
    - When the user gives a simple or open-ended goal without a blueprint, default to a **wide-and-shallow, concrete-and-lean** graph (typically **3–6 active agents**, depth ≤ 3: parallel runnable candidates or focused implementation + independent real-evidence verification via `capabilities.skills` / `run_skill_script` + bounded fix loop).

## 5. Execution Order, Teams & Three-Tier Error Handling

- **Strict dependency serialization**: downstream nodes wait for every direct and transitive upstream producer (including multi-writer targets until the final co-writer finishes). Retrying, restarting, or overwriting an upstream artifact automatically cancels in-flight downstream runs.
- **Persistent team channels**: `team` nodes are persistent communication channels, not execution dependencies and not mirrored teams. Connect members to the `team` node via `source` edges; members exchange short facts with `team_post`, and team delivery only schedules peers whose `source` dependencies are satisfied.
- **Three-tier error handling**:
  - **Fatal** (`no-key`, `401`/`403` auth, `no-model`, `no-llm`, `agent-runtime-required`, `workspace-required`, `unknown-node-type`, `cycle`): automatically pauses the canvas (`blockingAlert.pausedCanvas: true`), aborts sibling in-flight jobs, and opens a blocking modal in the UI until settings are fixed or the alert is cleared.
  - **Blocked** (`review-evidence-required`, `checks-not-completed`, `no-workspace-changes`, `agent-role-unavailable`, `bad-config`, `executor-required`): stops retrying immediately and surfaces an inspectable blocked alert once idle.
  - **Transient** (network/provider hiccups, `402` credit hold): retries with exponential backoff within the configured retry budget (`autoRetry`).
- **Task Input Gate & Auto-Run Discipline**:
  - Every workflow begins with a clear **Entry Task Input node** (the lead node connects to it automatically on import/compile).
  - **Build-only requests (no explicit task to execute right now)**: NEVER invent a fake task just to trigger execution. Create the entry Task Input node with empty body (unfrozen) — empty text input nodes automatically hold all downstream agents idle until filled in — and set `auto_run: false` in Graphdown frontmatter (or `auto_run=False` in Python DSL) so no branch runs prematurely. Report that the canvas is built and waiting for the user to fill the Task Input node or assign a concrete task in chat.
  - **Explicit task requests**: write the user's actual task into the entry Task Input node (`## @task_input`) and let the connected graph auto-run once all required inputs are ready (if the project was previously paused with `auto_run: false`, start/resume it via `workflow_control`).
  - **Yield after start (anti-polling rule)**: once an auto-running graph is imported or started via `workflow_control(start|resume)`, **yield your turn immediately** and wait for the canvas scheduler to wake you when the workflow settles or blocks. Never loop on `workflow_status`/`get_project`/`preview` waiting for children, and never micromanage running child agents by dictating literal card field values via `message`.
- **General Tasks & Checks**: for ordinary HTML, code, or analysis tasks with a concrete goal, default to `compile_graphdown` with `loop: 2` in frontmatter (and use `patch_nodes` for targeted prompt/body refinements without rewriting the topology). Do not ask routine per-step confirmations; pause for user input only at real authorization, budget, overwrite, or blocking boundaries.

## Repository Maintenance

When developing this repository itself, do not use the canvas to modify its own repository or touch runtime `.ai-theater` data, secrets, or running host instances.
