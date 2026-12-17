---
canvas: 全季母本到单集混合镜头全自动漫剧流水线
packs: [media-studio]
loop: 3
auto_run: false
skills:
  group:text: []
  group:media: []
  group:agent: []
  team:showrunner_room: [series-architect]
  team:episode_room: [short-drama-screenplay, cinematic-hybrid-director, visual-bible-casting]
  team:production_qc: [media-production-ops, visual-bible-casting, clear-expression]
---

## graph
premise:story-brief "题材与创作输入"

@team showrunner_room "阶段0：全季母本立项室" [inputs: premise, folder] {
  showrunner_agent:showrunner "全季总编" (lane="season", include_target, skills=["series-architect"], until="bible_audit.data.verdict == 'pass'") => bible:series-bible "全季12集母本总纲"
  [premise, bible] -> bible_critic:story-critic "剧情总审官" (lane="critic", light, skills=["series-architect"], until="bible_audit.data.verdict == 'pass'") => bible_audit:story-audit "全季母本评审结论"
  bible_audit -.feedback.-> showrunner_agent
}

gate_bible:approval-gate "可选暂停确认1：全季母本审核"

@folder stage_episode "阶段1-2：单集编剧、混合分镜与确定性预检" (when="bible_audit.data.verdict == 'pass' && (gate_bible.data.decision == 'approved' || gate_bible.data.autoApprove == true)") {
  @team episode_room "单集主创室" [inputs: premise, gate_bible, folder] {
    writer_agent:script-writer "单集编剧" (lane="story", include_target, skills=["short-drama-screenplay"], until="creative_audit.data.verdict == 'pass'") => [ep_plan:episode-plan "第1集钩子与节拍", script:script-draft "第1集去AI味终稿剧本"]
    bible --story-bible-ref--> writer_agent
    [ep_plan, script, gate_bible] -> director_agent:media-director "混合分镜导演" (lane="director", include_target, skills=["cinematic-hybrid-director", "visual-bible-casting"], until="creative_audit.data.verdict == 'pass' && preflight.data.verdict == 'pass'") => [style:style-guide "视觉画风规格", dir_pack:director-pack "混合镜头导演分镜表"]
    bible --story-bible-ref--> director_agent
    [premise, ep_plan, script, style, dir_pack] -> creative_critic:story-critic "剧本与视听评审官" (lane="critic", skills=["short-drama-screenplay", "cinematic-hybrid-director"], until="creative_audit.data.verdict == 'pass'") => creative_audit:story-audit "单集主创评审结论"
    bible --story-bible-ref--> creative_critic
    creative_audit -.feedback.-> [writer_agent, director_agent]
  }

  preflight:preflight-check "零算力确定性预检门禁"
  [dir_pack, script, style] -> preflight
  preflight -.feedback.-> director_agent
}

gate_production:approval-gate "可选暂停确认2：分镜预检后开拍确认"

@folder stage_assets "阶段3A：单主体冻结定妆资产与定妆质检（MOSS-Image）" (when="preflight.data.verdict == 'pass' && (gate_production.data.decision == 'approved' || gate_production.data.autoApprove == true)") {
  asset_lead:asset-frame "主角单人定妆" (lane="gpu")
  asset_mole:asset-frame "暗桩角色定妆" (lane="gpu")
  asset_boss:asset-frame "反派核心定妆" (lane="gpu")
  asset_prop:asset-frame "贯穿道具特写" (lane="gpu")
  asset_scene:asset-frame "主场景无人空镜" (lane="gpu")

  style --style-ref--> asset_lead
  style --style-ref--> asset_mole
  style --style-ref--> asset_boss
  style --style-ref--> asset_prop
  style --style-ref--> asset_scene
  dir_pack -> asset_lead
  dir_pack -> asset_mole
  dir_pack -> asset_boss
  dir_pack -> asset_prop
  dir_pack -> asset_scene

  [asset_lead, asset_mole, asset_boss, asset_prop, asset_scene, dir_pack] -> asset_auditor:media-auditor "定妆视觉质检官" (lane="qa", skills=["visual-bible-casting", "media-production-ops", "clear-expression"], until="asset_qc.data.verdict == 'pass'") => asset_qc:media-audit "定妆资产质检结论"
}

asset_qc -.feedback.-> director_agent

