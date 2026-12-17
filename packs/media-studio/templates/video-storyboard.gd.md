---
canvas: Media Storyboard Pipeline
packs: [media-studio]
auto_run: false
skills:
  group:text: []
  group:media: []
  group:agent: []
---

## graph
brief:story-brief "Story Brief"
style:style-guide "Style Guide"
hero:asset-frame "Hero Reference"
[brief, style, hero] -> director:media-director "Shot Director" => shot_brief:record "Shot 01 Prompt"
shot_brief -> shot_01:media-shot "Shot 01 Render"
style --style-ref--> shot_01
hero --identity-ref--> shot_01
[shot_01, style] -> auditor:media-auditor "Media Auditor" => master:episode-master "Episode Master"

## @director
Write a concise visual shot description grounded in the story brief, style guide, and hero reference.

## @auditor
Inspect the rendered shot media and write an objective continuity and quality assessment for the master card.
