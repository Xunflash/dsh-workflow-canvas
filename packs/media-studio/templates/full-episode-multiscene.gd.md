---
canvas: 3-10分钟多场次漫剧正片编剧与分场分镜流水线
packs: [media-studio]
loop: 4
auto_run: false
skills:
  group:text: []
  group:media: []
  group:agent: []
  team:showrunner_room: [series-architect]
  team:writer_room: [short-drama-screenplay]
  team:director_room: [cinematic-hybrid-director, visual-bible-casting, drama-preflight-gate]
---

## graph
premise:story-brief "题材与创作输入"

@team showrunner_room "阶段0：全季母本立项室" [inputs: premise, folder] {
  showrunner_agent:showrunner "全季总编" (thinking="xhigh", lane="season", include_target, skills=["series-architect"], until="bible_audit.data.verdict == 'pass'") => bible:series-bible "全季12集母本总纲"
  [premise, bible] -> bible_critic:story-critic "剧情总审官" (thinking="xhigh", lane="critic", skills=["series-architect"], until="bible_audit.data.verdict == 'pass'") => bible_audit:story-audit "全季母本评审结论"
  bible_audit -.feedback.-> showrunner_agent
}

gate_bible:approval-gate "可选暂停确认1：全季母本审核"

@folder stage_script "阶段1：单集快节奏编剧、真人口语润色与盲读严审" (when="bible_audit.data.verdict == 'pass' && (gate_bible.data.decision == 'approved' || gate_bible.data.autoApprove == true)") {
  @team writer_room "单集编剧与口语打磨室" [inputs: premise, gate_bible, folder] {
    planner_agent:script-writer "单集结构策划" (thinking="xhigh", lane="plan", include_target, skills=["short-drama-screenplay"], until="script_audit.data.verdict == 'pass'") => ep_plan:episode-plan "第1集5场节拍与信息差表"
    bible --story-bible-ref--> planner_agent
    [premise, ep_plan] -> writer_agent:script-writer "单集初稿编剧" (thinking="xhigh", lane="story", include_target, skills=["short-drama-screenplay"], until="script_audit.data.verdict == 'pass'") => draft_script:script-draft "第1集结构初稿剧本"
    bible --story-bible-ref--> writer_agent
    [premise, ep_plan, draft_script] -> dialogue_polisher:script-writer "真人口语与对白导演" (thinking="xhigh", lane="dialogue", include_target, skills=["short-drama-screenplay"], until="script_audit.data.verdict == 'pass'") => script:script-draft "第1集终稿剧本（日常人话版）"
    [premise, ep_plan, script] -> script_critic:story-critic "日常口语与盲读严审官" (thinking="xhigh", lane="script_critic", skills=["short-drama-screenplay"], until="script_audit.data.verdict == 'pass'") => script_audit:story-audit "剧本台词与盲读评审结论"
    script_audit -.feedback.-> [planner_agent, writer_agent, dialogue_polisher]
  }
}

