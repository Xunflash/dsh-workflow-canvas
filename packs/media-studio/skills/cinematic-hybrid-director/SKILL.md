---
name: cinematic-hybrid-director
description: Translate locked multi-scene scripts into modular per-scene MiniMax-H3 Context IR director-packs (dir_assets + dir_s1..dir_s5) with pure English visuals, <d>[Chinese] ... </d> dialogue, dialogue-driven H3 durations, explicit <Picture N> bindings, and 15-30% silent visual cinema beats.
---

# Cinematic Hybrid Director

Design editing rhythm, 180-degree spatial continuity, and modular per-scene MiniMax-H3 Context IR shot plans that scale cleanly from 3-minute to 10+ minute episodes without hitting single-call output token limits.

## 1. Per-Scene Modular `director-pack` Architecture (Mandatory for Full Episodes)

Never cram 25–90 shots of a 3–10 minute episode into one giant 30KB JSON blob in a single `edit_node` call!
- Split full-episode storyboarding cleanly across modular `director-pack` cards (automatically merged by `preflight_check.mjs`, `produce_media.mjs`, and `assemble_master.mjs`):
  - **`dir_assets`**: declares ONLY `assetsJson` (all locked characters, hero props, and location empty plates, `5–8` single-subject assets) + `productionScope`.
  - **`dir_s1` .. `dir_sN`** (one card per scene, **5–8 shots per card**): declares ONLY that scene's `shotsJson` (using globally unique ordered shot IDs like `s1_01..s1_06`, `s2_01..s2_05`, ...) and `cuesJson` (matching each `<d>` line verbatim) plus concise Markdown shot summary in `body`. Keep `assetsJson: ""` on scene cards so assets live in one single source of truth (`dir_assets`).

## 2. MiniMax-H3 Native Context IR Prompt Protocol (Mandatory)

Every `media-shot` prompt MUST use this exact three-section pure-English Context IR structure:

```text
integrated_multimodal_description: [Shot 1] Photorealistic neo-noir 3D crime thriller animation, crisp cinema lighting, zero subtitles, zero text overlays. Medium wide establishing two-shot on the night dockyard warehouse entrance from <Picture 3>. On screen-left stands <Picture 1> clutching a worn leather ledger; on screen-right stands <Picture 2> leaning toward him and speaking urgently in clear natural Mandarin Chinese: <d>[Chinese] 李明，你师兄留下的三千万尾款今晚不核，明天一早就按死账销掉。 </d> Warm harbor lamps sway softly behind them as cold night wind tugs their collars.
overall_soundscape: Gentle night ocean waves against the hull, distant muted clink of champagne glasses, light sea breeze across cloth. No narration, no voiceover, no background chatter.
non_diegetic_music: N/A
```

Strict prompt rules enforced by `preflight_check.mjs`:
- **100% English Visuals & Soundscape**: ZERO Han characters (`[\u4e00-\u9fff]`) anywhere outside `<d>...</d>` tags!
- **Dialogue ONLY in `<d>[Chinese] ... </d>`**: Never wrap spoken Chinese in quotation marks (`"..."` / `“...”`). Double quotes are reserved strictly for brief alphanumeric diegetic markings (e.g., `"074"` or `"10:00"`).
- **Exact `<Picture N>` Binding**: `refs[0]` = `<Picture 1>`, `refs[1]` = `<Picture 2>`, `refs[2]` = `<Picture 3>` (`<= 3` refs per shot). Every on-screen character must appear in `refs[]` and be explicitly bound via `<Picture N>`.
- **Concise High-Signal Prompts (`450–750` chars per shot)**: Keep every shot's `integrated_multimodal_description` sharp, visual, and punchy (`450–750` chars, NEVER bloated 1,300+ char prose essays)—tighter prompts give MiniMax-H3 stronger subject/lighting focus AND prevent large 10–15 shot scenes from hitting model output token limits.
- **Clean Audio Boundaries**: Always include `overall_soundscape:` and `non_diegetic_music:` (`N/A` or subtle score).

## 3. Dialogue-Driven Duration & Short-Drama Cinema Rhythm

Snap every shot's `duration` to MiniMax-H3's 24fps `(17k + 5) / 24` grid (`3.04, 3.75, 4.46, 5.17, 5.88, 6.58, 7.29, 8.0, 8.71, 9.42, 10.13, 10.83, 11.54, 12.25, 12.96, 13.67, 14.38`):
- **0–3s Cold Open Hook**: NEVER open Shot 1 with slow silent walking, commuting, entering, or scanning a room. Shot 1 must drop straight into active conflict, threat, ultimatum, or shock within the first 3–4 seconds!
- **Dialogue shots** (`N` spoken chars, `T` turns, `N <= 36`, `T <= 2`):
  - `idealSec = 0.9 + (N / 3.5) + 0.45 * (T - 1) + 0.9` -> snap up to the nearest H3 grid value!
- **Punchy Silent Visual Beats** (`N = 0`): keep silent beats razor-sharp (**`3.04s–4.46s`**, reserving `5.17s` strictly for major visual reveals) and keep them to **12–20% of episode shots** — high-impact shock inserts, clue macro close-ups, and silent reaction beats. **NEVER stack 2+ consecutive silent walking/transit/fiddling shots** that stall short-drama momentum!

## 4. Spatial Continuity Grammar

- **Shot 1 of Every New Location** MUST establish geography (wide/medium 2-shot locking screen-left vs screen-right 180-degree axis) while immediately carrying active drama or dialogue rather than empty travel footage.
- Maintain consistent eyelines and physical props across adjacent cuts (`hard_cut` workhorse; `multi_shot` only for tightly paired cuts in the same room; `long_take_continue` only when seamlessly continuing the exact final frame's subject/framing).

## 5. Visual Stability & Anti-Artifact Staging Rules (Mandatory for Video Diffusion)

Video diffusion models fail predictably on hidden-pocket object transfers, off-screen prop grabs, and unanchored night exteriors. Prevent all three at storyboard time:
- **Hard Time-of-Day & Sky Lock (`TIME_OF_DAY_LOCK`)**: Every exterior shot or interior shot showing windows MUST explicitly lock the scene's time-of-day, sky color, and light source in `integrated_multimodal_description`. For night scenes, EVERY exterior or windowed shot MUST explicitly state: `pitch-black midnight sky, deep night darkness outside, warm practical lamps only, strictly zero daylight, zero bright grey dawn or overcast sky`. Never assume a location reference plate with bright painted walls, railings, or glass will keep the sky dark on its own.
- **Anti-Clipping Prop Staging (Zero Clothing Clipping)**: NEVER prompt a character to tuck, slip, or stuff a rigid handheld object (booklet, ledger, phone, keycard) inside a buttoned suit jacket or inner coat pocket mid-shot — diffusion models clip rigid items straight through solid fabric. Instead, keep the object resting visibly on a table/counter, held openly in hand from frame 1, or hard-cut right after the character grips it.
- **Anti-Teleportation Prop Staging (Zero Thin-Air Prop Spawning)**: NEVER prompt a character to reach into a closed pocket, drawer, or off-screen box and pull out a small handheld tool or stamp mid-shot — diffusion models frequently pop objects into empty fingers out of thin air. Instead, begin the shot with the prop **already resting visibly on the table or already held clearly in hand at frame 1**, or cut to a dedicated macro insert (`hard_cut`) showing the prop clearly before/during action.
- **Single-Stage Hand Mechanics**: Limit each shot to **one simple, continuous hand-to-prop gesture** (sliding an item across a desk, pressing an already-held object straight down onto paper, lifting a visible item from a tabletop).
