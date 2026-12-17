---
name: graph-loop
description: Protocol for the root agent to build and supervise bounded generic canvas loops for code, HTML, analysis, and other iterative tasks.
---

# Generic Canvas Loop (`graph-loop`)

This method is for the root agent that builds and supervises the graph. Connected child agents perform planning, discussion, implementation, and verification. Size the graph to the user's task — do not add fixed reviewer counts, unnecessary Git requirements, or manual start steps.

Start with `get_project` to reuse the current project and `capabilities` (`workerEnvironment`, `models`, `sessionModel`) to inspect workspace tools. This document is the public protocol — do not search host installation directories for scheduler code.

## 1. Atomic Graph Submission

Submit the graph and loop configuration atomically in one call:
- **Preferred**: `compile_python` with `with loop(max_rounds=2):` (see `workflow-builder` for the full Python DSL reference).
- **Direct JSON**: one `upsert_nodes` call passing both `nodes` and `workflow: { enabled: true, mode: "loop", maxRounds: 2 }`.

Choose `maxRounds` to fit the task (2 is only an example). Every `agent` stores its task in `body` and writes to at least one target artifact connected via `role: "target"`. All referenced IDs must exist in the project or the same atomic submission.

- `source`: strict same-round dependency. Downstream nodes wait for every direct and transitive upstream producer to finish.
- `target`: write-back edge from an `agent` to its output artifact (not an upstream dependency). Child agents write back via `edit_node`.
- `feedback`: passes the previous round's finished output snapshot into the next round. Round 1 has no feedback, so planners must produce an initial plan from the task inputs. Never connect a node to itself or create a same-round `source` cycle.
- `team`: persistent communication channel joined via explicit `source` edges between agents and the `team` node (names alone do not create membership).
- `context.includeTarget: true`: use only when revising existing target content; `context.nodeIds` creates visible `source` edges, never hidden dependencies.

## 2. Running, Recovery & Same-Round Repair

Valid submissions with a concrete populated task start automatically and run every declared round in strict dependency order — never call `generate` or an extra `start`. For build-only canvas design requests without a concrete task to run yet, leave the entry Task Input node empty (`body=""`, `frozen=False`) and pass `auto_run=False` (or `workflow: { enabled: true, mode: "loop", maxRounds: 2, status: "paused" }`) rather than inventing a fake task; execution starts once a real task is filled in and the workflow is running.

- Transient failures retry with backoff; upstream failures never release downstream consumers. Fatal configuration/auth failures (`no-key`, `401`/`403`, missing model) halt the canvas with a blocking alert until fixed; contract-blocked failures (`review-evidence-required`, `checks-not-completed`, `bad-config`) stop retrying instead of looping forever.
- Inspect actual progress with `workflow_status`. Intervene only when the graph or task genuinely needs adjustment; frequent edits cancel and restart affected downstream nodes.
- Base task constraints on user requirements and verified reality. Do not hardcode unverified dependency versions or URLs; let execution nodes verify what works. When an assumption fails, preserve the user goal and original checks while fixing the false assumption.
- Once a loop completes its declared `maxRounds`, continue improving by increasing `maxRounds` via `configure_workflow` (resumes from the next round while keeping history; do not call `start`).
- **Same-round repair**: `feedback` only takes effect after a full round finishes — it cannot unblock a check failure halting the current round. Use `projectId`, `nodeId`, `workerId`, and `repairCandidates` from the failure notification, and send a single complete `message` to an upstream node with `write_file` permissions citing the exact error, file paths, and original checks that must pass (or add a wired repair builder if none exists). Re-running an unchanged read-only check cannot fix a broken file; never delete checks or mark failed work `done`.
- `message` steers a running agent, or saves a supplemental instruction and reschedules an idle/completed agent within the round cap (respecting dependencies and pauses).

## 3. Roles, Visual Verification & Checks

- Roles from `capabilities`: `planner` (read-only files/images + proposals), `developer` (read/write workspace files + checks), `runner` (allowlisted checks + read-only files/images), `reviewer` (read-only files/images + `git_read`), `writer` (`edit_node` only). Every role must write real content to its target; an empty target cannot settle with `pass`/`unchanged`. Do not manufacture pointless edits when files already satisfy requirements.
- **UI & animation verification**: verify default behavior immediately on direct page open before calling any debug APIs; calling `play`/`seek` in a test does not prove default playback works. `planner`, `developer`, `runner`, and `reviewer` can call `read_image` on workspace screenshots to inspect real rendered frames — never substitute object names, luminance arrays, or self-reported numbers for visual inspection. If a model lacks vision support, record that visual inspection is unverified.
- **`checks`**: optional verification commands, max 4, <=512 chars each. Allowlist: `node --test <relative-test-file>` (optionally `--test-concurrency=1`) and `git status`, `git diff`, `git add -A`, `git commit -m <msg>`. No shell, pipes, `node -e`, or arbitrary CLIs. Omit Git checks when there is no Git repo. For complex browser/DOM verification, have a `developer` author a `node:test` script that invokes browser tools listed in `capabilities.workerEnvironment`, then run it via `checks`. Zero tests discovered fails the check.
- **Workspace file tools**: accept workspace-relative paths and absolute paths inside the workspace; never scan outside the workspace or into `.ai-theater`, `.git`, or `node_modules`. `read_file` paginates by UTF-8 bytes — when `hasMore` is `true`, continue with `offset: nextOffset` rather than treating the first page as the full file or reading host `/tmp/dsh-spill` files.
- **Skills & export**: assign skills explicitly via `assign_skills` or `skills={...}` in `compile_python`; pass `[]` to disable auto-assignment. After verified completion, export reusable graphs with `export_orchestration` or `export_python`. Exporting a graph does not substitute for a verified user deliverable.
