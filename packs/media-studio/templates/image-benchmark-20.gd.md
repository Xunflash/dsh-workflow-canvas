---
canvas: 20-Case Photoreal 3D Anime Image Benchmark
packs: [media-studio]
auto_run: false
skills:
  group:text: []
  group:media: []
  group:agent: []
---

## graph
style:style-guide "Photoreal 3D Anime Style Guide" (frozen)

@for n in 1..20 {
  case_{n}:asset-frame "Case {n}" (lane="gpu")
  style --style-ref--> case_{n}
}

## @style (data)
{"aspectRatio":"1:1","resolution":"1k","palette":"Photoreal 3D Anime UE5 grounded cinematic still"}
