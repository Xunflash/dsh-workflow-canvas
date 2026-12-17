---
name: workflow-builder
description: Design reusable custom canvas workflows using Graphdown (default first-class DSL via compile_graphdown), Python static AST (compile_python), or theater-orchestration v1 JSON, declaring node types, edge types, agent roles, rich card displays, and multi-agent topologies with controlled context cost.
---

# Workflow Builder

You read workspace inputs, design the graph structure, select skills, and submit the complete workflow atomically; connected child agents handle planning, discussion, implementation, and verification. Inspect `get_project` and `capabilities` first, design the full graph, and submit once via **`compile_graphdown` (default first-class DSL)** — or `compile_python` when you need programmatic Python expressions, or `import_orchestration` for JSON. Use `patch_nodes` for incremental node body/data edits without re-emitting the entire graph, and `export_graphdown` / `export_python` to export any canvas into either DSL (both share the exact same `theater-orchestration` v1 engine). **Build-only vs. concrete task rule:** every workflow should start from a clear Entry Task Input node (which `lead` connects to automatically). If the user asks ONLY to build, design, or replicate a canvas without giving a concrete task to run right now, **NEVER fabricate a fake task** — leave the entry Task Input node empty (unfrozen) and set `auto_run: false` in Graphdown frontmatter (or `auto_run=False` in Python DSL) so the canvas stays ready without auto-executing. Only auto-schedule immediately when the user gave a concrete task and the entry Task Input node contains real task instructions. Never call `generate`, and do not write production files yourself. Existing repository bans on live media testing remain in force.

`capabilities` returns `models`, `defaultModel`, `sessionModel`, `skillPacks`, `workerEnvironment`, `graphdownGuide`, and `pythonDslGuide`. Omit `provider` and `model` on `agent` nodes to inherit `sessionModel`; if overriding, use exact `provider` and `model` values from `capabilities.models`. `edit_node` and `executor: "skill-script"` nodes accept structured `data` and `output`, and workspace-relative image, video, or audio paths on `display: "media"` (or `display: "image"`) card fields are validated and published to canvas media automatically (`/ai-theater/media/<id>`). `list_templates` / `instantiate_template` discover declarative templates (`.orchestration.json`, `.gd.md`, `.py`) from workspace `templates/`, `workflows/templates/`, and every installed Skill Pack (`packs/*/canvas.json`, `.agents/skills/*/canvas.json`). When `workflow_status` or `configure_workflow` reports `exportStale: true`, re-run `export_graphdown`, `export_python`, or `export_orchestration` to refresh the deliverable file.

## 1. Design for Stage Value & Balanced Topology Sizing

Before authoring the graph, state briefly: what artifact the user receives, the two highest failure risks, which branches are independent vs. strictly serialized, and what distinct evidence each stage adds.

- **Balanced topology sizing (wide-and-shallow, concrete-and-lean without dropping user intent)**:
  - **Explicit user stage list**: when the user explicitly enumerates specific nodes, stages, or gates to place on the canvas, preserve every requested item faithfully (using `when:` for conditional skips and `lane:` for session reuse).
  - **Translating or replicating a reference methodology / multi-playbook skill**: model its **structural execution engine** (typically **6–16 concrete agents**, depth ≤ 4), **NOT** a static copy-paste unrolling of every document or checklist bullet:
    - **Data-driven dispatch over static enum unrolling**: when a methodology defines a catalog of many playbooks, modes, or rulesets that share the same structural flow, store the selected playbook/mode path as data on a routing card (e.g., `route.data.playbook`) and let parameterized stages read that document at runtime. **Never unroll 10–30 mutually-exclusive `@folder` chains just to enumerate every catalog entry.**
    - **Reserve `when:` for genuinely distinct execution topologies** (typically 2–4 structural branches such as read-only investigation vs. parallel fan-out/competing workers vs. build+verify loop), not dozens of copies of the same linear chain.
    - **Fold micro-checklists into artifact-owning stages**: never create standalone agents for one-sentence reminders (e.g., restate goal, check style, clean comments, format notes). Fold checklist items into the owning stage's prompt, role instructions, or an attached skill.
  - **Simple or open-ended goals without a blueprint**: default to a **wide-and-shallow, concrete-and-lean** topology (typically **3–6 active agents**, depth ≤ 3) — either `implement -> independent real-evidence verify -> bounded repair loop`, or `2–3 parallel runnable candidates -> blind evidence-based judge -> final polish`. Avoid long serial prose-only planning chains when building and verifying a real artifact resolves uncertainty faster.
