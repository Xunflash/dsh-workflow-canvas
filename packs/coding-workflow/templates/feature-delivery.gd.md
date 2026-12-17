---
canvas: Feature Delivery Pipeline
packs: [coding-workflow]
loop: 2
auto_run: false
skills:
  group:text: []
  group:agent: []
---

## graph
brief:record "Task Brief"
brief -> architect:code-architect "Architect" => spec:spec-doc "Implementation Spec"
spec --implements--> builder:developer "Builder" => impl:code-change "Code Change"
impl --verifies--> checks:check-suite "Check Suite"
[spec, impl, checks] --audits--> auditor:code-auditor "Auditor" => report:review-report "Review Report"
report -.feedback.-> builder

## @architect
Read the task brief and workspace files, then produce a concise implementation specification with clear acceptance criteria.

## @builder [checks: auto:node-check]
Implement the requested changes in the workspace, list modified paths in data.targetFiles, and summarize the work.

## @auditor
Inspect the modified files and check-suite output independently. Set data.verdict to pass or revise with concrete evidence.
