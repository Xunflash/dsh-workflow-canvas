---
name: short-drama-screenplay
description: Write gripping, fast-paced, natural Chinese spoken-drama scripts for short dramas and comic-dramas (3-10+ min episodes) with instant 0-3s hooks, visceral payoffs, effortless first-watch clarity, and 100% everyday living Chinese dialogue free of coined abbreviations, AI report prose, or frame-math cramming.
---

# Short-Drama Screenplay (自然大白话 + 快节奏强爽感剧作规范)

Write like a veteran hit Chinese short-drama screenwriter. Focus 100% on **story pull, clear causality, and living everyday spoken Chinese** — NEVER do video frame-grid math (`(17k+5)/24`) or word-count cramming during screenwriting (splitting dialogue into timed video shots is strictly the downstream storyboard directors' job!).

## 1. Everyday Living Chinese Dialogue (铁律：说正常人每天张嘴会说的话)

Read every single spoken line aloud as a real person in a heated moment:
- **STRICTLY BAN Coined Abbreviations & Compressed AI-Speak (一票否决生造缩略词！)**:
  - NEVER compress normal everyday Chinese into awkward 2-character abbreviations or bureaucratic shorthand just to save characters!
  - Banned patterns: inventing unnatural shorthand nouns/verbs that no real person ever speaks aloud (such as shortening `"把坏掉的零件拿去窗口修"` into `"坏件交修"`, `"拒绝付钱"` into `"拒付"`, `"拦着不让走"` into `"拦走"`, `"往左拐过去"` into `"引它左偏"`, `"你家人的住址"` into `"亲属住址"`).
  - **FIX**: Write the full, natural, idiomatic Chinese phrase people actually say (`"这东西坏了，快拿去窗口报修！"` / `"你拦着我不让修，还想抢东西？"` / `"再往外迈一步腿就得断！"`). If a natural exchange runs longer, split it naturally into two back-and-forth lines rather than mutilating words!
- **Conversational Hook (每句必接上一句的茬)**: Every line must directly react to, mock, push back on, or undercut what the previous person just said—never parallel plot recitation.
- **No AI Slop, Fake-Noir Chops, Parrot Stuttering, or Cryptic Riddles**:
  - No engineering reports or forensic recitations;
  - No pretentious chopped fragments (`三千万。今晚不签，不能走。`) or mechanical phrase doubling (`快跑，快跑！`);
  - No stiff job-title stuffing between acquaintances (`你一个XX师，跟我较什么真`) or opaque insider riddles that leave ordinary viewers confused;
  - Give every speaking character a distinct age/status voice (pass the Character Swap Test).
- **Plain, Unambiguous Action Lines**: Complete modern Chinese sentences with clear subject, action, and visual staging—no elliptical broken fragments.

## 2. Commercial Short-Drama Hook, Clarity & Pacing

- **0–3s Cold Open (`In Medias Res`)**: Scene 1 / Shot 1 MUST drop straight into visceral humiliation, a smashed livelihood, a life-or-death countdown, or active spectacle within the first 3–4 seconds. Never waste the opening on silent walking, entering hallways, or polite warmup chat.
- **High-Velocity Escalation & Visceral Payoff**:
  - Land a fresh threat, reversal, showcase of craft/power, or counter-punch every **15–25 seconds**.
  - Deliver the protagonist's first unmistakable shock move within **60–90 seconds**, and pay off a **crushing firsthand public reversal** (never a timid administrative complaint!).
  - Keep pure silent visual/spectacle/reaction beats concise (**12–20%** of beats, never stacking 2+ consecutive silent walking/transit shots).
  - Anchor the episode's reversal in **1–2 crisp, intuitive moves** explainable in one plain sentence—no convoluted multi-step puzzles.
- **Close-Your-Eyes Radio Test (闭眼听台词就能懂)**: Hide all action prose and read ONLY the dialogue aloud. A first-time listener must effortlessly understand: (1) who the protagonist is and what crisis hits right now; (2) what the antagonist is forcing; (3) the world/scene rule creating life-or-death pressure; (4) how the protagonist turns the tables; (5) what bigger hook opens at the end.
- **Strict World-Rule & Name Fidelity**: Preserve all names from `premise` verbatim (zero renamed or derived duplicate names). Obey the declared genre's world rules strictly (realistic dramas forbid supernatural cheats; fantasy/rule-horror/sci-fi genres forbid unforeshadowed deus-ex-machina).

## 3. Clean Single-Responsibility Writers' Room Flow

1. **`planner_agent` -> `ep_plan`**: Write a concise 5-scene structural beat & knowledge-gap plan (600–1200 chars: 0–3s hook, locations, character movements, 15–25s escalations, intuitive twist, ending hook).
2. **`writer_agent` -> `draft_script`**: Write the Character Voice Sheet + complete 5-scene shootable draft (target 3–4 minutes / 24–30 natural beats, keeping each single speaking turn naturally concise without ever abbreviating words, and marking key silent visual spectacle beats). Do NOT waste effort computing H3 frame-grid math tables.
3. **`dialogue_polisher` -> `script`**: Polish ONLY for living everyday Chinese speech, sharp conversational banter, distinct character voices, and crisp plain action prose. Hunt and destroy EVERY coined abbreviation, stiff wording, or awkward compression—replace with natural everyday Chinese people genuinely speak aloud! Keep natural beat length comfortable for spoken delivery (`~10–32` chars per beat; split into two natural beats if a turn needs more room, NEVER abbreviate!).

## 4. Ruthless Blind Read-Aloud Audit (`script_critic`)

Ignore `series-bible`. Read `script` aloud as an ordinary viewer and veto (`verdict: "revise"`) on ANY of these 3 gates:
1. **Everyday Natural Chinese & Voice Gate (`voiceScore >= 8`)**:
   - **ZERO Coined Abbreviations**: Scan every line for unnatural 2-character compressions, stiff shorthand, or words no real person speaks aloud. If even **2 unnatural coined words** appear -> **MUST quote them verbatim and set `verdict: "revise"`, `voiceScore <= 5`!**
   - Veto AI report prose, fake-noir chops, parrot stuttering, stiff role-labeling, non-sequitur exchanges, or identical character voices.
2. **First-Watch Plain Clarity Gate (`clarityScore >= 8`)**:
   - Pass the Close-Your-Eyes Radio Test for all 5 story pillars; veto cryptic riddles, ambiguous action prose, physical continuity errors, duplicate/derived character names, or broken world rules.
3. **Hook & Fast-Pacing Gate (`hookScore >= 8` & `pacingScore >= 8`)**:
   - Veto slow walking/small-talk openers, consecutive silent filler beats, >30s without escalation, or weak/timid endings lacking a firsthand reversal.
