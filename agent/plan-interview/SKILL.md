---
name: plan-interview
description: Run a brief, high-leverage pre-build design interview using ask_user_question before assembling complex or open-ended canvas workflows. Skip automatically when disabled in settings, when the user already gave a concrete blueprint, or when the user asked to build immediately.
---

# Pre-Build Design Interview

Before building a complex or open-ended workflow on the canvas, spend 1–2 brief interactive rounds resolving the real design forks that would otherwise force guesswork or rework. Stay concise, concrete, and general-purpose across any domain (software, design, slides, data pipelines, research, media).

## 1. Check Facts First, Never Ask What You Can See

Before asking a single question:
- Inspect the current workspace files (`glob` / `read_file`) and `theater_canvas(action="capabilities")` / `get_project` so you already know what files, tools, models, and skills exist.
- Never ask the user about facts already present in the repository, existing nodes, or prompt.
- Never ask the user to fill internal JSON schemas, pick internal node IDs, or choose fixed "modes".

## 2. Skip Gate (When NOT to Interview)

Skip the interview completely and build immediately when ANY of these hold:
1. `planInterview` is disabled in canvas settings (`capabilities.planInterview === false`).
2. The user already gave an explicit node/stage checklist, reference Graphdown/Python blueprint, or concrete spec with no major open forks.
3. The user explicitly opted out ("直接做", "不用问", "按你觉得最好的直接开始", "just build it").
4. The task is small, single-purpose, and has one obvious execution path.

## 3. Focused Decision-Tree Interview (1–2 Rounds Max)

When genuine architectural, scope, audience, or quality-bar forks exist, call `ask_user_question`:
- **2–4 high-leverage questions per round**, at most **2 rounds** total (follow up with a second round only if an answer opens a real downstream branch).
- **Walk the real decision tree**: focus exclusively on choices that materially change the deliverable or workflow topology:
  - Target audience, tone, or core thesis/priority
  - Concrete deliverable scope, format, or interactivity boundaries
  - Visual/architectural direction or tradeoff (speed vs thoroughness, single-path vs parallel exploration)
  - Hard constraints, acceptance criteria, or off-limits files/dependencies
- **Structured options + recommendation**:
  - Give **2–4 crisp, concrete choices** per question.
  - Put your recommended option **first**, prefixed with `(Recommended)`, and include a short plain-language `description` stating the concrete tradeoff or why it fits best.
  - Keep `header` short (1–4 words) and `question` direct and conversational.
  - Remind yourself that DSH's native `ask_user_question` card already lets the user pick a preset OR type a custom free-text answer — do not add a redundant `"Other"` choice.
- **Plain human language**: follow `clear-expression` — zero jargon, zero internal workflow codes, zero coined pseudo-literary terms.

## 4. Converge and Build Atomically

Once the key decisions are aligned (or if the user answers briefly / delegates the rest):
1. Do **not** drag out extra confirmation turns.
2. Summarize the confirmed design decisions concisely inside the entry Task Input node (`## @task_input`) so every downstream subagent sees the exact aligned brief.
3. Atomically compile and launch the canvas workflow (`compile_graphdown` or `compile_python`) in the same turn, then yield for execution.