@folder stage_shots "阶段3B：混合电影镜头实拍（原生多切镜 + 硬切 + 按需无缝续拍）" (lane="gpu", when="asset_qc.data.verdict == 'pass' && (gate_production.data.decision == 'approved' || gate_production.data.autoApprove == true)") {
  shot_01:media-shot "镜组1：3秒强反差开场（多切镜）" (lane="gpu")
  shot_02:media-shot "镜组2：压迫巡场与破绽伏笔（多切镜）" (lane="gpu")
  shot_03:media-shot "镜组3：暗线交锋与上帝视角揭秘（多切镜）" (lane="gpu")
  shot_04a:media-shot "镜组4A：对峙长镜前半段（硬切）" (lane="gpu")
  shot_04b:media-shot "镜组4B：对峙一镜到底续拍（无缝续拍）" (lane="gpu")
  shot_05:media-shot "镜组5：集尾悬念升级断章（多切镜）" (lane="gpu")

  dir_pack -> shot_01
  asset_lead --identity-ref--> shot_01
  asset_mole --identity-ref--> shot_01
  style --style-ref--> shot_01

  dir_pack -> shot_02
  asset_scene --style-ref--> shot_02
  asset_boss --identity-ref--> shot_02
  asset_lead --identity-ref--> shot_02

  dir_pack -> shot_03
  asset_mole --identity-ref--> shot_03
  asset_lead --identity-ref--> shot_03
  asset_scene --style-ref--> shot_03

  dir_pack -> shot_04a
  asset_boss --identity-ref--> shot_04a
  asset_lead --identity-ref--> shot_04a
  asset_mole --identity-ref--> shot_04a

  dir_pack -> shot_04b
  shot_04a --long-take-continue--> shot_04b

  dir_pack -> shot_05
  asset_scene --style-ref--> shot_05
}

@folder stage_master "阶段4：接缝感知1080p母带合成与独立终审" (when="asset_qc.data.verdict == 'pass' && (gate_production.data.decision == 'approved' || gate_production.data.autoApprove == true)") {
  master:episode-master "第1集1080p成片母带"
  [shot_01, shot_02, shot_03, shot_04a, shot_04b, shot_05, dir_pack] -> master

  @team production_qc "视觉质检与发行终审组" [inputs: style, dir_pack, folder] {
    [shot_01, shot_02, shot_03, shot_04a, shot_04b, shot_05, dir_pack] -> visual_auditor:media-auditor "单镜连续性质检官" (lane="qa", skills=["cinematic-hybrid-director", "media-production-ops", "clear-expression"], until="shot_qc.data.verdict == 'pass'") => shot_qc:media-audit "单镜视觉质检结论"
    [master, dir_pack] -> release_auditor:media-auditor "成片发行终审官" (lane="qa", skills=["media-production-ops", "clear-expression"], until="release_audit.data.verdict == 'pass'") => release_audit:media-audit "成片最终验收结论"
  }
}

shot_qc -.feedback.-> director_agent
release_audit -.feedback.-> director_agent

## @gate_bible (data)
{"decision":"waiting","autoApprove":false,"notes":""}

## @gate_bible
可选暂停确认点 1（全季母本审核）：全季 12 集母本通过剧情总审官评审后将自动停在此处。确认满意后把 `decision` 改为 `approved` 即可放行单集编剧与分镜；如需全程无暂停全自动执行，直接将 `autoApprove` 设为 `true`。

## @gate_production (data)
{"decision":"waiting","autoApprove":false,"notes":""}

## @gate_production
可选暂停确认点 2（开拍前审核）：单集剧本、混合分镜表与零算力确定性预检全部通过后将停在开烧 GPU 之前。确认分镜无误后把 `decision` 改为 `approved` 即可启动定妆、实拍、视觉质检与 1080p 母带合成；如需全自动直出，将 `autoApprove` 设为 `true`。

## @asset_lead (data)
{"mode":"synthetic","assetRole":"character","aspectRatio":"3:4","resolution":"1k","reuseExisting":true}

## @asset_mole (data)
{"mode":"synthetic","assetRole":"character","aspectRatio":"3:4","resolution":"1k","reuseExisting":true}

## @asset_boss (data)
{"mode":"synthetic","assetRole":"character","aspectRatio":"3:4","resolution":"1k","reuseExisting":true}

## @asset_prop (data)
{"mode":"synthetic","assetRole":"prop","aspectRatio":"1:1","resolution":"1k","reuseExisting":true}

## @asset_scene (data)
{"mode":"synthetic","assetRole":"location","aspectRatio":"16:9","resolution":"1k","reuseExisting":true}

## @shot_01 (data)
{"mode":"synthetic","cutMode":"multi_shot","duration":8.7,"aspectRatio":"16:9","resolution":"720p","reuseExisting":true}

