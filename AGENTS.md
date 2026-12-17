# Agent Rules

- Stay inside the active worktree. Never modify other checkouts, live DSH instances, supervisor `dsh`, or runtime `.ai-theater` state.
- Never trigger live paid image/video generation unless explicitly requested in the current turn.
- Do not use the canvas product to develop this repository.
- Verify with `npm run check:quality`, `npm run verify`, and `npm test` (or `node` directly if `npm` is not on `PATH`). Report unrun or failed checks honestly.
