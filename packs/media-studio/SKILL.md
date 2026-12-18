---
name: media-studio
description: Modular Skill Pack for multi-agent full-season comic-drama and short-film production: 6 composable atomic skills, 3 agent teams with bounded critique loops, zero-GPU deterministic preflight validation, optional human pause checkpoints, SHA-256 content-hash incremental caching, hybrid shot grammar, and seam-aware 1080p mastering.
---

# Media Studio Skill Pack

This Skill Pack extends the minimal `dsh-workflow-canvas` kernel with domain node types, semantic edges, scoped agent roles, deterministic validation & media scripts, and reusable Graphdown templates — with zero domain logic hardcoded into the kernel.

## 1. Six Modular Atomic Sub-Skills (`packs/media-studio/skills/*`)

Attach only the specific atomic skills each agent role needs:
- `series-architect`: Full-season master bible (closed-world rules, betrayal/mole ledger, recurring prop ledger, 12-episode hook waveform).
- `short-drama-screenplay`: Fast-paced 3–10+ minute multi-scene screenplay craft anchored to frozen `series-bible`, featuring 0–3s cold opens, visceral commercial payoffs, 100% everyday living Chinese spoken dialogue (strictly banning coined abbreviations, AI report prose, and frame-math cramming), plain action lines, and blind read-aloud audits.
- `cinematic-hybrid-director`: Hybrid 3-mode shot grammar (`multi_shot` 7–14s native multi-cut, independent `hard_cut`, on-demand `long_take_continue`), English visual-style prefix hygiene (zero accidental subtitle bleed), and structured `director-pack` JSON (`assetsJson`, `shotsJson`, `cuesJson`).
- `visual-bible-casting`: Single-subject studio casting sheets for characters, locations, and hero props (`<= 3` references per shot).
- `drama-preflight-gate`: Deterministic zero-GPU, zero-token validation (`preflight_check.mjs`) blocking dangling IDs, ref overruns, continuation abuse, Chinese style-prefix contamination, and cue timing errors before GPU spend.
- `media-production-ops`: Content-hash incremental caching for surgical single-shot retries, contact-sheet visual QA (`read_image`), seam-aware 1080p mastering, and GPU zero-idle discipline.

## 2. Five-Stage Multi-Team Architecture with Optional Pause Gates

1. **Stage 0 (`@team showrunner_room`)**: `showrunner` drafts `series-bible`; `story_critic` audits via `bible_audit` with bounded `-.feedback.->` loop (`until: bible_audit.data.verdict == 'pass'`).
2. **Optional Pause Checkpoint 1 (`gate_bible:approval-gate`)**: Pause after season bible approval (`decision: "waiting"`, `autoApprove: false`) so the user can review the season arc before episodes start; switch `decision` to `"approved"` (or set `autoApprove: true` for hands-free auto-run) to continue.
3. **Stage 1 (`@team episode_room`)**: `episode_writer` and `cinematographer` produce `ep_plan`, `script`, `style`, and structured `dir_pack`; `story_critic` debates and gates quality via `creative_audit` (`-.feedback.->`).
4. **Stage 2 (`preflight:preflight-check`)**: Deterministic `skill-script` validates `dir_pack` JSON in `< 0.5s` with 0 GPU / 0 LLM tokens; blocking errors feed back to `cinematographer`.
5. **Optional Pause Checkpoint 2 (`gate_production:approval-gate`)**: Pause after preflight passes and before GPU spend (`decision: "waiting"`, `autoApprove: false`); switch to `"approved"` (or `autoApprove: true`) to roll cameras.
6. **Stages 3–4 (`@team production_qc`)**: Serial `(lane="gpu")` `asset-frame` → `asset_auditor` (`read_image`) → `media-shot` → `visual_auditor` (`read_image`) → `episode-master` (seam-aware 1080p FFmpeg with `trim=start_frame=1` and `1/fps` = `41.7ms` triangular audio `acrossfade`) → `release_audit`.

## 3. Automatic `director-pack` Handoff & Content-Hash Caching

- When `asset-frame`, `media-shot`, or `episode-master` nodes omit manual `prompt` / `cuesJson`, their `skill-script` executors automatically read their matching entry from upstream `director-pack.data.{assetsJson,shotsJson,cuesJson}` keyed by node ID.
- `produce_image.mjs` and `produce_media.mjs` write a `.hash` sidecar (SHA-256 of resolved prompt, cutMode, duration, seed, and upstream reference hashes). When `reuseExisting: true`, unchanged nodes reuse artifacts in `< 0.5s`, while any single asset or shot revised after visual QC automatically re-renders in isolation.

## 4. External Gateway Configuration

Keep credentials out of `canvas.json` and orchestration exports. In `mode: "external"`, scripts read `MEDIA_GATEWAY_URL` + `MEDIA_GATEWAY_KEY` or workspace-local `.media-gateway.json`. In `mode: "synthetic"`, scripts produce valid local artifacts with zero network calls.