## @shot_02 (data)
{"mode":"synthetic","cutMode":"multi_shot","duration":7.3,"aspectRatio":"16:9","resolution":"720p","reuseExisting":true}

## @shot_03 (data)
{"mode":"synthetic","cutMode":"multi_shot","duration":7.3,"aspectRatio":"16:9","resolution":"720p","reuseExisting":true}

## @shot_04a (data)
{"mode":"synthetic","cutMode":"hard_cut","duration":7.3,"aspectRatio":"16:9","resolution":"720p","reuseExisting":true}

## @shot_04b (data)
{"mode":"synthetic","cutMode":"long_take_continue","duration":6.6,"aspectRatio":"16:9","resolution":"720p","reuseExisting":true}

## @shot_05 (data)
{"mode":"synthetic","cutMode":"multi_shot","duration":6.6,"aspectRatio":"16:9","resolution":"720p","reuseExisting":true}

## @master (data)
{"mode":"synthetic","aspectRatio":"16:9"}

## @showrunner_agent
阅读「题材与创作输入」，严格遵循 `series-architect` 技能产出「全季12集母本总纲」（`bible`）：
- 明确写清 3 条残酷的封闭世界生存铁律；
- 写出人物暗桩与多重反转身份表（表面身份、隐藏底牌、撕面具集数、3 个强辨识视觉锚点）；
- 写出 2–3 件桃花扇式贯穿道具（第 1 集埋设、中段翻转、终局回收）；
- 写出第 1–12 集每集开场钩子、中段翻转与集尾升级断章波形；
- 如收到剧情总审官反馈，定向修补并在团队频道回应；填写 `data.genre`、`data.totalEpisodes`、`data.coreHook` 与 `data.seasonState`。

## @bible_critic
独立审阅「全季12集母本总纲」，不替总编圆场：
- 核对世界观是否有高张力现实法则、是否存在人物降智、第 1 集是否有强反差开场 + 观众上帝视角信息差 + 智斗反杀 + 升级断章；
- 在团队频道发一句直截了当的评审结论，并在 `bible_audit` 写清 `verdict`（`pass` 或 `revise`）、`hookScore`、`pacingScore` 和 `issues`。

## @writer_agent
锚定「全季12集母本总纲」与 `gate_bible` 审核批注，遵循 `short-drama-screenplay` 技能产出「第1集钩子与节拍」（`ep_plan`）与「第1集去AI味终稿剧本」（`script`）：
- 先明确声明 `ep_plan.data.productionScope`：完整正片单集（`full_episode`）必须规划 **3–10 分钟以上（`180–600s+`、`25–90+` 镜、3–6 个完整场次）**，把整条单集故事线从起势、冲突、线索揭示到反转收尾讲清楚说明白；若用户明确指定拍单场技术样片（`scene_demo`，`45–90s`、`6–10` 镜），也必须在一场戏内完整交代背景危机、关键道具含义和前后逻辑转折；
- **闭眼听懂与零背景盲读法则（强制）**：假设观众从未看过母本！光靠台词就能让普通观众立刻听懂人物身份与关系、眼前危机与筹码、困局或时限规矩以及反杀逻辑；任何引发反转的关键证物或名词必须在对话交锋或清晰动作中自然点明含义，严禁写成故作高深的谜语人或晦涩病句；
- **自然日常口语（禁止前言不搭后语、禁止生造缩略词）**：每句台词必须直接回应上一句的诉求、疑问或动作，写普通人每天张嘴会说的自然大白话（严禁把正常短语强行压成生造二字缩略词；也不要在编剧阶段手算视频帧数表，长对白交由分镜导演自然拆镜）；
- 零网文套话与心理独白墙，同步填写 `script.data.stage`、`script.data.aiClicheHits`（必须为 0）与 `script.data.avgLineChars`。

