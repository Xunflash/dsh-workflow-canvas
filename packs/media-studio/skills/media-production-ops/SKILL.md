---
name: media-production-ops
description: Execute pluggable image/video/mastering pipelines with content-hash caching, exact <Picture N> reference ordering, post-render Chinese ASR audio intelligibility QA, ASR-aligned subtitle mastering, contact-sheet visual QA, and zero-idle GPU discipline.
---

# Media Production Ops

Operate reliable, cost-controlled media generation with objective visual AND audio quality verification.

## 1. Content-Hash Caching & Deterministic Reference Ordering

- Every `asset-frame` and `media-shot` writes a `.hash` sidecar storing the SHA-256 fingerprint of its resolved prompt, model parameters, seed, and ordered upstream reference file hashes.
- `produce_media.mjs` uploads reference images strictly in `director-pack` `refs[]` order so `refs[0]` is always `<Picture 1>`, `refs[1]` is `<Picture 2>`, and `refs[2]` is `<Picture 3>`.
- When an auditor flags a single defective asset or shot and the director revises only that entry in `director-pack`, only that node re-renders while all passing sibling nodes hit cache (`0s`, `0 GPU cost`).

## 2. Original Workflow Defaults & Immediate Per-Shot Auto-QC (`maxAutoRegen <= 1`)

- **Preserve Original MiniMax-H3 Sampler & LoRA Defaults**: Keep standard drama renders on the unmodified original workflow defaults (`steps: 12`, `sparse_tau: 1.3`, `use_tst: false`, base Turbo LoRA `0.80`; combat LoRAs `0.65 / 0.35 / 0.35` enabled only when `action_mode: true`). Avoid over-tuning sampler parameters unless explicitly diagnosed on a specific shot.
- **Immediate Per-Shot ASR + Multimodal Visual QA (`shot_visual_qa.mjs`)**: Immediately after EACH `external` `media-shot` arrives from the GPU (while the model is still warm, before unloading VRAM):
  1. `produce_media.mjs` generates the 3×3 9-frame contact sheet (`<id>_qa.png`) and runs local Chinese speech transcription (`transcribe_audio.py` via `faster-whisper` with Silero VAD and word timestamps), saving `<id>.asr.json` and `output.audioQa`.
  2. When multimodal QA is fully configured, `produce_media.mjs` immediately sends the 9-frame contact sheet AND the shot's upstream `loc_*` lighting reference plate to evaluate day/night sky consistency, prop clipping/teleportation, burned-in captions, studio backdrop bleed, and spatial staging, saving `<id>.vqa.json` and `output.visualQa`. Configuration comes from the workspace `.shot-qa.json` keys `baseUrl`, `apiKey`, and `model`, or from `SHOT_QA_BASE_URL` / `SHOT_QA_API_KEY` / `SHOT_QA_MODEL` (aliases `MEDIA_STUDIO_QA_BASE_URL` / `MEDIA_STUDIO_QA_API_KEY` / `MEDIA_STUDIO_QA_MODEL`). Environment values override the file. All three values are required, and there is no built-in gateway or model; if any value is missing, visual QA is skipped with `visual-qa-not-configured`.
  3. **Budget-Capped Auto-Regen (`maxAutoRegen: 1`, hard-capped at `<= 1`)**: If either `audioQa.status === 'fail'` or `visualQa.verdict === 'retry'`, `produce_media.mjs` automatically injects the English visual/staging `promptPatch` (preserving `<d>[Chinese] ... </d>` verbatim), bumps `seed`, and regenerates that shot **at most ONCE** before unloading VRAM and moving on.
- `assemble_master.mjs` builds `master_subtitles.srt` strictly from the **actual measured post-render speech timestamps** (`speechSyncMode: "asr_aligned"`), snapping scripted Chinese text onto real spoken onset/offset windows so subtitles match audio to the millisecond rather than using pre-render guesses.

## 3. Joint Visual + Audio QA Rubric (`media-auditor`)

- **Asset QC (`asset_qc`)**: inspect every generated image directly with `read_image`. Verify single subject, clean backdrop, sharp face/details, required visual anchors, and zero text/watermarks.
- **Shot QC (`shot_qc`)**: inspect EVERY shot's `contactSheetPath` with `read_image` **AND** inspect `output.audioQa` / `output.asrText`:
  - Visual check: character identity lock, 180-degree spatial continuity between adjacent shots, zero unwanted burned-in captions or printed prompt words on props, clean anatomy.
  - Audio check: verify `audioQa.status !== 'fail'` (scripted Mandarin dialogue spoken clearly with zero extra narrated stage directions or gibberish; silent shots remain speech-free). Any shot with `audioQa.status === 'fail'` or visual continuity break MUST receive `verdict: "revise"` with exact shot ID and fix instructions.
- **Release Audit (`release_audit`)**: inspect `master_contact_sheet.png` via `read_image` AND check `episode-master` telemetry (`1920x1080`, `24fps`, `speechSyncMode === "asr_aligned"`, A/V delta `< 0.25s`, clean subtitle timing & audio QA across all clips). Never mark `pass` without checking both visual frames and audio alignment metrics.

## 4. GPU Cost Discipline

- Serialize GPU nodes with `(lane="gpu")` and unload VRAM (`POST /admin/unload`) between heavy video renders.
- Use NVIDIA L4 (`2.33 CU/hr`) for image-sheet batches or 1–3 clip patches; queue Blackwell G4 (`11.20 CU/hr`, 96GB VRAM) for multi-shot batches; verify `Usage rate: 0.00/hr` and `Active assignments: 0` immediately after delivery.
