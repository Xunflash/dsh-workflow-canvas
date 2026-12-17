## Summary

What changed, and which area it belongs to (`kernel`, `graphdown`, `coding-workflow`, `media-studio`, `docs`, or another scope from [CONTRIBUTING.md](../CONTRIBUTING.md)).

## Motivation

Why this change is needed. Link the issue when there is one.

## Kernel vs skill pack boundary

- [ ] This stays inside the kernel (six built-in node types and four edge roles), or it lives entirely in a skill pack.
- [ ] Domain behavior was not added as a new built-in node type or a fifth edge role.

## Verification

- [ ] `npm run check:quality`
- [ ] `npm run verify`
- [ ] Portable tests for this change pass. `npm test` passes when the DSH host is available.
- [ ] No source comments were added to implementation, tests, or tooling.
- [ ] No secrets, local host paths, or private endpoints are in the diff.

Commands actually run, and any bounded result or host-only skip:

```text

```