## @director_agent
锚定剧本、全季母本与任何上游审稿/预检/质检反馈，遵循 `cinematic-hybrid-director` 与 `visual-bible-casting` 技能产出「视觉画风规格」（`style`）和「混合镜头导演分镜表」（`dir_pack`）：
- **MiniMax-H3 原生 Context IR 规范（强制）**：每条镜头 `prompt` 必须由 `integrated_multimodal_description:`、`overall_soundscape:`、`non_diegetic_music:` 三段组成；**所有画面、动作、景别、光影、声场描述必须 100% 用英文编写**；中文**只能**出现在 `<d>[Chinese] ... </d>` 台词标签内部，严禁把中文台词放进双引号或把中文动作指令暴露在标签外；
- **按台词字数推算镜头时长（强制）**：根据每镜 `<d>` 内实际字数按约 `3.5 字/秒 + 0.9s 起幅 + 0.9s 收尾` 计算时长并贴齐 MiniMax-H3 `17k+5` 帧网格（`3.75–14.38s`），单镜台词建议 `12–34` 字（上限 `38` 字、最多 2 轮对话）；
- **清晰视听连续性**：每场第 1 镜必须用双人/群体建置镜头锁定左右空间轴线关系；每镜推进 1 个清晰对话或动作节拍，出镜角色全部按顺序写入 `refs`（严格 `<= 3` 张）并在英文提示词中用 `<Picture 1>` / `<Picture 2>` / `<Picture 3>` 显式绑定；
- 必须把可机读的 `productionScope`、`assetsJson`、`shotsJson` 和 `cuesJson` 写入 `dir_pack.data`（`cuesJson` 文本与 `<d>` 内中文台词逐字一致，成片合成时自动按实拍 ASR 语音时间戳对齐）；
- 若收到预检或视觉/语音质检反馈仅指明某 1 个资产或镜头有问题，只定向修改那 1 项并换 seed，其余保持原样以命中增量哈希缓存。

## @creative_critic
独立审阅剧本与混合分镜表，并在团队频道给出明确意见：
- **强制执行「零背景盲读测试」**：遮住 `bible`，只读剧本台词与画面动作，核对（1）没看过设定的观众能否一眼听懂整条故事讲了什么；（2）每处反转道具/专有名词是否已在台词或画面里解释清含义；（3）每一句角色对话是否自然接住上一句、无“前言不搭后语”或电报式碎句；（4）`full_episode` 是否满足 3–10+ 分钟多场次完整篇幅；（5）台词时长、纯英文 Context IR `<d>[Chinese]</d>` 隔离与 `<Picture N>` 绑定是否合规；
- 填写 `creative_audit.data.verdict`（`pass` 或 `revise`）、`hookScore`、`pacingScore`、`clarityScore` 和 `issues`（若盲读不过关，必须判 `revise`）。

## @asset_auditor
逐张核对阶段 3A 生成的定妆资产：
- 使用 `read_image` 实际查看已落盘图片；实拍模式（`mode: "external"`）严格核对是否单主体、背景干净、关键视觉锚点清晰、无文字水印与拼图网格；若上游明确为 `mode: "synthetic"` 干跑验证，核验资产均已落盘且媒体地址、角色元数据与上游 `dir_pack.data.assetsJson` 对齐即可判 `pass`（并如实注明为干跑占位图验证，不冒充实拍画质）；
- 在团队频道汇报结果并写入 `asset_qc`（`verdict: pass | revise`、`grade`、`visualScore`、`continuityScore`、`defects`）。

## @visual_auditor
逐条核对阶段 3B 生成的每条镜头与 3x3 拼图、以及实拍 ASR 语音质检结果（`output.audioQa` / `output.asrText`）：
- 实拍模式（`mode: "external"`）必须使用 `read_image` 查看每条镜头的 `contactSheetPath`，核对人物一致性、前后镜头空间轴线与因果关系清晰、无多余烧入字幕或纸面乱字、且 `audioQa.status` 不为 `fail`（无乱读舞台提示/呓语或丢台词）；若上游明确为 `mode: "synthetic"` 干跑验证，核验所有镜头均已产出有效媒体与元数据齐全即可判 `pass`（并如实注明为合成干跑验收）；
- 发现单镜画面或语音瑕疵时精确点出镜头 ID 与修改建议并将 `shot_qc.data.verdict` 设为 `revise`；全部合格设为 `pass`。

## @release_auditor
终审「1080p成片母带」（`master`）：
- 查看 `master` 输出元数据（分辨率、帧率、总时长、接缝策略 `joinModes`、字幕同步模式 `speechSyncMode` 与逐镜 `audioSync`），实拍模式必须用 `read_image` 检查成片拼图 `contactSheetPath` 并确认 `speechSyncMode == "asr_aligned"`；若上游明确为 `mode: "synthetic"` 干跑验证，核验母带产出地址、片段清单与参数齐全即可判 `pass`（并如实注明为干跑验收）；
- 给出客观终审结论写入 `release_audit`（`verdict`、`grade`、`visualScore`、`continuityScore`、`defects`），不隐瞒任何残余瑕疵。
