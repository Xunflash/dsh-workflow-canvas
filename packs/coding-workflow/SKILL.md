---
name: coding-workflow
description: Pluggable Skill Pack for software engineering workflows: spec documents, implementation changes, automated workspace check suites, and independent code audit reports.
---

# Coding Workflow Skill Pack

Use this Skill Pack (`packs: [coding-workflow]` in Graphdown or `packs=["coding-workflow"]` in Python DSL) to build code delivery, refactoring, and verification workflows on top of the minimal canvas kernel.

## Provided Graph Extensions

- **Node Types**:
  - `spec-doc`: architecture and acceptance specification card (`data.phase`).
  - `code-change`: implementation summary card tracking `data.targetFiles`.
  - `check-suite`: executable `skill-script` node running `scripts/run_checks.mjs` to inspect workspace files and emit structured `output.checks` and `data.verdict`.
  - `review-report`: independent code review verdict card (`data.verdict`).
- **Edge Types**: `implements`, `verifies`, `audits` (all grounded on canonical `source` dependency ordering).
- **Agent Roles**: `code-architect` (`planner` base), `code-auditor` (`reviewer` base).
- **Template**: `feature-delivery` (`templates/feature-delivery.gd.md`).
