---
name: visual-bible-casting
description: Lock visual identity across an entire series using clean single-subject studio portraits for characters, empty establishing plates for locations, and isolated macro shots for hero props with bounded reference budgets.
---

# Visual Bible Casting

Prevent face drift, wardrobe swapping, and prop mutations by freezing clean, unambiguous single-subject studio portraits before any video shot renders.

## Single-Subject Asset Prompt Standards

1. **Characters (`assetRole: "character"`, `3:4`)**:
   - **NEVER write `"character sheet"`, `"casting sheet"`, `"reference sheet"`, `"model sheet"`, `"turnaround"`, or `"wrist/cuff large enough to read"` in the image prompt** — image models interpret those words literally and render multi-figure turnaround grids, floating cloth swatches, zoomed hand insets, or face-cropped close-ups!
   - Always start with `"Single centered studio portrait photograph of ONE person standing head-to-knees, face and upper body clearly visible, plain solid neutral slate-grey studio backdrop, even soft studio light, single continuous image, zero collage, zero insets, zero fabric swatches, zero text or watermark."`
   - For a mystery character intentionally hidden from behind, write `"Single centered full-length photograph from straight behind of ONE person standing facing directly away from camera, back of head and dark suit shoulders only, plain solid neutral slate-grey studio backdrop, single continuous frame, zero second figure, zero profile."`
   - Give every character 3 unmistakable silhouette/color/wardrobe anchors visible at portrait distance; put tiny engraving/micro-detail close-ups into dedicated `assetRole: "prop"` cards instead of asking a character portrait to zoom onto a wrist or finger.
2. **Hero Props (`assetRole: "prop"`, `1:1`)**:
   - Isolated macro studio shot on clean dark charcoal backdrop showing key mechanical or material details (e.g., a weathered heavy iron wrench or a cracked antique brass compass).
3. **Locations (`assetRole: "location"`, `16:9`)**:
   - Empty wide architectural establishing frame with **NO people** and **NO unwanted windows, calendars, or readable signage** unless explicitly scripted, so video models inherit spatial layout and lighting contrast cleanly.
4. **Reference Budget**:
   - Keep `<= 3` reference images per `media-shot` (`<Picture 1>`, `<Picture 2>`, `<Picture 3>`) to avoid identity dilution and stay within GPU memory limits.
