# Changelog

All notable changes to this kernel are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The public open-source release is milestone `v0.1.0`. [`package.json`](package.json) keeps the DSH host plugin version at `1.0.0`.

## [Unreleased]

## [0.1.0] - 2026-12-17

Initial public release of the minimal canvas kernel. Domain workflows live in skill packs.

### Added

- Six built-in node types: `record`, `agent`, `lead`, `team`, `skill`, and `folder`. Four edge roles: `source`, `feedback`, `skill`, and `target`. Domain names stay in pack declarations.
- Skill Pack discovery for `theater-skill-pack` version 1 (`nodeTypes`, `edgeTypes`, `agentRoles`, `templates`, `scripts/`, `skills/`). Bundled packs are `packs/coding-workflow` (4 node types, 3 edge types, 2 roles, 1 template) and `packs/media-studio` (13 node types, 5 edge types, 5 roles, 4 templates, 9 scripts, 6 nested skills).
- Graphdown and Python DSL compile and export. Both produce `theater-orchestration` version 1 and do not execute the source. The Python entry points are `compilePythonToOrchestration` and `decompileOrchestrationToPython`.
- Native storyboard-to-production expansion in `packs/media-studio/scripts/expand_storyboard.mjs`.
- Five bundled agent skills under `agent/`: `theater-canvas`, `workflow-builder`, `graph-loop`, `plan-interview`, and `clear-expression`.
- Open-source `README`, `LICENSE`, `CONTRIBUTING`, `SECURITY`, `CODE_OF_CONDUCT`, and this changelog.
- GitHub Actions for Node.js 22 and 24. Pushes run on `main`, `feat/**`, `fix/**`, and `refactor/**`; every pull request runs too. Issue forms, a pull-request template, and Dependabot (npm and GitHub Actions, weekly) ship under `.github/`.
- `npm run check:quality` runs eight gates: ESLint, the source-comment ban, unused locals, import cycles and layer boundaries, repo hygiene (including the 2,048-byte `AGENTS.md` budget), skill-mirror parity, quality-tool tests, and relative doc links plus the private-path leak scan.
- Bounded formal verification: `npm run verify` runs `verification/check-canvas.mjs --strict --mutations`. A pass is `PASS_WITHIN_BOUNDS` for the declared finite models, not a whole-system proof.

### Changed

- `src/service.js` is the theater facade. Media publishing, the skill catalog, project helpers, node execution, graph and project mutations, worker-tool bridging, and import/export live in `src/service/`.
- `src/logic.js` re-exports normalize, graph operations, hashing, persistence, query, and scheduling from `src/logic/`.
- Graphdown and the Python DSL are split into parser, compiler, decompiler, and shared modules, including pack expansion and `when`, `until`, `lane`, and feedback edges.
- Domain node types stay in skill packs. The kernel does not ship a seventh built-in node type.
- Bundled skills have a single source under `agent/`. Repo hygiene rejects a tracked duplicate skill mirror.

### Fixed

- Import acyclicity and layer-boundary checks (`scripts/check-import-cycles.mjs`) fail the quality gate on a cycle or a forbidden cross-layer import.
- Repo hygiene and the `AGENTS.md` prose budget (`scripts/check-repo-hygiene.mjs`) reject tracked runtime stores, secret files, and an instructions file over 2,048 bytes.
- Child sessions are rejected on lead-control RPCs with `canvas-lead-required`, including graph mutation, import and export, generation, `claimProject`, and lead messaging.
- Invalidating a reader also clears a non-frozen `skipped` target (`stopReaders` in `src/service.js`). `patchNodes` and `saveProject` re-evaluate skips and can resume a completed loop when a skipped node becomes idle.
- `dispose` awaits `drainLeadSkillSyncs` in `src/workspace.js`, so an in-flight lead-skill copy, including one queued during cleanup, finishes before the service drops its writers.
- `packs/coding-workflow/scripts/run_checks.mjs` syntax-checks declared JavaScript files and, in verify mode, runs declared `*.test.js` files.
- A `skill-script` node no longer retriggers itself. `claimProject` is exposed over RPC. Host module lookup goes through `src/runtime/host-imports.js`.
- Workspace media publishing sniffs artifacts up to 512 MB (`ARTIFACT_MEDIA_BYTES` in `src/service/media-publisher.js`).
- Unused internal scripts (`assemble-video.mjs`, `canvas-ui-preview.mjs`, `dsh-user-trial.mjs`, and `storyboard-worker.mjs`) are not part of the public tree.

[Unreleased]: https://github.com/Xunflash/dsh-workflow-canvas/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Xunflash/dsh-workflow-canvas/releases/tag/v0.1.0