@folder stage_storyboard "阶段2：画风定妆资产包与5场并行分镜 + 合并预检" (when="script_audit.data.verdict == 'pass' && (gate_bible.data.decision == 'approved' || gate_bible.data.autoApprove == true)") {
  @team director_room "分场导演与预检审片室" [inputs: premise, ep_plan, script, folder] {
    style_director:media-director "视觉画风总监" (thinking="xhigh", lane="style", include_target, skills=["visual-bible-casting"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => style:style-guide "视觉画风规格"
    bible --story-bible-ref--> style_director
    [style] -> casting_director:media-director "美术定妆导演" (thinking="xhigh", lane="casting", include_target, skills=["visual-bible-casting", "cinematic-hybrid-director"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => dir_assets:director-pack "全集冻结定妆资产包"
    bible --story-bible-ref--> casting_director

    [style, dir_assets] -> dir_s1_agent:media-director "第1场分镜导演" (thinking="xhigh", lane="dir_s1", include_target, skills=["cinematic-hybrid-director"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => dir_s1:director-pack "第1场分镜卡（s1_01..）"
    [style, dir_assets] -> dir_s2_agent:media-director "第2场分镜导演" (thinking="xhigh", lane="dir_s2", include_target, skills=["cinematic-hybrid-director"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => dir_s2:director-pack "第2场分镜卡（s2_01..）"
    [style, dir_assets] -> dir_s3_agent:media-director "第3场分镜导演" (thinking="xhigh", lane="dir_s3", include_target, skills=["cinematic-hybrid-director"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => dir_s3:director-pack "第3场分镜卡（s3_01..）"
    [style, dir_assets] -> dir_s4_agent:media-director "第4场分镜导演" (thinking="xhigh", lane="dir_s4", include_target, skills=["cinematic-hybrid-director"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => dir_s4:director-pack "第4场分镜卡（s4_01..）"
    [style, dir_assets] -> dir_s5_agent:media-director "第5场分镜导演" (thinking="xhigh", lane="dir_s5", include_target, skills=["cinematic-hybrid-director"], until="preflight.data.verdict == 'pass' && board_audit.data.verdict == 'pass'") => dir_s5:director-pack "第5场分镜卡（s5_01..）"

    preflight:preflight-check "合并零算力确定性预检门禁"
    [dir_assets, dir_s1, dir_s2, dir_s3, dir_s4, dir_s5, script, ep_plan, style] -> preflight

    [style, dir_assets, preflight] -> board_critic:story-critic "全集分镜连续性审片官" (thinking="xhigh", lane="board_critic", max_chars=160000, skills=["cinematic-hybrid-director", "drama-preflight-gate"], until="board_audit.data.verdict == 'pass'") => board_audit:story-audit "全集分镜终审结论"

    preflight -.feedback.-> [style_director, casting_director, dir_s1_agent, dir_s2_agent, dir_s3_agent, dir_s4_agent, dir_s5_agent]
    board_audit -.feedback.-> [style_director, casting_director, dir_s1_agent, dir_s2_agent, dir_s3_agent, dir_s4_agent, dir_s5_agent]
  }
}

gate_production:approval-gate "可选暂停确认2：完整剧本与5场分镜终审放行"

## @gate_bible (data)
{"decision":"waiting","autoApprove":false,"notes":""}

## @gate_bible
可选暂停确认点 1（全季母本审核）：全季母本通过后自动停在此处；改为 `approved` 后进入阶段 1 单集编剧、日常口语润色与盲读严审。

## @gate_production (data)
{"decision":"waiting","autoApprove":false,"notes":""}

## @gate_production
可选暂停确认点 2（剧本与 5 场分镜终审）：剧本、5 场分镜卡、合并确定性预检和全集连续性审片全部通过后自动停在此处，供人工终审后再决定是否投入 GPU 开拍。

## @showrunner_agent
阅读「题材与创作输入」，严格遵循 `series-architect` 技能产出「全季12集母本总纲」（`bible`）：
- 严格保留 `premise` 里的原定人名与关系，新增配角必须完全不重姓、不重字，禁用“小X/老X/X某”；
- 严格忠实于 `premise` 声明的题材，立清 3 条狠辣自洽的世界观/考场铁律，**所有规则、广播词与道具名必须用普通人日常能顺口说出来的大白话，严禁生造生硬二字缩略词**；
- 写清高反差爽点主线、人物暗桩与说话腔调表、2–3 件高辨识大道具以及清晰的 1–2 步直观反转（若 `premise` 要求十季+长线，写清多季大副本与升级路线图 + 第 1 季 12 集详纲）；
- 填写 `data.genre`、`data.totalEpisodes`、`data.coreHook`、`data.seasonState`。

## @bible_critic
独立审阅 `bible`，核查：
1. 人名与关系是否严格对齐 `premise`、零重姓派生名；
2. 3 条规则与时间线是否严密自洽，且规则词/广播词均为自然日常中文（无生造二字缩略词）；
3. 第 1 集开局 0–3 秒是否够抓人、60–90 秒是否有亮绝活反制、高潮是否为亲手降维打脸、普通观众看一遍能否彻底看懂。
填写 `verdict`（`pass` 或 `revise`）、`hookScore`、`pacingScore`、`clarityScore`、`voiceScore` 与 `issues`。

## @planner_agent
锚定 `bible` 与 `gate_bible` 批注，只写 600–1200 字精炼的「第1集5场节拍与信息差表」（`ep_plan`）：
- 写清 0–3 秒冷开场钩子、第 1–5 场的地点与人物进出动线、观众已知 vs 主角已知信息差、每 15–25 秒的冲突升级/爽点落点、直观反转逻辑与片尾大钩子；
- 绝不写完整分镜剧本或帧数表；设置 `productionScope: "full_episode"`、`targetDurationSec`（180–240）、`hookType`、`cliffhanger`。若复审仅指出对白润色问题，回复 `unchanged` 即可。

## @writer_agent
锚定 `bible` 与 `ep_plan`，遵循 `short-drama-screenplay` 技能产出「第1集结构初稿剧本」（`draft_script`）：
- 写入人物声口卡 + 5 场约 24–30 节拍的完整初稿（目标 3–4 分钟，包含 3–6 个 3–4 秒无台词奇观/反应节拍，严禁连续 2 个无台词走路过场）；
- **专注讲好故事与说正常人话**：用普通人日常会张嘴说的大白话写对白，**严禁生造二字缩略词或公文简称**；**不要在编剧阶段手算 `(17k+5)/24` 帧数表**（帧网格切分交给下游分镜导演处理）；
- 保证 0–3 秒直入冲突、60–90 秒第一次亮绝活、高潮当众反杀、动作描写主谓完整且物理连贯。

## @dialogue_polisher
你是专职把剧本改写成**“100% 正常活人日常张嘴就会说的话”**的对白导演。遵循 `short-drama-screenplay` 技能，将 `draft_script` 精修后写入终稿 `script`：
- **头号红线（彻底清剿一切生造缩略词与非日常怪词）**：逐句出声试读，只要出现任何现实生活里没人会说的生造缩写、简称、公文腔或憋字硬凑表达，立刻改成通顺自然的日常大白话！一句自然话说不完就拆成两句自然对话（多拆一个节拍），**绝不靠砍字造怪词来省字数**；
- **不要算 `(17k+5)/24` 帧网格除法表**！只保持每条对话自然顺口（单镜口语自然舒适、不把大段长演讲塞进一镜即可）；
- 守住「每句必接上一句的茬」「人物声口分化」「闭眼只听台词也能听懂前因后果与规则反转」「动作描写通顺无穿帮」；设置 `stage: "final"`、`aiClicheHits: 0`、`avgLineChars`。

## @script_critic
**严禁偷看 `bible`**，仅凭 `premise`、`ep_plan`、`script` 执行最严苛的「日常真人口语 + 盲读清晰度 + 快节奏爽感」三重审查：
1. **【门禁 1 · 日常真人口语一票否决（`voiceScore >= 8`）】**：把 `script` 每一句当成真人张嘴念！只要发现 **2 处以上**普通人日常绝不会说的**生造二字缩略词/机械简称/公文腔**、AI 汇报腔、电报碎句、机械复读或互不接茬，必须原样引用并直接判 `verdict: "revise"`、`voiceScore <= 5`！
2. **【门禁 2 · 闭眼听台词盲读（`clarityScore >= 8`）】**：遮住动作只念台词，普通观众必须立刻听懂主角危机、对手压迫、规则约束、反杀逻辑与结尾钩子；核查无谜语人、无晦涩病句、无物理空间穿帮、无人名错误。
3. **【门禁 3 · 0–3 秒抓人钩子与快节奏（`hookScore >= 8` 且 `pacingScore >= 8`）】**：开局 3–4 秒直入冲突不拖沓，无连续无台词走路过场，高潮有亲手降维打脸爽感。
**不要要求编剧输出 `(17k+5)/24` 帧数表**（那属于阶段 2 分镜导演职责）。填写 `verdict`、`hookScore`、`pacingScore`、`clarityScore`、`voiceScore` 与 `issues`。

## @style_director
阅读 `bible`、`ep_plan`、`script`，遵循 `visual-bible-casting` 技能产出全集统一「视觉画风规格」（`style`），明确光影基调、统一时段色温、`aspectRatio: "16:9"`、`resolution: "1080p"` 与 `palette`。

## @casting_director
阅读 `bible`、`style`、`script`，遵循 `visual-bible-casting` 技能产出「全集冻结定妆资产包」（`dir_assets`）：仅填写 `data.productionScope: "full_episode"`、`data.assetsJson`、`data.shotsJson: ""`、`data.cuesJson: ""`，声明全集核心人物（单人居中棚拍，禁用 collage/sheet 拼图词）、核心大道具与各场景无人空镜，总共 `6–10` 个清晰资产 ID。

## @dir_s1_agent
只负责把 `script` 中的 **第 1 场** 转成完整 MiniMax-H3 分镜写入 `dir_s1`（镜号 `s1_01`, `s1_02`, ...）：
- 仅使用 `dir_assets.data.assetsJson` 中已定义的资产 ID，每镜 `refs <= 3` 且按顺序绑定 `<Picture 1>`..`<Picture 3>`；
- 每条 `prompt` 必须 100% 英文三段 Context IR（`integrated_multimodal_description:` + `overall_soundscape:` + `non_diegetic_music:`），中文仅出现在 `<d>[Chinese] ... </d>` 内且**必须逐字照抄 `script` 里已经审过的日常人话台词，绝不压缩或生造缩写**；若剧本某段对话较长超过 36 字，直接自然拆成 2 个正反打镜头，绝不删改人话；
- **【防翻车三大视觉硬规则】**：① 夜景外景/带窗镜显式写清 `pitch-black midnight sky, deep night darkness outside, warm practical lamps only, strictly zero daylight, zero bright grey dawn or overcast sky`；② 严禁把硬物塞进紧身衣袋（改为手持、放桌面或外挂卡扣）；③ 严禁画面外凭空掏小道具（改为开帧已可见于桌面/手中或切微距特写）；
- 由你负责按 `<d>` 实际字数（`~3.5 字/秒 + 1.8s`）贴齐 MiniMax-H3 `(17k+5)/24` 帧网格时长，写入 `dir_s1.data`（`assetsJson: ""`、`shotsJson`、`cuesJson`），`body` 只写精简一行一镜表格。

## @dir_s2_agent
只负责把 `script` 中的 **第 2 场** 转成完整 MiniMax-H3 分镜写入 `dir_s2`（镜号 `s2_01`, `s2_02`, ...），逐字保留 `script` 日常人话台词（超 36 字自然拆两镜，绝不缩词），遵守资产 ID、纯英文 Context IR + `<d>[Chinese] ... </d>`、昼夜天空锁死与防穿模/防凭空变道具调度、按字数贴齐 H3 `(17k+5)/24` 帧网格时长，`dir_s2.data.assetsJson` 留空，`body` 只写精简镜表。

## @dir_s3_agent
只负责把 `script` 中的 **第 3 场** 转成完整 MiniMax-H3 分镜写入 `dir_s3`（镜号 `s3_01`, `s3_02`, ...），逐字保留 `script` 日常人话台词（超 36 字自然拆两镜，绝不缩词），遵守资产 ID、纯英文 Context IR + `<d>[Chinese] ... </d>`、昼夜天空锁死与防穿模/防凭空变道具调度、按字数贴齐 H3 `(17k+5)/24` 帧网格时长，`dir_s3.data.assetsJson` 留空，`body` 只写精简镜表。

## @dir_s4_agent
只负责把 `script` 中的 **第 4 场** 转成完整 MiniMax-H3 分镜写入 `dir_s4`（镜号 `s4_01`, `s4_02`, ...），逐字保留 `script` 日常人话台词（超 36 字自然拆两镜，绝不缩词），遵守资产 ID、纯英文 Context IR + `<d>[Chinese] ... </d>`、昼夜天空锁死与防穿模/防凭空变道具调度、按字数贴齐 H3 `(17k+5)/24` 帧网格时长，`dir_s4.data.assetsJson` 留空，`body` 只写精简镜表。

## @dir_s5_agent
只负责把 `script` 中的 **第 5 场** 转成完整 MiniMax-H3 分镜写入 `dir_s5`（镜号 `s5_01`, `s5_02`, ...），逐字保留 `script` 日常人话台词（超 36 字自然拆两镜，绝不缩词），遵守资产 ID、纯英文 Context IR + `<d>[Chinese] ... </d>`、昼夜天空锁死与防穿模/防凭空变道具调度、按字数贴齐 H3 `(17k+5)/24` 帧网格时长，`dir_s5.data.assetsJson` 留空，`body` 只写精简镜表。

## @board_critic
审阅合并预检 `preflight` 与 `dir_assets`：
- 若 `preflight.data.verdict != "pass"`，直接判 `revise` 并指出具体是哪一场的哪一镜报错；
- 核查预检提示的昼夜天空锁缺失、衣服内袋穿模/画面外凭空变道具动作、慢开头告警以及分镜是否完整忠实保留了 `script` 的自然日常台词（严禁被分镜导演擅自删减成缩写）；
- 在频道给出简短结论并填写 `board_audit`（`verdict: pass | revise`、`hookScore`、`pacingScore`、`clarityScore`、`voiceScore`、`issues`）。
