---
name: drama-preflight-gate
description: Zero-GPU deterministic preflight checks that merge single or per-scene director-pack cards and enforce English-only visual directions, <d>[Chinese] ... </d> dialogue isolation, dialogue-driven H3 duration bounds (<= 38 chars/clip), valid <Picture N> bindings, realistic 3-10+ min episode budgets, and visual/dialogue rhythm variety before GPU rendering starts.
---

# Drama Preflight Gate

Run deterministic structural validation (`preflight_check.mjs`) after the creative/director team locks one or more `director-pack` cards (`dir_assets` + `dir_s1`..`dir_sN`) and before any GPU node executes.

## Multi-Pack Merging

`preflight_check.mjs`, `produce_media.mjs`, and `assemble_master.mjs` automatically merge all upstream `director-pack` nodes (`assetsJson`, `shotsJson`, `cuesJson`) in deterministic node-ID order so 3–10+ minute episodes split cleanly by scene without monolithic JSON bloat.

## Blocking Errors (`ERROR` -> `verdict: "fail"`)

- Missing upstream `director-pack`, invalid JSON, empty merged `assetsJson`/`shotsJson`, or duplicate shot IDs across scene cards.
- Any asset prompt containing multi-panel collage triggers (`character sheet`, `casting sheet`, `reference sheet`, `model sheet`, `turnaround sheet`).
- Any shot containing **Chinese characters outside `<d>...</d>` tags** (including Chinese visual-style prefixes, Chinese stage directions, or quoted Chinese dialogue `"..."` / `“...”`).
- Any shot packing **more than 38 spoken characters** or **more than 2 dialogue turns** into one clip.
- Any dialogue shot whose declared `duration` is **too short** (`< minSec`) or **too long** (`> maxSec`) relative to its spoken character count at ~3.5 chars/sec.
- Any shot referencing an unknown asset ID, binding `> 3` reference images, or citing `<Picture N>` where `N > refs.length`.
- Any `long_take_continue` shot missing a valid upstream `continueFrom` shot ID, or exceeding continuation budget.
- Any shot duration outside `[1, 15]` seconds or `multi_shot` shorter than `5` seconds.
- Any subtitle cue pointing to an unknown shot or exceeding that shot's declared duration by more than `0.5s`.

## Advisory Warnings (`WARNING` -> non-blocking)

- Any non-continuation shot with bound `refs[]` that omits `<Picture 1>` in its prompt.
- Any shot omitting `overall_soundscape:` or `non_diegetic_music:` sections.
- `productionScope: "full_episode"` with total planned duration `< 180s` (under 3 minutes).
- Talking-head monotony (`> 88%` dialogue shots when `shotCount >= 8`, lacking silent action/reaction/insert beats).
- Sparse fragmented dialogue averaging `< 9` spoken characters across 3+ dialogue shots.
- Over 75% of shots sharing identical duration, or dialogue shots missing `cuesJson` entries.
