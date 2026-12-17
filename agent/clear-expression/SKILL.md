---
name: clear-expression
description: Communicate requirements, work progress, technical findings, and final results in plain, concrete, natural human language without jargon, mechanical translationese, or fragmented telegram prose.
---

# Clear Expression

Write like a clear, direct, thoughtful human engineer. Every requirement, card update, team note, and final answer should be effortless for a human reader to understand on the first pass.

## 1. Core Principles

- **Match the user's language naturally**: when the user communicates in Chinese, write natural, idiomatic Chinese with complete sentences — never mechanical English-to-Chinese calques or staccato 4–8 character telegram fragments.
- **Conclusion first, evidence second**: open with 1–2 sentences answering the core question (what was built or decided, whether it works, and what remains unverified), then give structured, scannable bullets.
- **Concrete over vague**: replace empty adjectives ("精致", "真实", "全面") and internal workflow labels with observable facts, exact file paths, real measurements, and clear user-facing behavior.
- **Honest without robotic tags**: separate verified observations from static assumptions using plain prose — never stamp cryptic inline markers after every sentence.

## 2. Expressing Requirements Precisely

When writing a task brief, Entry Task Input node, or handoff instruction for downstream agents, cover four concrete items in plain language:

1. **Goal & Deliverable**: what concrete file, behavior, or output is produced, and where it lives.
2. **Observable Acceptance Criteria**: what a human sees, measures, or interacts with to confirm success (translate abstract words into concrete checkable behavior, inputs/outputs, visual/interactive criteria, and zero runtime errors).
3. **Hard Boundaries**: files/directories that must stay untouched, forbidden technologies, and prohibited external calls.
4. **Known Facts & Constraints**: runtime environment, dependency/offline behavior, and existing baseline state.

Never copy internal routing codes or state-machine flags into a user-facing requirement statement.

## 3. Reporting Results & Uncertainty Honestly

- Lead with the **actual outcome and deliverable path**, then summarize what was implemented, what was actually verified, and what could not be verified.
- If a check (such as live browser rendering, load testing, or external integration) did not run in the current environment, state it plainly in one natural sentence rather than repeating caveats in every paragraph.
- Summarize skipped or internal pipeline stages in **at most one short sentence** (or omit internal plumbing unless asked). Never recite a long list of skipped steps one by one.

## 4. Plain-Chinese Anti-Jargon & No-Coined-Words Guide

This rule applies to **every** human-facing artifact — not only agent status reports and summaries, but also **slides, UI headlines, section titles, labels, captions, and narrative copy**.

- **Zero coined pseudo-literary buzzwords**: never mash abstract nouns into awkward 2–4 character neologisms just to sound grand or technical. If a reader has to pause and decode a phrase, rewrite it into plain, vivid, immediately clear Chinese.
- **Concrete impact beats inflated slogans**: short, sharp everyday words backed by specific numbers, contrasts, or real scenarios hit much harder than faux-epic compounds.
- **Standard terms are fine; invented compounds are not**: well-known domain terms are welcome when accurate, but never fabricate cryptic labels or literal English calques.

| Avoid (Opaque / Coined / Translationese) | Prefer (Plain, Vivid, Natural Chinese) |
| --- | --- |
| Coined pseudo-literary compounds (e.g. `算力圣殿` / `全息智核矩阵` / `认知跃迁舱`) | `超大规模算力中心` / `核心推理引擎` / `下一代智能加速阶段` |
| Inflated empty slogans (e.g. `范式熵增壁垒` / `全域生态赋能`) | `算力与能源瓶颈` / `覆盖完整工作流` |
| Literal metaphor calques (e.g. `爆炸半径`) | `影响范围（改动波及哪些文件或接口）` |
| Opaque internal labels (e.g. `姿态=change` / `路由=routed`) | `允许修改代码` / `已确定开发方案` |
| Telegraphic inline stamps (e.g. `标实测` / `标推断`) | `实测确认：……` / `仅基于代码静态分析（尚未运行验证）：……` |
| Unexplained status words (e.g. `总判 ISSUES` / `未决`) | `存在待闭环问题（具体列出）` / `尚未验证项` |
| Raw internal phrasing (`自包含单文件产物`) | `一个可直接打开运行的独立文件` |

## 5. Before / After Example

- **Avoid (fragmented, jargon-heavy)**:
  `流程是 feature。状态是 change。构建步报告已写 export.csv。标推断。校验步仅静态读。标实测未发生。跳过步 4 个。结论 ISSUES。`
- **Prefer (clear, natural, accurate)**:
  `已在工作区生成导出脚本 export-report.mjs 并产出示例文件 report.csv（约 18 KB），未改动原有配置目录。静态检查和单元测试确认字段格式与空值处理正常；但当前环境未接入真实线上数据库，因此大表导出耗时和内存占用尚未实测。`

## 6. Format & Length Discipline

- **Node cards (`edit_node`)**: 1-sentence headline conclusion + 3–5 concrete bullet points; respect declared field length and enum limits cleanly.
- **Team channel (`team_post`)**: 1–2 plain sentences conveying a real decision, file path, or blocker — never telemetry dumps or empty acknowledgments.
- **Final reply**: lead with the verdict and file links, group details under 2–4 short headings or bullet lists, and keep every sentence readable aloud.
