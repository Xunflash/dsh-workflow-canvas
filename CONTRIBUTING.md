# Contributing

Thanks for working on DSH Workflow Canvas. The kernel stays small on purpose: six built-in node types and four edge roles. Domain behavior belongs in a skill pack, not in a new special case inside the scheduler.

Participation follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## What you need

- Node.js 22 or newer. The CI workflow also runs the same checks on Node.js 24.
- npm, and a clean install from `package-lock.json` (`npm ci`).
- The DSH host only if you load the plugin or run the two tests CI skips without it (`test/lead-boundary.test.js` loads the plugin entry; `test/worker-image-tool.test.js` calls the host image helper). `index.js` and `src/service.js` resolve host modules lazily through `src/runtime/host-imports.js`. The static gates, `npm run verify`, and the standalone test subset do not need that host.

## Workflow

1. Branch from the current default line. CI runs on pushes to `main`, `feat/**`, `fix/**`, and `refactor/**`, and on every pull request. A `feat/…`, `fix/…`, or `refactor/…` branch name matches that push filter.
2. Keep one concern in one change. A kernel change and an unrelated pack rewrite should not share a commit.
3. Add or update a test next to the behavior you changed. Pack contracts are covered from `test/skill-packs-and-minimal-kernel.test.js`; Graphdown and the Python DSL have their own suites.
4. Run the gates below before you open a pull request.
5. Keep behavior verified by tests and lints rather than narrative status logs.

## Quality gates

`npm run check:quality` is the required static gate. It runs, in order:

1. `node scripts/quality-lint.mjs` (ESLint)
2. `node scripts/quality-comments.mjs` (JavaScript, CSS, and HTML must contain no source comments)
3. `node scripts/quality-lint.mjs --unused-locals`
4. `node scripts/check-import-cycles.mjs` (import cycles and layer boundaries)
5. `node scripts/check-repo-hygiene.mjs` (tracked runtime stores, secrets, pack manifests, and the `AGENTS.md` size budget)
6. `node scripts/check-skill-mirrors.mjs` (skill-mirror parity)
7. `node --test scripts/quality.test.mjs` (quality-tool tests)
8. `node scripts/check-doc-links.mjs` (relative doc links and the private-path leak scan)

Do not silence a finding by adding a comment. The comment check will fail, and a comment is the wrong fix anyway.

`npm run verify` runs `node verification/check-canvas.mjs --strict --mutations`. A `PASS_WITHIN_BOUNDS` result means the declared finite models found no counterexample. It is not a proof of the whole host, of live child agents, or of media generation.

`npm test` runs `node --test test/`. CI runs that full command only when `@deepseek-ai/dsh` is installed. Without the host, CI runs every `test/*.test.js` file except `test/lead-boundary.test.js` and `test/worker-image-tool.test.js`.

`npm run check:dead-code` does not prove an export is unused. Package exports, DSH lifecycle hooks, RPC handlers, and plugin registration are live entry points.

## Module boundaries

| Area | Keep it here |
| --- | --- |
| Built-in node types | `record`, `agent`, `lead`, `team`, `skill`, `folder` in `src/node-types.js` |
| Edge roles | `source`, `feedback`, `skill`, `target` in `src/logic.js` |
| Domain node types, edge types, roles, cards, templates | `packs/<id>/canvas.json` with `"kind": "theater-skill-pack"` and `"version": 1` |
| Pack scripts and skills | `packs/<id>/scripts/` and `packs/<id>/skills/<name>/SKILL.md` |
| Pack discovery | `src/canvas/skill-packs.js` |
| Script execution | `executor: "skill-script"` via `src/runtime/skill-script-executor.js` |
| Authoring languages | `src/canvas/graphdown.js` and `src/canvas/python-dsl.js` |
| Scheduling, loops, recovery | `src/logic.js` and `src/workflow/` |

A new video, coding, or research concept should be a pack declaration. Do not add it as a seventh built-in node type or a fifth edge role. Pack role tools cannot exceed the base role's tool list (`src/canvas/graph-types.js`).

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
feat(scope): add something users can call
fix(scope): correct a broken behavior
docs(scope): change documentation only
```

`feat`, `fix`, `docs`, `test`, `refactor`, and `chore` are the types to use. Put the area in the scope (`media-studio`, `service`, `graphdown`). The subject is an imperative sentence and stays under about 72 characters. The body should say what changed and what you actually ran.

Do not commit `node_modules/`, `*.tmp`, `.ai-theater/`, `.media-gateway.json`, `.shot-qa.json`, `.env`, or `.env.*` other than `.env.example`. `.gitignore` ignores those paths. `scripts/check-repo-hygiene.mjs` rejects them if they are tracked.

## Pull request checklist

- The change stays inside the kernel boundary above, or it lives entirely in a skill pack.
- `npm run check:quality` passes.
- `npm run verify` passes, and any bounded failure is explained with the counterexample rather than deleted.
- Portable tests for the change pass. `npm test` passes when you have the DSH host.
- New or changed behavior is named in the matching doc, with the source file and symbol.
- No source comments were added to implementation, tests, or tooling.
- No secrets, local host paths, or private endpoints are in the diff.
- The commit subject follows Conventional Commits.