- **Real artifacts & skill-provided verification over blind prose**:
  - Never duplicate the same prompt across multiple agents. When comparing multiple candidates in parallel, produce **real runnable workspace artifacts** and inspect real execution/visual evidence rather than grading text-only outlines.
  - Inspect `capabilities.skills` (including each skill's `scripts` array!) and attach relevant workspace or bundled verification/craft skills to `developer`, `runner`, or `reviewer` agents. Whenever an attached skill exposes executable helpers in `scripts/`, those agents automatically gain `run_skill_script` (and declare `checks: ["auto:node-test", "auto:node-check", "auto:git-read"]` when reusable code workflows need dynamic workspace checks without pre-guessing filenames).
  - Attach `clear-expression` to reporter/scribe/dispatcher roles (or the `@team`) so requirements and final reports stay plain, concrete, and readable without translationese or jargon. Verifiers must report reproducible issues, real observations, and unverified gaps — never pass on source-code inspection or self-reported numbers alone when runtime/visual verification is available.

## 2. Graphdown DSL (`compile_graphdown`) — Default First-Class Reference

**Always default to `compile_graphdown`** when authoring new workflows. Graphdown combines YAML frontmatter, unified schema+card `## types`, Mermaid-style `## graph` topology, and decoupled Markdown `## @node_id` body blocks. It compiles statically in milliseconds into `theater-orchestration` v1 (zero arbitrary execution), uses 4x–5x fewer tokens than JSON and ~2x fewer tokens than Python AST, and exports cleanly via `export_graphdown` or `export_python`.

### Graphdown Syntax Rules

1. **Frontmatter (`--- ... ---`)**: `canvas:` title, optional `packs: [pack-id, ...]` (imports `nodeTypes`, `edgeTypes`, and `agentRoles` from installed Skill Packs cleanly into the portable orchestration), optional `provider:` / `model:` / `thinking:` (`low|medium|high|xhigh|max`), optional `light_provider:` / `light_model:` / `light_thinking:` (default route for `(light)` agents), `loop: N` (enables `graph-loop` with `maxRounds: N`), `auto_run: false` (build-only pause gate), `skills:` mapping (`selector: [names]`, NEVER a list), or `review_loop:` mapping.
2. **`## types` (Unified Schema + Card View)**: `- <id> [<group>, <#RRGGBB>, <MARK>] "Title" (layout: stack|grid|conversation, auto_run: false, script: pack/script.mjs):`.
   - Type, edge, and role IDs must be **lowercase kebab-case** (`a-z`, `0-9`, `-`, no underscores).
   - Indented unified schema+view lines: `<key>: <schema> [-> <display> "Label"]` where `<schema>` is `string(120)`, `number(0..100)`, `boolean`, `enum(a, b)` (**1–12 values**; use `string(40)` for larger vocabularies), `list(string(80), max=32)` (default `32`, cap `128`), or dotted `meta.title: string(120) -> kv "Metadata"`.
   - Indented pure view lines: `output.checks -> table "Checks"`, `data.mediaUrl -> media "Rendered Media"` (auto-renders image/video/audio; `image` remains supported as an image-only display), `body -> markdown "Summary"`. All 11 displays supported (`text`, `badge`, `list`, `media`, `image`, `mindmap`, `code`, `progress`, `table`, `kv`, `markdown`). Each card type accepts **at most 8 views** (keep extra fields data-only or bind a parent object via `data.<group> -> kv`).
   - Field keys cannot be `__proto__`, `prototype`, or `constructor` (use e.g. `sketch`/`draft` instead of `prototype`). Top-level config keys cannot use built-in reserved node fields (`id`, `type`, `title`, `body`, `prompt`, `status`, `error`, `role`, `context`, `checks`, `frozen`, `paused`, `data`, `media`, `output`, `folderId`, `dispatch`, `model`, `provider`, `thinking`, `report`, `collapsed`, `folder`); domain keys like `duration`, `aspectRatio`, `resolution`, `quality`, `verdict`, `mediaUrl` are freely available!
   - Put the unwritten/initial state first in `enum(...)` (e.g. `enum(pending, PASS, ISSUES, SKIP)`) so unrun cards do not display `PASS`/`VERIFIED` before their agent executes.
3. **`## edges` & `## roles`**:
   - Edge types: `- design-basis: source [#336699, solid] "Design Basis"` (canonical role: `source|feedback|skill|target`, pattern: `solid|dashed|dotted`).
   - Agent roles: `- visual-auditor < reviewer [edit_node, glob, read_file, read_image, run_skill_script] "Visual Auditor":` (optionally `(mcp=[host_tool])` before the title to inherit safe host MCP tools) with optional indented instruction lines.
   - Base role tool ceilings (a custom role can only pick a subset of its base): `writer=[edit_node]`, `planner=[edit_node, team_post, glob, read_file, read_image]`, `reviewer=[edit_node, git_read, glob, read_file, read_image, run_skill_script]`, `runner=[edit_node, run_check, run_skill_script, glob, read_file, read_image]`, `developer=[edit_node, glob, read_file, read_image, write_file, run_check, run_skill_script]`. `run_skill_script` activates automatically whenever attached skills include `scripts/`; agents inside `@team` receive `team_post` automatically at runtime, so omit `team_post` from non-planner role brackets.
4. **`## graph` (Single-Identifier Topology, Control Flow & Blocks)**:
   - Node syntax: `id:kind "Optional Title" (flags/opts)` where `kind` is one of the built-in kernel primitives (`record`, `team`, `skill`, `folder`), any Skill-Pack or inline `nodeType` ID, or any built-in/custom agent role (`agent`, `writer`, `planner`, `reviewer`, `runner`, `developer`, `split_writer`, or custom role ID).
   - Flags/opts: `frozen`, `collapsed`, `reuse`, `fresh`, `light`, `seq`, `split`, `include_target`, `no_skills`, `no_team`, `lane="name"`, `when="node.data.flag == 'yes'"`, `until="qa.data.verdict == 'PASS'"`, `thinking=high`, `model=...`, `file="path"`, `skills=[a, b]`, `checks=["auto:node-test"]`.
   - **Conditional skipping (`when:`)**: when `when` evaluates to `false` after its referenced upstream nodes settle, the scheduler marks the agent and its exclusive output cards `skipped` with **0 LLM calls** (never wake an LLM just to write `"skipped"`).
   - **Execution lanes (`lane:`)**: sequential agents sharing `lane="name"` reuse one live KV-cached child session while still writing separate visual cards. Keep `fresh` (no `lane`) for parallel fan-out and independent blind reviewers.
   - Arrows (chainable left-to-right):
     - `a -> b`: `source` dependency (`[a, b] -> c` fan-in, `a -> [b, c]` fan-out).
     - `a --role_or_edgeType--> b`: canonical role (`source`, `feedback`, `skill`, `target`) or custom `edgeType` declared in a Skill Pack or `## edges`.
     - `a -.feedback.-> b`: feedback edge (requires `loop: N` in frontmatter; forward references allowed; pair with `until="..."` to exit early once verified).
     - `agent => target`: `target` write-back edge (`=> [t1, t2]` for `1->N`, add `(reuse, seq)` for serialized reuse or `(split)` for parallel workers; `(a1 + a2) => target` for `M->1` collaboration with descending priorities and auto `include_target` on co-writers `2..M`).
   - Blocks: `@team <id> "Title" [inputs: brief, folder] { ... }`, `@folder <id> "Title" (collapsed, when="...", lane="...", light) { ... }` (folder `when`, `lane`, and `light` propagate automatically to agents declared inside), and bounded `@for <var> in [a, b, c] { ... }` / `@for <var> in 1..4 { ... }` (`<= 50` items/loop, `<= 4000` steps).
5. **`## @node_id` Markdown Body Blocks & `patch_nodes`**:
   - Put long prompts/instructions in `## @node_id "Optional Title" [checks: cmd1; cmd2]` blocks (no string escaping or indentation; ordinary `### Headings` inside a body are preserved verbatim).
   - Use `## @prefix_{var}` wildcard blocks to supply parameterized instructions for `@for`-unrolled nodes (explicit `## @prefix_item` overrides the wildcard).
   - Use `## @node_id (data)` with a JSON body to attach structured initial `data`, and `(prompt)` for explicit visual prompts.
   - Prefer a **two-stage workflow on large graphs**: validate/import the compact Graphdown skeleton first, then refine individual node instructions with `patch_nodes` (`patches: { nodeId: "updated instructions" }`) instead of re-emitting the entire graph!

### Complete Runnable Graphdown Example

```graphdown
---
canvas: Feature Delivery Swarm
thinking: high
loop: 2
auto_run: false
skills:
  group:text: []
  group:agent: []
---

## types
- spec-card [text, #336699, SPEC] "Spec Card" (layout: stack, auto_run: false):
    phase: enum(draft, verified) -> badge "Phase"
    coverage: number(0..100) -> progress "Coverage"
    meta.title: string(120) -> kv "Metadata"
    body -> markdown "Specification"
- audit-card [text, #B86B35, QA] "Audit Report" (layout: grid, auto_run: false):
    output.checks -> table "Checks"
    data.screenshot -> image "Screenshot"
    body -> markdown "Findings"

## edges
- design-basis: source [#336699, solid] "Design Basis"

## roles
- visual-auditor < reviewer [edit_node, glob, read_file, read_image] "Visual Auditor":
    Inspect real files and screenshots; report reproducible defects and unverified gaps.

## graph
brief:record "Task Brief"

@team crew "Core Swarm" [inputs: brief, folder] {
  (arch:planner "Architect" + spec_critic:writer "Critic") => spec:spec-card "Implementation Spec"
  spec --design-basis--> builder:developer "Builder" (reuse, seq) => [impl:record "Impl Summary", test_notes:record "Test Notes"]
  [spec, impl, test_notes] -> auditor:visual-auditor "Auditor" => audit:audit-card "Audit Report"
  audit -.feedback.-> [arch, builder]
}

## @arch
Read workspace files and write a concrete implementation spec.

## @spec_critic
Tighten edge cases and acceptance criteria in the spec.

## @builder [checks: node --test test/feature.test.js]
Implement the feature and write tests, then record implementation summary and test notes.

## @auditor
Verify files, test output, and screenshots. Write findings and structured output.checks.
```

## 3. Python Static AST Compiler (`compile_python` / `export_python`) — Programmatic Companion

Use `compile_python` when you need complex nested programmatic unrolling or arithmetic, or call `export_python` anytime to export a Graphdown-built canvas into maintainable Python. It parses Python with `ast.parse` only (zero arbitrary execution) and compiles to the exact same `theater-orchestration` v1 schema.

### Critical Python DSL Syntax Rules

1. **NEVER call a declared `node_type` ID as a function.** `card_t = node_type("slice-card", ...)` returns the string `"slice-card"`. Create instances with **`artifact("Title", id="slice_a", type=card_t, ...)`** or **`input_node("Title", id="brief", type=card_t, frozen=True, ...)`**. Do NOT write `card_t(...)`, `slice_card(...)`, `node(...)`, or `record(..., kind=...)`.
2. **First positional argument is ALWAYS `title` (`str`); `id=` is a keyword.** Write `record("Project Brief", id="brief", body="...")`, NOT `record("brief", title="...")`.
3. **`with canvas(..., skills=..., packs=...)`:** `skills` takes a dict `{selector: [skill_names]}` (NEVER a list) and `packs` takes a list of Skill Pack IDs (`["coding-workflow"]`).
4. **`inputs=[...]` takes node variable references (or edge wrappers), NOT raw node ID strings.** Only `feedback("later_id")` accepts a string forward reference to a node declared later in the same `with loop(...)` block.
5. **Top-level `configFields` keys cannot use reserved built-in node fields:** `id`, `type`, `title`, `body`, `prompt`, `status`, `error`, `role`, `context`, `checks`, `frozen`, `paused`, `data`, `media`, `output`, `folderId`, `dispatch`, `inputHash`, `attempts`, `cards`, `slots`, `subscribe`, `review`, `channel`, `runs`, `x`, `y`, `provider`, `model`, `report`, `collapsed`, `templateId`, `folder`, `thinking`. Domain keys (`duration`, `aspectRatio`, `resolution`, `quality`, `verdict`, `mediaUrl`, etc.) are freely available!
6. **Static subset only (no execution):** forbidden constructs are `def`, `class`, `lambda`, `while`, `try`, comprehensions, sets, slices, imports other than `theater`/`ai_theater`, attribute access (except `field.*`, `card.*`, `view.*`, and list `.append`/`.extend`), and dunder names. Bounds: `for` <= 50 items/loop, nested loop budget <= 4,000 steps, list <= 200 items, string <= 100,000 chars, graph <= 2,000 nodes and <= 12,000 edges.

### Python DSL API Summary

- **Canvas header**: `with canvas(title, packs=, model=, provider=, thinking=, skills=, auto_run=):` — `thinking` accepts `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"`.
- **Declarations** (return string `id`): `node_type(...)` (supports `executor="skill-script", script={"skill": ..., "name": ...}`), `edge_type(...)`, `agent_role(...)`.
- **Builders**: `field.string/number/boolean/enum/object/list` (`max_items` default `32`, max `128`), `card.stack/grid/conversation`, `view.text/badge/list/media/image/mindmap/code/progress/table/kv/markdown`.
- **Nodes & Agents**: `artifact`, `input_node`, `record`, `team`, `skill`, `folder`, `agent_node`, `agent`, `writer`, `developer`, `runner`, `reviewer`, `split_writer`, `with folder(...)`, `with loop(max_rounds=)`, `with team_group(...)`, `collaborate(...)`, `parallel(...)`, `link(...)`.

### Complete Runnable Python Example

```python
with canvas("Feature Delivery Swarm", thinking="high", skills={"group:text": [], "group:agent": []}):
    spec_t = node_type(
        "spec-card",
        group="text",
        title="Spec Card",
        auto_run=False,
        accent="#336699",
        mark="SPEC",
        fields=[
            field.enum("phase", "Phase", ["draft", "verified"]),
            field.number("coverage", "Coverage", min=0, max=100),
            field.object("meta", "Metadata", fields=[field.string("title", "Target File", max_length=120)]),
        ],
        card=card.stack(
            view.badge("Phase", "data.phase"),
            view.progress("Coverage", "data.coverage"),
            view.kv("Metadata", "data.meta"),
            view.markdown("Specification", "body"),
        ),
    )
    audit_t = node_type(
        "audit-card",
        group="text",
        title="Audit Report",
        auto_run=False,
        accent="#B86B35",
        mark="QA",
        card=card.grid(
            view.table("Checks", "output.checks"),
            view.image("Screenshot", "data.screenshot"),
            view.markdown("Findings", "body"),
        ),
    )
    ref_edge = edge_type("design-basis", role="source", title="Design Basis", accent="#336699", pattern="solid")
    auditor = agent_role(
        "visual-auditor",
        base="reviewer",
        title="Visual Auditor",
        tools=["edit_node", "glob", "read_file", "read_image"],
        instructions="Inspect real files and screenshots; report reproducible defects and unverified gaps.",
    )

    brief = input_node("Task Brief", id="brief", type="record", frozen=True, body="Build and verify the requested feature.")

    with loop(max_rounds=2):
        with team_group("Core Swarm", id="crew", inputs=[brief], folder=True) as crew:
            spec = collaborate(
                target=artifact("Implementation Spec", id="spec", type=spec_t),
                inputs=[feedback("audit")],
                agents=[
                    agent("Architect", id="arch", role="planner", body="Read workspace files and write a concrete spec."),
                    writer("Critic", id="spec_critic", body="Tighten edge cases and acceptance criteria in the spec."),
                ],
            )
            impl, test_notes = developer(
                "Builder",
                id="builder",
                session="reuse",
                sequential=True,
                inputs=[edge(spec, type=ref_edge), feedback("audit")],
                checks=["node --test test/feature.test.js"],
                body="Implement the feature and write tests, then record implementation summary and test notes.",
                outputs=[record("Impl Summary", id="impl"), record("Test Notes", id="test_notes")],
            )
            audit = agent(
                "Auditor",
                id="auditor",
                role=auditor,
                inputs=[spec, impl, test_notes],
                body="Verify files, test output, and screenshots. Write findings and structured output.checks.",
                output=artifact("Audit Report", id="audit", type=audit_t),
            )
```

## 4. Portable JSON Protocol (`import_orchestration` / `export_orchestration`)

Top-level JSON schema: `{kind:"theater-orchestration", version:1, title, nodeTypes, edgeTypes, agentRoles, nodes, edges, workflow, skillAssignments}`. `card` supports `version: 1`, `layout: "stack"|"grid"|"conversation"`, 0–8 fields (`1–8` for `stack`/`grid`), and 11 displays (`text`, `badge`, `list`, `code`, `mindmap`, `media`, `image`, `progress`, `table`, `kv`, `markdown`). `mindmap` renders Markdown headings/lists or string arrays; `media` auto-renders safe image, video, or audio URLs/artifacts (`image` renders images only) without implicit generation; `code` renders read-only text; `progress` renders numbers/percentages; `table` renders row arrays; `kv` renders flat objects; `markdown` renders safe Markdown. Executable domain nodes use `executor: "skill-script"` backed by an installed Skill Pack's `scripts/` directory, or a host extension executor — never invent unregistered `executor` names.

## 5. Context Cost & Runtime Discipline

- Pass concise handoffs, file paths, and open questions along direct `source` edges instead of dumping entire repositories or full transcripts. Wire any shared routing/gate/contract card directly via `source` into every downstream stage that reads its structured `data` (do not rely solely on `@team` summaries for authoritative gates). Use `subscribe` for text slices and `includeTarget: true` only when revising prior target content.
- Developers editing existing files should prefer `write_file` with `replacements: [{oldText, newText}]` (each `oldText` unique) over rewriting entire files.
- Set `skills: []` on selectors that need no skills; never mount `theater-canvas`, `graph-loop`, or `workflow-builder` onto production subagents.
- Keep `context.session` as `"fresh"` for parallel fan-out and independent blind reviewers; use `lane="name"` to share one live cached session across sequential steps that benefit from shared context (or `sequential=True` with `session="reuse"` for one agent writing multiple targets). Use `when="..."` for conditional branches so skipped stages incur 0 LLM calls. Set explicit `max_chars` / `max_source_chars` budgets on large graphs and inspect `preview` manifests for truncation.
- If the next round must preserve a chosen direction, wire that artifact back via `feedback` too — wiring only the critique does not retain the previous round's plan.
- Only claim a workflow template is reusable after verifying actual execution results.
