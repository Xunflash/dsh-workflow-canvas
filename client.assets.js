window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.assets.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const ZH = {
      panel: '剧场',
      title: 'AI 剧场画布',
      name: '名称',
      chat: '对话',
      startMode: '剧场模式新会话',
      chatDock: '对话',
      add: '添加节点',
      settings: '接口设置',
      settingsNav: '画布',
      discuss: '送去讨论',
      actDiscuss: '讨论',
      fit: '适应',
      fullscreen: '全屏',
      zoomIn: '放大',
      zoomOut: '缩小',
      newProject: '新项目',
      deleteProject: '删除',
      projectsPage: '项目',
      confirmDelete: '确认删除',
      openProject: '打开',
      empty: '双击空白或点「添加节点」。左侧圆点只能接到右侧圆点，工作流向右延伸。',
      chatSide: '对话',
      help: '拖拽空白平移 · 滚轮缩放 · 从圆点拉线 · 右键圆点断开 · Delete 删除',
      prompt: '提示词',
      body: '正文',
      caption: '说明',
      model: '生成模型',
      provider: '文本供应商',
      thinking: '思考强度',
      thinkingDefault: '默认',
      low: '低',
      medium: '中',
      high: '高',
      xhigh: '极高',
      max: '最大',
      aspect: '宽高比',
      resolution: '分辨率',
      imageResolution: '图片分辨率',
      videoResolution: '视频分辨率',
      quality: '质量',
      count: '数量',
      duration: '时长（秒）',
      mode: '生成方式',
      auto: '自动（按上游连线）',
      generate: '文生',
      edit: '编辑上游',
      extend: '延长视频',
      reference: '参考素材',
      frame: '首帧图生视频',
      regenerate: '按提示词重新生成',
      preview: '查看将发送的提示词',
      lastPrompt: '上次实际发送',
      useUpstream: '把上游节点当作上下文',
      close: '关闭',
      save: '保存',
      cancel: '取消',
      baseUrl: 'Base URL',
      apiKey: 'API Key',
      keyHint: '留空表示不修改已保存的密钥。密钥只留在本机，不会写进对话。',
      keyMissing: '还没有填写图片/视频网关的 API Key。',
      clearKey: '清除密钥',
      imageModel: '默认图片模型',
      videoModel: '默认视频模型',
      configured: '网关已配置',
      notConfigured: '网关未配置',
      typeOutline: '大纲',
      typeRecord: '记录',
      typeDirection: '导演方向',
      typeFormat: '配置 · 画面规格',
      typeLead: '主智能体',
      typeAgent: '子智能体',
      typeScript: '剧本',
      typeImage: '图片',
      typeVideo: '视频',
      typeTeam: '智能体团队',
      typeSkill: 'Skills',
      typeFolder: '文件夹',
      overview: '全局预览',
      arrange: '自动排版',
      arrangeFolder: '整理',
      leadSkillsTitle: '已连技能',
      leadSkillsEmpty: '未连接技能',
      openFolder: '打开',
      collapseFolder: '收起',
      fileCount: '个节点',
      emptyFolder: '空文件夹',
      noFolder: '不放入文件夹',
      actGenerate: '生成',
      actPreview: '预览',
      actDelete: '删除',
      actClose: '关闭',
      actTeam: '团队',
      actSkill: '技能',
      actOpen: '打开',
      actFold: '收起',
      upstreamShort: '带上游',
      sentPrompt: '已发送',
      emptyContent: '这个节点还没有正文、图片或视频。',
      waited: '已等',
      reserved: '不能生成',
      teamChannel: '团队频道',
      teamSection: '团队频道',
      teamToggle: '这个节点交给智能体团队',
      teamNote: '团队说明',
      skillNames: '技能名，用逗号分隔',
      skillNote: '技能说明',
      runTeam: '检查团队执行器',
      runSkills: '检查 Skills 执行器',
      reservedTeam: '把要互相看见的子智能体连到这个团队节点。生成时它们能读到频道并留话。',
      reservedSkill: '技能节点会在生成时把 SKILL.md 全文交给子智能体。',
      voices: '参考语音 ID，逗号分隔，最多 3 个',
      discussTitle: '创建策划讨论',
      discussionGraph: '选中材料将成为讨论输入。连线子智能体分别提出意见，汇总节点自动整理结论。',
      session: '会话',
      note: '补充说明',
      includeUpstream: '带上上游节点',
      send: '发送',
      sent: '讨论画布已建立，将按连线自动执行。',
      openConversation: '打开对话',
      noSession: '还没有可选会话。先新建一个会话。',
      sessionWorkspaceUnavailable: '会话目录尚未就绪，请稍后重试。',
      canvasOwnedByAnotherSession: '此画布的任务绑定在另一个主会话，请回到该会话继续执行。',
      noAgent: '这个会话还没打开。先打开它，再发送一次。',
      noNode: '没有找到节点。',
      needPrompt: '这个节点还没有提示词，上游也没有可用正文。',
      needImage: '编辑或参考图需要一条来自图片节点的连线。',
      needVideo: '编辑或延长视频需要一条来自视频节点的连线。',
      cycle: '这条线会绕回去，已取消。',
      leadLine: '主智能体右边只能有一条线。',
      leadSkill: '主智能体左边只能接技能。',
      noModel: '文本节点没有模型，当前也没有默认模型。',
      noLlm: '当前配置没有文本模型服务。',
      badUrl: 'Base URL 需要以 http:// 或 https:// 开头。',
      emptyOutput: '模型没有返回内容。',
      gateway: '网关请求失败。',
      loading: '正在打开画布…',
      loadFailed: '画布没有加载成功',
      retry: '重试',
      delete: '删除节点',
      untitled: '未命名剧场',
      custom: '自定义',
      followDefault: '跟随当前默认模型',
      statusGenerating: '生成中',
      statusError: '失败',
      statusDone: '完成',
      statusSkipped: '已跳过',
      saved: '已保存',
      selectNode: '先选中一个节点。',
      defaultModel: '默认模型',
      runMode: '生成方式',
      runAuto: '全自动',
      runManual: '手动',
      runAutoHint: '上游就绪后画布自己生成。主对话只建节点和连线。',
      planInterview: '构图前需求追问',
      planInterviewOn: '开启（先澄清关键取舍再建图）',
      planInterviewOff: '关闭（直接建图不追问）',
      planInterviewHint: '开启后，面对开放或复杂需求，主智能体会先发 1–2 轮简短多选追问（带推荐项与自由输入）对齐方向后再建图；给出具体清单或明确要求直接做时会自动跳过。',
      agentTimeout: '子智能体超时（分钟）',
      agentTimeoutHint: '0 表示不设时限。修改立即应用到运行中的任务，按本次执行开始时间计算。',
      skillMode: '技能用法',
      skillPreset: '预设模板',
      skillFree: '自由选择',
      subagent: '子智能体',
      subagentHint: '会话用 DSH 自己的子智能体窗口打开，可以在里面直接对话。',
      subagentOpen: '打开子智能体',
      subagentEmpty: '还没有会话，生成一次后再打开。',
      skillEmpty: '工作区 .ai-theater/skills 里还没有可识别的 skill。每个 skill 用一个目录，并在 SKILL.md 里写 name 和 description。',
      skillFreeHint: '生成时会把已识别 skill 的名称和简介交给模型，由它为当前节点类型选择一个或多个，并连到节点左侧。',
      edgeRole: '连线角色',
      roleTarget: '写回',
      writePriority: '写回优先级',
      loopLimit: '写回次数',
      noTarget: '写回线没有指向可写的节点。',
      needsReview: '需要人看',
      roleSource: '素材',
      roleIdentity: '身份',
      roleStyle: '方向',
      rolePrevious: '上一镜',
      roleFormat: '画面规格',
      roleSkill: '技能',
      runReady: '将运行',
      runSkip: '跳过',
      runStale: '需要重跑',
      frozen: '冻结',
      pause: '暂停',
      resume: '继续',
      autoRetry: '自动重试',
      autoRetryHint: '一个节点失败后，自动再跑几次。到次数后停在该节点，其他节点继续。',
      nodePause: '暂停此节点',
      retryNode: '重试',
      report: '回报主智能体',
      reportAuto: '自动：失败、需要人看，或这一阶段都写完时回报',
      reportAlways: '每次都回报',
      reportNever: '不回报',
      dispatch: '分发',
      dispatchShared: '共用，一个智能体写多个下游',
      dispatchSplit: '按下游拆成并行智能体',
      agentRole: '角色',
      roleWriter: '写手',
      roleReviewer: '守门',
      roleRunner: '执行',
      roleDeveloper: '开发',
      checks: '允许的命令，一行一条。需要角色具有 run_check 权限。',
      contextTitle: '子智能体上下文',
      contextMode: '节点来源',
      contextLinked: '按连线编译',
      contextExplicit: '只用指定节点',
      contextNone: '不带来源节点',
      contextSources: '指定来源节点',
      contextExclude: '排除节点',
      contextEmpty: '没有其他可选节点。',
      contextSession: '会话隔离',
      contextFresh: '全新会话',
      contextReuse: '复用会话',
      contextReuseHint: '复用会话会保留此前对话；排除节点不能删除历史消息。',
      contextBudget: '上下文字符预算',
      contextTarget: '带上写回目标',
      contextSkills: '带上技能全文',
      contextTeam: '带上团队消息',
      compiledContext: '实际编译上下文',
      contextManifest: '上下文清单与截断信息',
      invalidJson: 'JSON 格式有误，尚未保存此项。',
      nodeOutput: '执行器生成结果（只读）',
      addMaterials: '添加素材',
      materialsUploading: '上传中…',
      materialsAdded: '已添加素材',
      materialUploadSize: '请选择不超过 80 MB 的图片或视频。',
      materialUploadFailed: '素材上传失败，请重试。',
      runVideoLimit: '本次最多生成视频数',
      runEvaluationLimit: '评测调用上限',
      runTimeLimit: '运行时间上限（分钟）',
      runProgress: '本轮任务',
      runSamples: '已评样本',
      runGain: '平均改善',
      runDetails: '执行进度',
      runStart: '开始执行',
      runApply: '应用结果',
      runRetryEvaluations: '重试失败评测',
      runRecoverExecution: '恢复执行',
      runConsent: '确认上述范围和执行上限',
      workflowStartWarning: '该流程将执行画布中的任务，并可能使用已配置的模型或媒体额度。请核对授权范围和上限。',
      runExtendTime: '延长时间并继续',
      runAdditionalMinutes: '追加运行时间（分钟）',
      runTimeUsed: '已运行时间（分钟）',
      workflowExtendTimeWarning: '按下方填写的分钟数延长本次实验并继续。已完成的结果和消耗记录会保留，评测与视频生成次数仍使用原上限。暂停和阻塞等待不计入运行时间。',
      workflowApplyWarning: '将已通过门禁的结果写回列出的生产文件。未获得应用授权时不要继续。',
      workflowGraphLocked: '此扩展固定了执行策略和证据。可移动节点、查看上下文；调整流程请告诉主智能体。',
      workflowCapabilityMissing: '当前流程依赖的扩展未加载。恢复扩展后才能继续，已有节点和证据仍保留。',
      runEvidence: '执行证据与详情',
      runTask: '完整任务',
      runReviews: '独立评审',
      runScore: '评分',
      runPassed: '通过',
      runUnverified: '未通过或未验证',
      runPendingEvidence: '等待执行并收集证据。',
      runIncompleteEvidence: '证据缺失或上下文不完整，不能据此宣告通过。',
      runPreviousEvidence: '上一轮证据，当前轮尚未完成。',
      candidate: '候选结果',
      baseline: '当前基线',
      runStatus_draft: '待开始',
      runStatus_ready: '待开始',
      runStatus_idle: '未运行',
      runStatus_running: '执行中',
      runStatus_revising: '改进中',
      'runStatus_awaiting-promotion': '待应用',
      'runStatus_awaiting-acceptance': '待验收',
      runStatus_complete: '已完成',
      runStatus_exhausted: '已达上限',
      runStatus_blocked: '需要处理',
      runStatus_paused: '已暂停',
      workflowStatus: '状态',
      workflowRound: '轮次',
      advanced: '高级',
      expertData: '扩展参数（JSON）',
      contextMaterials: '读取的素材',
      contextLinkedHint: '自动读取连入的素材、技能与团队消息。更多隔离选项在高级设置。',
      contextMaterialHint: '仅使用所选素材；技能和会话隔离规则可在高级设置调整。',
      emptyTitle: '画布已就绪',
      emptyHint: '双击空白或点击下方按钮添加节点，从右侧圆点拖拽连线至左侧圆点。',
      rootBuildingTitle: '主智能体正在规划并构建画布…',
      rootBuildingHint: '正在读取工作区输入并生成节点与连线，完成后将自动呈现。',
      startRun: '开始运行',
      exportGraphdown: '导出 Graphdown',
      exportPython: '导出 Python',
      importWorkflow: '导入工作流',
      exportedNotice: '已导出工作流文件',
      importedNotice: '已导入工作流',
      zoomReset: '重置缩放',
      nodeCountSingular: '节点',
      nodeCountUnit: '节点',
      edgeCountSingular: '连线',
      edgeCountUnit: '连线',
      selectedNodes: '已选',
      clearSelection: '取消选择',
      settingsGateway: '媒体网关与模型',
      settingsGatewayDesc: '配置图片与视频生成服务地址、密钥及默认模型。',
      settingsRuntime: '执行与调度',
      settingsRuntimeDesc: '控制画布自动执行策略与子智能体超时上限。',
      settingsSkills: '技能与节点分配',
      settingsSkillsDesc: '选择自由匹配或为每类节点预设固定技能。',
      activeProjectBadge: '当前',
      openInspectorHint: '再次点击编辑',
      pausedBanner: '已暂停',
      liveRunning: '运行中',
      nodesEmpty: '暂无节点',
      wireRoleSource: '素材',
      wireRoleTarget: '写回',
      wireRoleSkill: '技能',
      wireRoleFormat: '规格',
      wireRoleStyle: '方向',
      wireRoleIdentity: '身份',
      wireRolePrevious: '上一镜',
      wireRoleFeedback: '上轮反馈',
      roleFeedback: '上轮反馈',
      rolePlanner: '策划',
      feedbackPort: '输出端口；在循环中按 Alt 拖出上轮反馈线',
      sourceBudget: '每个来源的字符预算',
      addConfigItem: '添加条目',
      removeConfigItem: '移除条目',
      streamLive: '实时对话',
      latestReply: '最近回复',
      awaitingReply: '等待执行',
      overviewNodes: '节点',
      overviewEdges: '连线',
      wireModeSmoothstep: '正交折线',
      wireModeBezier: '平滑曲线',
      wireModeSmart: '正交折线',
      wireModeBus: '正交折线',
      wireModeQuiet: '平滑曲线',
      focusAgent: '聚焦模式',
      focusAgentOn: '聚焦智能体模式：开',
      focusAgentOff: '聚焦智能体模式：关',
      focusAgentTracking: '聚焦执行中',
      focusAgentSuspended: '已暂停自动跟随',
      focusAgentResume: '回到执行焦点',
      focusAgentSummary: '聚焦渲染',
      searchNodes: '快速定位',
      searchPlaceholder: '搜索节点标题、类型或状态…',
      searchEmpty: '没有匹配的节点',
      quickEdit: '编辑',
      quickConnect: '放置并连接',
      zoomCompactHint: '概览视图',
      menuGroupContent: '创作内容',
      menuGroupMedia: '视觉与规格',
      menuGroupCollab: '智能体与协作',
      menuGroupCustom: '扩展节点',
      menuFilterPlaceholder: '筛选节点类型…',
      menuConnectHint: '放置节点并自动连线',
      menuProjectsTitle: '画布项目',
      menuDescOutline: '层级结构与视觉思维导图',
      menuDescScript: '分场剧本、动作与对白正文',
      menuDescDirection: '六领域视听风格与运镜方向',
      menuDescRecord: '结构化摘要、评审或轮次记录',
      menuDescFormat: '统一画幅、图片与视频分辨率',
      menuDescImage: '角色/场景身份图与关键帧',
      menuDescVideo: '多镜头动态视频生成节点',
      menuDescAgent: '子智能体与实时流式对话',
      menuDescTeam: '多智能体持久协同消息频道',
      menuDescSkill: '挂载 SKILL.md 领域方法',
      menuDescFolder: '收纳参考素材与归档节点',
      menuDescCustom: '自定义声明式扩展节点',
      previewCopy: '复制内容',
      previewCopied: '已复制',
      previewChars: '字',
      typeErrors: '类型受阻',
      alertFatalTitle: '画布已自动暂停',
      alertBlockedTitle: '节点执行受阻，需要处理',
      alertPausedBadge: '调度已停止',
      alertBlockedBadge: '已停止重试',
      alertNodeLabel: '报错节点',
      alertCodeLabel: '错误类型',
      alertReasonLabel: '错误详情',
      alertHintSettings: '请先在接口设置中补全或更正 API Key、网关地址或模型配置；保存后将自动修复受阻节点并继续调度。',
      alertHintInspect: '该错误属于配置或契约阻断，系统已停止盲目重试且下游保持等待。请先定位检查该节点并修正原因。',
      alertOpenSettings: '打开接口设置',
      alertLocateNode: '定位报错节点',
      alertResumeCanvas: '解除阻断并继续',
      alertKeepPaused: '保持暂停并关闭',
      alertPillFatal: '画布已阻断',
      alertPillBlocked: '节点受阻',
      reviewEvidenceRequired: '守门角色要求读取代码变更证据（git_read），当前工作区或执行过程缺少有效证据。',
      agentRoleUnavailable: '节点指定的智能体角色不可用或已停用。',
      agentRuntimeRequired: '当前宿主未提供带工具执行能力的子智能体运行时。',
      checksNotCompleted: '节点声明的检查命令未全部通过。',
      noWorkspaceChanges: '开发角色未产生有效的工作区文件改动。',
      workspaceRequired: '当前会话缺少可用的工作区目录。',
      unknownNodeType: '节点类型未定义或声明无效。',
      executorRequired: '该节点缺少可用的执行器实现。',
      authError: '接口鉴权失败（401/403），请检查 API Key 或权限配置。',
      badConfig: '节点配置参数校验未通过。',
    };

    const EN = {
      panel: 'Theater',
      title: 'AI Theater Canvas',
      name: 'Name',
      chat: 'Chat',
      startMode: 'New theater session',
      chatDock: 'Chat',
      add: 'Add node',
      settings: 'Gateway',
      settingsNav: 'Canvas',
      discuss: 'Discuss',
      actDiscuss: 'Quote',
      fit: 'Fit',
      fullscreen: 'Fullscreen',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      newProject: 'New project',
      deleteProject: 'Delete',
      projectsPage: 'Projects',
      confirmDelete: 'Confirm delete',
      openProject: 'Open',
      empty: 'Double-click empty space or use Add node. A left port connects only to a right port, so the workflow extends to the right.',
      chatSide: 'Chat',
      help: 'Drag empty space to pan · wheel to zoom · drag ports to connect · right-click a port to disconnect · Delete to remove',
      prompt: 'Prompt',
      body: 'Body',
      caption: 'Caption',
      model: 'Model',
      provider: 'Text provider',
      thinking: 'Thinking',
      thinkingDefault: 'Default',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      xhigh: 'Extra high',
      max: 'Max',
      aspect: 'Aspect',
      resolution: 'Resolution',
      imageResolution: 'Image resolution',
      videoResolution: 'Video resolution',
      quality: 'Quality',
      count: 'Count',
      duration: 'Duration (seconds)',
      mode: 'Mode',
      auto: 'Auto from incoming wires',
      generate: 'From text',
      edit: 'Edit upstream',
      extend: 'Extend video',
      reference: 'Reference',
      frame: 'First-frame video',
      regenerate: 'Regenerate from prompt',
      preview: 'Preview the prompt that will be sent',
      lastPrompt: 'Last prompt sent',
      useUpstream: 'Use upstream nodes as context',
      close: 'Close',
      save: 'Save',
      cancel: 'Cancel',
      baseUrl: 'Base URL',
      apiKey: 'API key',
      keyHint: 'Leave the key blank to keep the saved one. It stays on this machine and is not sent to the chat.',
      keyMissing: 'The image and video gateway has no API key yet.',
      clearKey: 'Clear key',
      imageModel: 'Default image model',
      videoModel: 'Default video model',
      configured: 'Gateway configured',
      notConfigured: 'Gateway not configured',
      typeOutline: 'Outline',
      typeRecord: 'Record',
      typeDirection: 'Direction',
      typeFormat: 'Config · Format',
      typeLead: 'Lead',
      typeAgent: 'Subagent',
      typeScript: 'Script',
      typeImage: 'Image',
      typeVideo: 'Video',
      typeTeam: 'Agent team',
      typeSkill: 'Skills',
      typeFolder: 'Folder',
      overview: 'Overview',
      arrange: 'Arrange',
      arrangeFolder: 'Arrange',
      leadSkillsTitle: 'Mounted skills',
      leadSkillsEmpty: 'No skills linked',
      openFolder: 'Open',
      collapseFolder: 'Collapse',
      fileCount: 'nodes',
      emptyFolder: 'Empty folder',
      noFolder: 'No folder',
      actGenerate: 'Make',
      actPreview: 'View',
      actDelete: 'Delete',
      actClose: 'Close',
      actTeam: 'Team',
      actSkill: 'Skill',
      actOpen: 'Open',
      actFold: 'Fold',
      upstreamShort: 'Upstream',
      sentPrompt: 'Sent',
      emptyContent: 'This node has no text, image, or video yet.',
      waited: 'Waited',
      reserved: 'Not generated',
      teamChannel: 'Team channel',
      teamSection: 'Team channel',
      teamToggle: 'Hand this node to an agent team',
      teamNote: 'Team note',
      skillNames: 'Skill names, comma separated',
      skillNote: 'Skill note',
      runTeam: 'Check team runner',
      runSkills: 'Check skills runner',
      reservedTeam: 'Connect the sub-agents that should see each other to this team node. They can read and post while generating.',
      reservedSkill: 'A skill node gives the sub-agent the full SKILL.md when it generates.',
      voices: 'Reference voice ids, comma separated, up to 3',
      discussTitle: 'Create a planning discussion',
      discussionGraph: 'Selected material becomes discussion input. Connected agents contribute proposals, then a synthesis node combines their conclusions.',
      session: 'Session',
      note: 'Note',
      includeUpstream: 'Include upstream nodes',
      send: 'Send',
      sent: 'Discussion graph created. Connected agents will run automatically.',
      openConversation: 'Open chat',
      noSession: 'No session yet. Start one first.',
      sessionWorkspaceUnavailable: 'The session directory is not ready. Try again shortly.',
      canvasOwnedByAnotherSession: 'This canvas runs in another lead session. Return to that session to continue.',
      noAgent: 'That session is not open. Open it, then send again.',
      noNode: 'No node found.',
      needPrompt: 'This node has no prompt, and nothing upstream can fill it.',
      needImage: 'Edit or reference mode needs a wire from an image node.',
      needVideo: 'Edit or extend needs a wire from a video node.',
      cycle: 'That wire would loop, so it was cancelled.',
      leadLine: 'The lead can have only one line on the right.',
      leadSkill: 'Only a skill can connect to the lead’s left side.',
      noModel: 'The text node has no model, and there is no default model.',
      noLlm: 'This profile has no text model service.',
      badUrl: 'Base URL must start with http:// or https://.',
      emptyOutput: 'The model returned nothing.',
      gateway: 'The gateway request failed.',
      loading: 'Opening the canvas…',
      loadFailed: 'The canvas did not load',
      retry: 'Retry',
      delete: 'Delete node',
      untitled: 'Untitled theater',
      custom: 'Custom',
      followDefault: 'Use the current default model',
      statusGenerating: 'Generating',
      statusError: 'Failed',
      statusDone: 'Done',
      statusSkipped: 'Skipped',
      saved: 'Saved',
      selectNode: 'Select a node first.',
      defaultModel: 'Default model',
      runMode: 'Run mode',
      runAuto: 'Automatic',
      runManual: 'Manual',
      runAutoHint: 'The canvas generates a node once its upstream is ready. The chat only creates nodes and links.',
      planInterview: 'Pre-build design interview',
      planInterviewOn: 'On (clarify key tradeoffs first)',
      planInterviewOff: 'Off (build immediately)',
      planInterviewHint: 'When enabled, the lead agent asks 1–2 brief multi-choice alignment questions (with a recommended option and custom input) before assembling complex or open-ended graphs; automatically skipped when you give an explicit blueprint or ask to build directly.',
      agentTimeout: 'Sub-agent timeout (minutes)',
      agentTimeoutHint: '0 means no time limit. Changes apply to active runs, measured from when the current execution started.',
      skillMode: 'Skill use',
      skillPreset: 'Preset',
      skillFree: 'Free choice',
      subagent: 'Subagent',
      subagentHint: 'The session opens in DSH’s own subagent view, where you can talk to it.',
      subagentOpen: 'Open subagent',
      subagentEmpty: 'No session yet. Generate once, then open it.',
      skillEmpty: 'No skills were recognized in .ai-theater/skills. Each skill needs a directory and a SKILL.md with name and description.',
      skillFreeHint: 'Generation gives the model the recognized names and descriptions. It chooses one or more skills for the node type and links them on the left.',
      edgeRole: 'Link role',
      roleTarget: 'Write-back',
      writePriority: 'Write priority',
      loopLimit: 'Write limit',
      noTarget: 'The write-back line does not point at a writable node.',
      needsReview: 'Needs review',
      roleSource: 'Source',
      roleIdentity: 'Identity',
      roleStyle: 'Style',
      rolePrevious: 'Previous shot',
      roleFormat: 'Format',
      roleSkill: 'Skill',
      runReady: 'Run',
      runSkip: 'Skip',
      runStale: 'Rerun',
      frozen: 'Freeze',
      pause: 'Pause',
      resume: 'Resume',
      autoRetry: 'Auto retry',
      autoRetryHint: 'After a node fails, run it again this many times. Then it stays failed and other nodes continue.',
      nodePause: 'Pause this node',
      retryNode: 'Retry',
      report: 'Report to main agent',
      reportAuto: 'Auto: report failures, reviews, or when the stage is idle',
      reportAlways: 'Always report',
      reportNever: 'Do not report',
      dispatch: 'Dispatch',
      dispatchShared: 'Shared, one agent writes many targets',
      dispatchSplit: 'Split into one parallel agent per target',
      agentRole: 'Role',
      roleWriter: 'Writer',
      roleReviewer: 'Reviewer',
      roleRunner: 'Runner',
      roleDeveloper: 'Developer',
      checks: 'Allowed commands, one per line. Requires the role\'s run_check capability.',
      contextTitle: 'Agent context',
      contextMode: 'Node sources',
      contextLinked: 'Compile from links',
      contextExplicit: 'Only selected nodes',
      contextNone: 'No source nodes',
      contextSources: 'Selected source nodes',
      contextExclude: 'Excluded nodes',
      contextEmpty: 'No other nodes to select.',
      contextSession: 'Session isolation',
      contextFresh: 'Fresh session',
      contextReuse: 'Reuse session',
      contextReuseHint: 'Reused sessions retain earlier conversation. Excluding a node does not erase historical messages.',
      contextBudget: 'Context character budget',
      contextTarget: 'Include write-back targets',
      contextSkills: 'Include full skills',
      contextTeam: 'Include team messages',
      compiledContext: 'Compiled context',
      contextManifest: 'Context manifest and truncation',
      invalidJson: 'Invalid JSON. This field has not been saved.',
      nodeOutput: 'Executor output (read-only)',
      addMaterials: 'Add materials',
      materialsUploading: 'Uploading…',
      materialsAdded: 'Materials added',
      materialUploadSize: 'Choose an image or video up to 80 MB.',
      materialUploadFailed: 'Material upload failed. Try again.',
      runVideoLimit: 'Video generation limit',
      runEvaluationLimit: 'Evaluation call limit',
      runTimeLimit: 'Runtime limit (minutes)',
      runProgress: 'Round tasks',
      runSamples: 'Evaluated cases',
      runGain: 'Average gain',
      runDetails: 'Run progress',
      runStart: 'Start run',
      runApply: 'Apply results',
      runRetryEvaluations: 'Retry failed evaluations',
      runRecoverExecution: 'Recover run',
      runConsent: 'Confirm this scope and these limits',
      workflowStartWarning: 'This workflow executes canvas tasks and may consume configured model or media quota. Check the authorized scope and limits.',
      runExtendTime: 'Add time and continue',
      runAdditionalMinutes: 'Additional runtime (minutes)',
      runTimeUsed: 'Runtime used (minutes)',
      workflowExtendTimeWarning: 'Add the entered runtime and continue this experiment. Completed results and usage are preserved; evaluation and video generation limits stay in effect. Paused and blocked waiting time does not count as runtime.',
      workflowApplyWarning: 'Publish qualified results to the listed production files. Continue only with explicit publishing authorization.',
      workflowGraphLocked: 'This extension pins execution policy and evidence. Move nodes and inspect context freely; ask the lead agent to change the workflow.',
      workflowCapabilityMissing: 'The workflow extension is unavailable. Restore it to continue; nodes and evidence are preserved.',
      runEvidence: 'Evidence and details',
      runTask: 'Complete task',
      runReviews: 'Independent reviews',
      runScore: 'Score',
      runPassed: 'Passed',
      runUnverified: 'Failed or unverified',
      runPendingEvidence: 'Waiting for execution and evidence.',
      runIncompleteEvidence: 'Missing evidence or incomplete context cannot support a pass.',
      runPreviousEvidence: 'Previous-round evidence; the current round is incomplete.',
      candidate: 'Candidate',
      baseline: 'Baseline',
      runStatus_draft: 'Ready to start',
      runStatus_ready: 'Ready to start',
      runStatus_idle: 'Idle',
      runStatus_running: 'Running',
      runStatus_revising: 'Revising',
      'runStatus_awaiting-promotion': 'Ready to apply',
      'runStatus_awaiting-acceptance': 'Needs acceptance',
      runStatus_complete: 'Complete',
      runStatus_exhausted: 'Limit reached',
      runStatus_blocked: 'Needs attention',
      runStatus_paused: 'Paused',
      workflowStatus: 'Status',
      workflowRound: 'Round',
      advanced: 'Advanced',
      expertData: 'Extension parameters (JSON)',
      contextMaterials: 'Source materials',
      contextLinkedHint: 'Read connected materials, skills, and team messages. Isolation controls are under Advanced.',
      contextMaterialHint: 'Only the selected materials are read. Skill and session policies remain available under Advanced.',
      emptyTitle: 'Canvas ready',
      emptyHint: 'Double-click empty space or add a node below. Drag from a right port to a left port to connect.',
      rootBuildingTitle: 'Lead agent is planning the canvas…',
      rootBuildingHint: 'Reading workspace inputs and assembling nodes and links automatically.',
      startRun: 'Start',
      exportGraphdown: 'Export Graphdown',
      exportPython: 'Export Python',
      importWorkflow: 'Import workflow',
      exportedNotice: 'Workflow exported',
      importedNotice: 'Workflow imported',
      zoomReset: 'Reset zoom',
      nodeCountSingular: 'node',
      nodeCountUnit: 'nodes',
      edgeCountSingular: 'link',
      edgeCountUnit: 'links',
      selectedNodes: 'Selected',
      clearSelection: 'Clear',
      settingsGateway: 'Media Gateway & Models',
      settingsGatewayDesc: 'Configure the image and video gateway endpoint, key, and default models.',
      settingsRuntime: 'Execution & Runtime',
      settingsRuntimeDesc: 'Control automatic canvas scheduling and sub-agent timeout limits.',
      settingsSkills: 'Skills & Assignments',
      settingsSkillsDesc: 'Choose automatic skill matching or pin specific skills per node type.',
      activeProjectBadge: 'Active',
      openInspectorHint: 'Click again to edit',
      pausedBanner: 'Paused',
      liveRunning: 'Running',
      nodesEmpty: 'No nodes',
      wireRoleSource: 'Source',
      wireRoleTarget: 'Write-back',
      wireRoleSkill: 'Skill',
      wireRoleFormat: 'Format',
      wireRoleStyle: 'Style',
      wireRoleIdentity: 'Identity',
      wireRolePrevious: 'Prev shot',
      wireRoleFeedback: 'Feedback',
      roleFeedback: 'Previous round feedback',
      rolePlanner: 'Planner',
      feedbackPort: 'Output port; hold Alt to drag a feedback link',
      sourceBudget: 'Per-source character budget',
      addConfigItem: 'Add item',
      removeConfigItem: 'Remove',
      streamLive: 'Live stream',
      latestReply: 'Latest reply',
      awaitingReply: 'Awaiting run',
      overviewNodes: 'nodes',
      overviewEdges: 'links',
      wireModeSmoothstep: 'Orthogonal wires',
      wireModeBezier: 'Curved wires',
      wireModeSmart: 'Orthogonal wires',
      wireModeBus: 'Orthogonal wires',
      wireModeQuiet: 'Curved wires',
      focusAgent: 'Agent focus',
      focusAgentOn: 'Agent focus mode: On',
      focusAgentOff: 'Agent focus mode: Off',
      focusAgentTracking: 'Following execution',
      focusAgentSuspended: 'Auto-follow paused',
      focusAgentResume: 'Re-lock focus',
      focusAgentSummary: 'Focus',
      searchNodes: 'Jump to node',
      searchPlaceholder: 'Filter nodes by title, type, or status...',
      searchEmpty: 'No matching nodes',
      quickEdit: 'Edit',
      quickConnect: 'Place & link',
      zoomCompactHint: 'Overview zoom',
      menuGroupContent: 'Content',
      menuGroupMedia: 'Media & Spec',
      menuGroupCollab: 'Agents & Collab',
      menuGroupCustom: 'Extensions',
      menuFilterPlaceholder: 'Filter node types...',
      menuConnectHint: 'Create & connect node',
      menuProjectsTitle: 'Projects',
      menuDescOutline: 'Hierarchical brief & visual mind-map',
      menuDescScript: 'Scenes, visible action & dialogue',
      menuDescDirection: 'Six-domain visual & directing policy',
      menuDescRecord: 'Structured notes, audits & logs',
      menuDescFormat: 'Shared aspect ratio & resolutions',
      menuDescImage: 'Identity sheets & cinematic stills',
      menuDescVideo: 'Multi-shot video generation node',
      menuDescAgent: 'Subagent with live streaming chat',
      menuDescTeam: 'Persistent multi-agent channel',
      menuDescSkill: 'Mount domain SKILL.md rules',
      menuDescFolder: 'Organize references & archives',
      menuDescCustom: 'Custom declarative node type',
      previewCopy: 'Copy text',
      previewCopied: 'Copied',
      previewChars: 'chars',
      typeErrors: 'Blocked types',
      alertFatalTitle: 'Canvas halted automatically',
      alertBlockedTitle: 'Node blocked — action required',
      alertPausedBadge: 'Scheduling halted',
      alertBlockedBadge: 'Retries stopped',
      alertNodeLabel: 'Affected node',
      alertCodeLabel: 'Error code',
      alertReasonLabel: 'Details',
      alertHintSettings: 'Update your API key, gateway URL, or model settings first. Saving repairs blocked nodes and resumes execution automatically.',
      alertHintInspect: 'This is a non-retryable configuration or contract error. Retries are stopped and downstream nodes remain held until fixed.',
      alertOpenSettings: 'Open gateway settings',
      alertLocateNode: 'Locate node',
      alertResumeCanvas: 'Clear halt & resume',
      alertKeepPaused: 'Keep paused',
      alertPillFatal: 'Halted',
      alertPillBlocked: 'Blocked',
      reviewEvidenceRequired: 'The reviewer role requires git_read evidence that was not produced in this workspace.',
      agentRoleUnavailable: 'The assigned agent role is unavailable or retired.',
      agentRuntimeRequired: 'A tool-capable subagent runtime is required for this role.',
      checksNotCompleted: 'Required node check commands did not complete cleanly.',
      noWorkspaceChanges: 'The developer role made no workspace file changes.',
      workspaceRequired: 'An active workspace directory is required.',
      unknownNodeType: 'The node type is undefined or invalid.',
      executorRequired: 'No executor is registered for this node type.',
      authError: 'Gateway authentication failed (401/403). Check your API key and permissions.',
      badConfig: 'Node configuration validation failed.',
    };

    function iconSvg(size, ...children) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: 'ait-icon',
        'aria-hidden': true,
      }, ...children);
    }

    const Icons = {
      locate: ({ size = 16 } = {}) => iconSvg(size,
        h('circle', { cx: 8, cy: 8, r: 4.5 }),
        h('path', { d: 'M8 1.5V3.5M8 12.5V14.5M1.5 8H3.5M12.5 8H14.5' }),
        h('circle', { cx: 8, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      ),
      plus: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M8 3.25V12.75M3.25 8H12.75' }),
      ),
      minus: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M3.25 8H12.75' }),
      ),
      fullscreen: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M10 2.5H13.5V6M13.5 2.5L9.5 6.5M6 13.5H2.5V10M2.5 13.5L6.5 9.5' }),
      ),
      exitFullscreen: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M9.5 6.5V3M9.5 6.5H13M9.5 6.5L13.5 2.5M6.5 9.5V13M6.5 9.5H3M6.5 9.5L2.5 13.5' }),
      ),
      chevronDown: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M4 6.25L8 10.25L12 6.25' }),
      ),
      arrange: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 2, y: 5.5, width: 4, height: 5, rx: 1 }),
        h('rect', { x: 10, y: 2.5, width: 4, height: 4.25, rx: 1 }),
        h('rect', { x: 10, y: 9.25, width: 4, height: 4.25, rx: 1 }),
        h('path', { d: 'M6 8H8V4.6H10M8 8V11.4H10' }),
      ),
      upload: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2.5 10.5V12.25A1.25 1.25 0 0 0 3.75 13.5H12.25A1.25 1.25 0 0 0 13.5 12.25V10.5' }),
        h('path', { d: 'M8 10V2.75M5 5.5L8 2.5L11 5.5' }),
      ),
      pause: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 3.75, y: 3, width: 3, height: 10, rx: 1 }),
        h('rect', { x: 9.25, y: 3, width: 3, height: 10, rx: 1 }),
      ),
      play: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M4.5 3.25L12.75 8L4.5 12.75Z' }),
      ),
      chat: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M3 3.25H13A1.25 1.25 0 0 1 14.25 4.5V10A1.25 1.25 0 0 1 13 11.25H6.5L3.25 13.75V11.25H3A1.25 1.25 0 0 1 1.75 10V4.5A1.25 1.25 0 0 1 3 3.25Z' }),
      ),
      close: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M4 4L12 12M12 4L4 12' }),
      ),
      alertTriangle: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M8 2.25L14.25 13.25H1.75Z' }),
        h('path', { d: 'M8 6.25V9.5' }),
        h('circle', { cx: 8, cy: 11.4, r: 0.65, fill: 'currentColor', stroke: 'none' }),
      ),
      retry: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M13.25 8A5.25 5.25 0 1 1 11.7 4.25' }),
        h('path', { d: 'M12.25 2V4.75H9.5' }),
      ),
      eye: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M1.75 8C3.2 4.9 5.4 3.5 8 3.5C10.6 3.5 12.8 4.9 14.25 8C12.8 11.1 10.6 12.5 8 12.5C5.4 12.5 3.2 11.1 1.75 8Z' }),
        h('circle', { cx: 8, cy: 8, r: 1.85 }),
      ),
      trash: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2.75 4.25H13.25M6 4.25V2.75A0.75 0.75 0 0 1 6.75 2H9.25A0.75 0.75 0 0 1 10 2.75V4.25' }),
        h('path', { d: 'M4 4.25L4.7 12.6A1.25 1.25 0 0 0 5.95 13.75H10.05A1.25 1.25 0 0 0 11.3 12.6L12 4.25' }),
        h('path', { d: 'M6.5 7V11M9.5 7V11' }),
      ),
      quote: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M3.5 7.5H6.5V11.5H3.5V7.5C3.5 5.4 4.5 4.2 6.25 3.75' }),
        h('path', { d: 'M9.5 7.5H12.5V11.5H9.5V7.5C9.5 5.4 10.5 4.2 12.25 3.75' }),
      ),
      spark: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M8 2L9.4 6.6L14 8L9.4 9.4L8 14L6.6 9.4L2 8L6.6 6.6L8 2Z' }),
      ),
      folder: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2 4.25A1.25 1.25 0 0 1 3.25 3H6.2L7.6 4.75H12.75A1.25 1.25 0 0 1 14 6V11.75A1.25 1.25 0 0 1 12.75 13H3.25A1.25 1.25 0 0 1 2 11.75V4.25Z' }),
      ),
      folderOpen: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2 11.75V4.25A1.25 1.25 0 0 1 3.25 3H6L7.4 4.75H12.25A1.25 1.25 0 0 1 13.5 6V7' }),
        h('path', { d: 'M2 12L3.5 7.25A1 1 0 0 1 4.45 6.55H13.5A0.85 0.85 0 0 1 14.3 7.65L13 12A1.25 1.25 0 0 1 11.8 13H3.2A1.25 1.25 0 0 1 2 12Z' }),
      ),
      layers: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M8 2.25L14 5.5L8 8.75L2 5.5L8 2.25Z' }),
        h('path', { d: 'M2 8.25L8 11.5L14 8.25' }),
        h('path', { d: 'M2 11L8 14.25L14 11' }),
      ),
      sliders: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2.5 4.25H5.5M8.5 4.25H13.5M2.5 8H9.5M12.5 8H13.5M2.5 11.75H4.5M7.5 11.75H13.5' }),
        h('circle', { cx: 7, cy: 4.25, r: 1.5 }),
        h('circle', { cx: 11, cy: 8, r: 1.5 }),
        h('circle', { cx: 6, cy: 11.75, r: 1.5 }),
      ),
      activity: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M1.75 8H4.5L6.25 3.5L9.5 12.5L11.5 8H14.25' }),
      ),
      alert: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M7.15 2.75L1.85 12A1 1 0 0 0 2.7 13.5H13.3A1 1 0 0 0 14.15 12L8.85 2.75A1 1 0 0 0 7.15 2.75Z' }),
        h('path', { d: 'M8 6V9.25' }),
        h('circle', { cx: 8, cy: 11.35, r: 0.7, fill: 'currentColor', stroke: 'none' }),
      ),
      check: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M3.25 8.5L6.5 11.75L12.75 4.5' }),
      ),
      lock: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 3.25, y: 7, width: 9.5, height: 6.5, rx: 1.5 }),
        h('path', { d: 'M5.25 7V5A2.75 2.75 0 0 1 10.75 5V7' }),
      ),
      snowflake: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M8 2V14M2.8 5L13.2 11M13.2 5L2.8 11' }),
        h('path', { d: 'M6.25 3.5L8 5L9.75 3.5M6.25 12.5L8 11L9.75 12.5' }),
      ),
      users: ({ size = 16 } = {}) => iconSvg(size,
        h('circle', { cx: 6, cy: 5.25, r: 2.25 }),
        h('path', { d: 'M2 13.25C2.3 10.7 3.9 9.5 6 9.5C8.1 9.5 9.7 10.7 10 13.25' }),
        h('path', { d: 'M10.5 3.5A2 2 0 0 1 10.5 7.25' }),
        h('path', { d: 'M11.5 9.75C12.9 10.1 13.8 11.3 14 13.25' }),
      ),
      wand: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2.75 13.25L10.5 5.5' }),
        h('path', { d: 'M10.5 2V4M10.5 7V9M7 5.5H9M12 5.5H14M5 3.25V4.75M4.25 4H5.75' }),
      ),
      film: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 1.5 }),
        h('path', { d: 'M5 2.75V13.25M11 2.75V13.25M2.25 6H5M2.25 10H5M11 6H13.75M11 10H13.75M5 8H11' }),
      ),
      image: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 2.25, y: 2.75, width: 11.5, height: 10.5, rx: 1.75 }),
        h('circle', { cx: 5.5, cy: 5.75, r: 1.1 }),
        h('path', { d: 'M2.5 11.25L6.25 7.75L9.25 10.5L11.25 8.75L13.75 11.25' }),
      ),
      fileText: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M4 2.25H9.5L12.75 5.5V12.75A1 1 0 0 1 11.75 13.75H4A1 1 0 0 1 3 12.75V3.25A1 1 0 0 1 4 2.25Z' }),
        h('path', { d: 'M9.25 2.25V5.75H12.75M5.5 8.25H10.25M5.5 10.75H8.5' }),
      ),
      bot: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 2.75, y: 4.75, width: 10.5, height: 8.25, rx: 2 }),
        h('path', { d: 'M8 2V4.75M1.5 8.5H2.75M13.25 8.5H14.5M6.25 11H9.75' }),
        h('circle', { cx: 6, cy: 8.5, r: 0.8, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 10, cy: 8.5, r: 0.8, fill: 'currentColor', stroke: 'none' }),
      ),
      compass: ({ size = 16 } = {}) => iconSvg(size,
        h('circle', { cx: 8, cy: 8, r: 6 }),
        h('path', { d: 'M10.5 5.5L9 9L5.5 10.5L7 7L10.5 5.5Z' }),
      ),
      book: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M3 3.25A1.5 1.5 0 0 1 4.5 1.75H13V13.25H4.5A1.5 1.5 0 0 1 3 11.75V3.25Z' }),
        h('path', { d: 'M3 11.75A1.5 1.5 0 0 1 4.5 10.25H13M6 4.75H10.5' }),
      ),
      tag: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2.5 7.75V3.5A1 1 0 0 1 3.5 2.5H7.75L13.4 8.15A1.2 1.2 0 0 1 13.4 9.85L9.85 13.4A1.2 1.2 0 0 1 8.15 13.4L2.5 7.75Z' }),
        h('circle', { cx: 5.5, cy: 5.5, r: 0.85, fill: 'currentColor', stroke: 'none' }),
      ),
      undo: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M5.25 3.5L2.5 6.25L5.25 9' }),
        h('path', { d: 'M2.75 6.25H9.25A3.75 3.75 0 1 1 9.25 13.75H6' }),
      ),
      redo: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M10.75 3.5L13.5 6.25L10.75 9' }),
        h('path', { d: 'M13.25 6.25H6.75A3.75 3.75 0 1 0 6.75 13.75H10' }),
      ),
      search: ({ size = 16 } = {}) => iconSvg(size,
        h('circle', { cx: 7.25, cy: 7.25, r: 4.75 }),
        h('path', { d: 'M10.8 10.8L13.75 13.75' }),
      ),
      edit: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M11.2 2.4L13.6 4.8L5.6 12.8H3.2V10.4L11.2 2.4Z' }),
      ),
      route: ({ size = 16 } = {}) => iconSvg(size,
        h('circle', { cx: 3.5, cy: 4, r: 1.5 }),
        h('circle', { cx: 12.5, cy: 12, r: 1.5 }),
        h('path', { d: 'M5 4H8.5A1.5 1.5 0 0 1 10 5.5V10.5A1.5 1.5 0 0 0 11 12' }),
      ),
      externalLink: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M9.5 2.5H13.5V6.5M13.25 2.75L7.5 8.5' }),
        h('path', { d: 'M12 9.5V12.25A1.25 1.25 0 0 1 10.75 13.5H3.75A1.25 1.25 0 0 1 2.5 12.25V5.25A1.25 1.25 0 0 1 3.75 4H6.5' }),
      ),
      gitBranch: ({ size = 16 } = {}) => iconSvg(size,
        h('circle', { cx: 4.5, cy: 3.75, r: 1.5 }),
        h('circle', { cx: 4.5, cy: 12.25, r: 1.5 }),
        h('circle', { cx: 11.5, cy: 6.25, r: 1.5 }),
        h('path', { d: 'M4.5 5.25V10.75M4.5 10.75C4.5 8.75 11.5 9.25 11.5 7.75' }),
      ),
      copy: ({ size = 16 } = {}) => iconSvg(size,
        h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }),
        h('path', { d: 'M3.5 10.5H3A1 1 0 0 1 2 9.5V3A1 1 0 0 1 3 2H9.5A1 1 0 0 1 10.5 3V3.5' }),
      ),
      focusAgent: ({ size = 16 } = {}) => iconSvg(size,
        h('path', { d: 'M2.5 5.5V3.75A1.25 1.25 0 0 1 3.75 2.5H5.5M10.5 2.5H12.25A1.25 1.25 0 0 1 13.5 3.75V5.5M13.5 10.5V12.25A1.25 1.25 0 0 1 12.25 13.5H10.5M5.5 13.5H3.75A1.25 1.25 0 0 1 2.5 12.25V10.5' }),
        h('circle', { cx: 8, cy: 8, r: 2.25 }),
      ),
    };

    const CSS = `

    .ait-root, .ait-settings-page, .ait-native-modal, .ait-popover {
      --ait-canvas-bg: var(--dsw-static-neutral-bluish-60, #f5f6f7);
      --ait-dot-color: rgba(15, 17, 21, 0.16);
      --ait-card-bg: var(--dsw-alias-bg-layer-1, #ffffff);
      --ait-card-head-bg: rgba(245, 246, 248, 0.72);
      --ait-card-border: rgba(15, 17, 21, 0.09);
      --ait-card-border-hover: rgba(15, 17, 21, 0.18);
      --ait-card-shadow: 0 1px 2px rgba(15, 17, 21, 0.05), 0 6px 18px -4px rgba(15, 17, 21, 0.07);
      --ait-card-shadow-hover: 0 4px 12px rgba(15, 17, 21, 0.07), 0 14px 28px -8px rgba(15, 17, 21, 0.12);
      --ait-accent: var(--dsw-alias-state-business-primary, #4176e6);
      --ait-accent-soft: rgba(65, 118, 230, 0.10);
      --ait-accent-ring: rgba(65, 118, 230, 0.24);
      --ait-glass-bg: rgba(255, 255, 255, 0.84);
      --ait-glass-border: rgba(15, 17, 21, 0.09);
      --ait-glass-shadow: 0 8px 28px -6px rgba(15, 17, 21, 0.12), 0 1px 3px rgba(15, 17, 21, 0.06);
      --ait-surface-subtle: var(--dsw-static-neutral-bluish-60, #f5f6f7);
      --ait-surface-hover: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
      --ait-bar-bg: rgba(255, 255, 255, 0.90);
      --ait-wire-default: #5c687c;
      --ait-cat-lead: #3664d4;
      --ait-cat-lead-bg: rgba(54, 100, 212, 0.10);
      --ait-cat-agent: #5250c8;
      --ait-cat-agent-bg: rgba(82, 80, 200, 0.10);
      --ait-cat-skill: #b87014;
      --ait-cat-skill-bg: rgba(184, 112, 20, 0.11);
      --ait-cat-team: #0f7b72;
      --ait-cat-team-bg: rgba(15, 123, 114, 0.10);
      --ait-cat-media: #bd4462;
      --ait-cat-media-bg: rgba(189, 68, 98, 0.10);
      --ait-cat-config: #47586e;
      --ait-cat-config-bg: rgba(71, 88, 110, 0.10);
      --ait-cat-text: #374151;
      --ait-cat-text-bg: rgba(55, 65, 81, 0.08);
      --ait-warn-bg: rgba(217, 119, 6, 0.11);
      --ait-warn-border: rgba(217, 119, 6, 0.26);
      --ait-error-bg: rgba(220, 38, 38, 0.09);
      --ait-error-border: rgba(220, 38, 38, 0.24);
      --ait-success-bg: rgba(22, 163, 74, 0.10);
      --ait-success-border: rgba(22, 163, 74, 0.24);
    }

    body[data-ds-dark-theme] .ait-root,
    body[data-ds-dark-theme] .ait-settings-page,
    body[data-ds-dark-theme] .ait-native-modal,
    body[data-ds-dark-theme] .ait-popover {
      --ait-canvas-bg: #121316;
      --ait-dot-color: rgba(255, 255, 255, 0.11);
      --ait-card-bg: #1d1e22;
      --ait-card-head-bg: rgba(255, 255, 255, 0.03);
      --ait-card-border: rgba(255, 255, 255, 0.09);
      --ait-card-border-hover: rgba(255, 255, 255, 0.18);
      --ait-card-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 2px 6px rgba(0, 0, 0, 0.35), 0 10px 24px -6px rgba(0, 0, 0, 0.45);
      --ait-card-shadow-hover: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 6px 18px rgba(0, 0, 0, 0.45), 0 16px 34px -8px rgba(0, 0, 0, 0.55);
      --ait-accent: var(--dsw-alias-state-business-primary, #7aaaff);
      --ait-accent-soft: rgba(122, 170, 255, 0.14);
      --ait-accent-ring: rgba(122, 170, 255, 0.32);
      --ait-glass-bg: rgba(29, 30, 35, 0.84);
      --ait-glass-border: rgba(255, 255, 255, 0.11);
      --ait-glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 12px 34px -6px rgba(0, 0, 0, 0.58);
      --ait-surface-subtle: #25262b;
      --ait-surface-hover: rgba(255, 255, 255, 0.07);
      --ait-bar-bg: rgba(21, 22, 26, 0.88);
      --ait-wire-default: #7c8594;
      --ait-cat-lead: #7aaaff;
      --ait-cat-lead-bg: rgba(122, 170, 255, 0.14);
      --ait-cat-agent: #a5a3f7;
      --ait-cat-agent-bg: rgba(165, 163, 247, 0.14);
      --ait-cat-skill: #f0b34c;
      --ait-cat-skill-bg: rgba(240, 179, 76, 0.14);
      --ait-cat-team: #49c6b8;
      --ait-cat-team-bg: rgba(73, 198, 184, 0.14);
      --ait-cat-media: #f086a0;
      --ait-cat-media-bg: rgba(240, 134, 160, 0.14);
      --ait-cat-config: #a0aec0;
      --ait-cat-config-bg: rgba(160, 174, 192, 0.14);
      --ait-cat-text: #cfd3d6;
      --ait-cat-text-bg: rgba(207, 211, 214, 0.10);
      --ait-warn-bg: rgba(245, 158, 11, 0.15);
      --ait-warn-border: rgba(245, 158, 11, 0.30);
      --ait-error-bg: rgba(248, 113, 113, 0.14);
      --ait-error-border: rgba(248, 113, 113, 0.30);
      --ait-success-bg: rgba(74, 222, 128, 0.13);
      --ait-success-border: rgba(74, 222, 128, 0.28);
    }

    .ait-root {
      height: 100%;
      min-height: 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      background: var(--ait-canvas-bg);
      color: var(--dsw-alias-label-primary);
      font: 13px/20px inherit;
      -webkit-font-smoothing: antialiased;
    }

    .ait-icon { display: block; flex-shrink: 0; }


    .ait-bar {
      position: relative;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      flex-wrap: nowrap;
      gap: 12px;
      width: 100%;
      height: 48px;
      min-height: 48px;
      min-width: 0;
      max-width: 100%;
      box-sizing: border-box;
      padding: 0 14px;
      border-bottom: .5px solid var(--ait-card-border);
      background: var(--ait-bar-bg);
      backdrop-filter: blur(16px) saturate(150%);
      overflow: hidden;
      container: ait-bar / inline-size;
    }
    .ait-bar-left {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 1 auto;
      min-width: 132px;
      overflow: hidden;
    }
    .ait-bar-center {
      display: flex;
      align-items: center;
      justify-content: safe center;
      gap: 6px;
      flex: 1 1 auto;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .ait-bar-center::-webkit-scrollbar { display: none; }
    .ait-bar-center > * { flex: none; }
    .ait-bar-right {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 1 auto;
      min-width: 0;
      max-width: 100%;
      margin-left: auto;
      position: sticky;
      right: 0;
      z-index: 2;
      padding-left: 8px;
      overflow: hidden;
      background: linear-gradient(var(--ait-bar-bg), var(--ait-bar-bg)), var(--ait-card-bg);
    }
    .ait-bar-tools {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 1 auto;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .ait-bar-tools:empty { display: none; }
    .ait-bar-tools::-webkit-scrollbar { display: none; }
    .ait-bar-tools > * { flex: none; }
    .ait-bar-right > .ait-status-pill,
    .ait-bar-right > .ait-pause-btn,
    .ait-bar-right > .ait-bar-action { flex: none; }
    .ait-bar-divider {
      width: 1px;
      height: 16px;
      background: var(--ait-card-border);
      flex: none;
      margin: 0 2px;
    }
    .ait-project-trigger {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      max-width: 100%;
      flex: 0 1 auto;
      overflow: hidden;
      height: 30px;
      padding: 0 10px;
      border: .5px solid transparent;
      border-radius: 9px;
      background: transparent;
      color: var(--dsw-alias-label-primary);
      font: inherit;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background .15s ease, border-color .15s ease;
    }
    .ait-project-trigger:hover {
      background: var(--ait-surface-hover);
      border-color: var(--ait-card-border);
    }
    .ait-project-trigger:focus-visible {
      outline: 2px solid var(--ait-accent);
      outline-offset: 1px;
    }
    .ait-project-title {
      max-width: 240px;
      min-width: 72px;
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .ait-bar-stats {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 0 1 auto;
      padding: 0 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: 11.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-tertiary);
      white-space: nowrap;
      user-select: none;
    }
    @container ait-bar (max-width: 820px) {
      .ait-bar-stats { display: none; }
      .ait-bar-action-label { display: none; }
      .ait-project-title { max-width: 132px; }
    }
    @container ait-bar (max-width: 640px) {
      .ait-project-title { max-width: 88px; }
    }
    .ait-add-btn {
      background: var(--ait-accent-soft) !important;
      color: var(--ait-accent) !important;
      border-color: color-mix(in srgb, var(--ait-accent) 26%, transparent) !important;
      font-weight: 500 !important;
    }
    .ait-add-btn:hover {
      background: color-mix(in srgb, var(--ait-accent) 16%, transparent) !important;
      border-color: color-mix(in srgb, var(--ait-accent) 42%, transparent) !important;
    }
    .ait-status-pill {
      display: inline-flex;
      align-items: center;
      flex: none;
      gap: 6px;
      height: 26px;
      padding: 0 10px;
      border: .5px solid var(--ait-card-border);
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-secondary);
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      cursor: pointer;
      transition: background .15s ease, border-color .15s ease, color .15s ease;
    }
    .ait-status-pill:hover {
      background: var(--ait-surface-hover);
      color: var(--dsw-alias-label-primary);
    }
    .ait-status-pill[data-status="running"],
    .ait-status-pill[data-status="revising"],
    .ait-status-pill[data-run-status="running"],
    .ait-status-pill[data-run-status="revising"] {
      background: var(--ait-accent-soft);
      border-color: color-mix(in srgb, var(--ait-accent) 30%, transparent);
      color: var(--ait-accent);
    }
    .ait-status-pill[data-status="paused"],
    .ait-status-pill[data-status="awaiting-promotion"],
    .ait-status-pill[data-status="awaiting-acceptance"],
    .ait-status-pill[data-run-status="paused"],
    .ait-status-pill[data-run-status="awaiting-promotion"],
    .ait-status-pill[data-run-status="awaiting-acceptance"] {
      background: var(--ait-warn-bg);
      border-color: var(--ait-warn-border);
      color: var(--dsw-alias-state-warn-primary, #d97706);
    }
    .ait-status-pill[data-status="blocked"],
    .ait-status-pill[data-status="exhausted"],
    .ait-status-pill[data-run-status="blocked"],
    .ait-status-pill[data-run-status="exhausted"] {
      background: var(--ait-error-bg);
      border-color: var(--ait-error-border);
      color: var(--dsw-alias-state-error-primary);
    }
    .ait-status-pill[data-status="complete"],
    .ait-status-pill[data-run-status="complete"] {
      background: var(--ait-success-bg);
      border-color: var(--ait-success-border);
      color: var(--dsw-alias-state-success-primary);
    }
    .ait-status-round {
      opacity: 0.78;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      padding-left: 2px;
    }
    .ait-status-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      corner-shape: round;
      background: currentColor;
      flex: none;
    }
    .ait-status-pill[data-status="running"] .ait-status-dot,
    .ait-status-pill[data-status="revising"] .ait-status-dot,
    .ait-status-pill[data-run-status="running"] .ait-status-dot,
    .ait-status-pill[data-run-status="revising"] .ait-status-dot,
    .ait-status-dot.is-live {
      animation: ait-pulse 1.8s ease-in-out infinite;
    }
    @keyframes ait-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.4; transform: scale(0.82); }
    }
    .ait-status-pill[data-status="paused"] .ait-status-dot,
    .ait-status-pill[data-run-status="paused"] .ait-status-dot {
      animation: none;
    }
    .ait-pause-btn {
      flex: none;
      white-space: nowrap;
    }
    .ait-pause-btn.is-paused {
      background: var(--ait-warn-bg) !important;
      color: var(--dsw-alias-state-warn-primary, #d97706) !important;
      border-color: var(--ait-warn-border) !important;
    }
    .ait-tab-notice {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: var(--dsw-alias-label-secondary);
      font: inherit;
      font-size: 12.5px;
    }
    .ait-open {
      height: 28px;
      margin: 0;
      padding: 0 9px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--dsw-alias-label-secondary);
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      line-height: 20px;
      cursor: pointer;
      transition: background .15s ease, color .15s ease;
    }
    .ait-open:hover {
      background: var(--ait-surface-hover);
      color: var(--dsw-alias-label-primary);
    }


    .ait-toast {
      position: absolute;
      top: 14px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 20;
      display: inline-flex;
      align-items: center;
      gap: 10px;
      max-width: min(560px, calc(100% - 32px));
      padding: 6px 8px 6px 14px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(20px) saturate(160%);
      border: .5px solid var(--ait-glass-border);
      box-shadow: var(--ait-glass-shadow);
      color: var(--dsw-alias-label-primary);
      font-size: 12.5px;
      line-height: 18px;
      animation: ait-toast-in .2s cubic-bezier(.16, 1, .3, 1);
    }
    .ait-toast.is-error {
      border-color: var(--ait-error-border);
      color: var(--dsw-alias-state-error-primary);
    }
    @keyframes ait-toast-in {
      from { opacity: 0; transform: translate(-50%, -8px) scale(0.97); }
      to { opacity: 1; transform: translate(-50%, 0) scale(1); }
    }


    .ait-body { flex: 1; min-height: 0; display: flex; position: relative; }
    .ait-canvas {
      position: relative;
      flex: 1;
      min-width: 0;
      overflow: hidden;
      touch-action: none;
      background: var(--ait-canvas-bg);
    }
    .ait-canvas::after {
      content: '';
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 1;
      background: radial-gradient(ellipse at center, transparent 58%, rgba(15, 17, 21, 0.035) 100%);
    }
    body[data-ds-dark-theme] .ait-canvas::after {
      background: radial-gradient(ellipse at center, transparent 52%, rgba(0, 0, 0, 0.24) 100%);
    }
    .ait-grid {
      position: absolute;
      inset: 0;
      overflow: hidden;
      background-color: var(--ait-canvas-bg);
      pointer-events: none;
    }
    .ait-grid-layer {
      position: absolute;
      top: 0;
      left: 0;
      width: calc(100% + 96px);
      height: calc(100% + 96px);
      transform-origin: 0 0;
      background-image: radial-gradient(circle, var(--ait-dot-color) 1.05px, transparent 1.05px);
      background-size: 24px 24px;
      will-change: transform;
      contain: strict;
    }
    .ait-world {
      position: absolute;
      top: 0;
      left: 0;
      width: 0;
      height: 0;
      transform-origin: 0 0;
      z-index: 2;
      will-change: transform;
    }
    .ait-canvas.is-interacting .ait-node,
    .ait-canvas.is-interacting .ait-wire-path,
    .ait-canvas.is-interacting .ait-port { transition: none !important; }
    .ait-canvas.is-interacting .ait-node {
      pointer-events: none;
      box-shadow: 0 2px 6px rgba(15, 17, 21, 0.08);
    }
    .ait-canvas.is-interacting .ait-map-caption,
    .ait-canvas.is-interacting .ait-overview,
    .ait-canvas.is-interacting .ait-map-tools,
    .ait-canvas.is-interacting .ait-fullscreen,
    .ait-canvas.is-interacting .ait-focus-pill,
    .ait-canvas.is-interacting .ait-selection-pill,
    .ait-canvas.is-interacting .ait-toast,
    .ait-canvas.is-interacting .ait-dock,
    .ait-canvas.is-interacting .ait-node-quickbar,
    .ait-canvas.is-camera-gliding .ait-map-caption,
    .ait-canvas.is-camera-gliding .ait-overview,
    .ait-canvas.is-camera-gliding .ait-map-tools,
    .ait-canvas.is-camera-gliding .ait-fullscreen,
    .ait-canvas.is-camera-gliding .ait-focus-pill,
    .ait-canvas.is-camera-gliding .ait-selection-pill,
    .ait-canvas.is-camera-gliding .ait-toast,
    .ait-canvas.is-camera-gliding .ait-dock {
      backdrop-filter: none !important;
      background: var(--ait-card-bg) !important;
    }
    .ait-canvas.is-interacting .ait-fiber-glow,
    .ait-canvas.is-interacting .ait-fiber,
    .ait-canvas.is-camera-gliding .ait-fiber-glow,
    .ait-canvas.is-camera-gliding .ait-fiber {
      filter: none !important;
    }
    .ait-marquee {
      position: absolute;
      z-index: 5;
      border: 1px solid var(--ait-accent);
      border-radius: 4px;
      background: var(--ait-accent-soft);
      pointer-events: none;
    }


    .ait-wires { overflow: visible; position: absolute; top: 0; left: 0; z-index: 0; pointer-events: none; }
    .ait-wires path { pointer-events: stroke; cursor: pointer; }
    .ait-wire-hit { stroke: transparent; stroke-width: 14; fill: none; pointer-events: stroke; cursor: pointer; }
    .ait-wire-path { fill: none; pointer-events: none; stroke-linecap: round; stroke-linejoin: round; transition: stroke-opacity .15s ease, stroke-width .15s ease, stroke .15s ease; }
    .ait-wire-path.is-skill:not(.is-active) { stroke-opacity: 0.36; }
    .ait-wire-group:hover .ait-wire-path { stroke-opacity: 1; }
    .ait-fiber-glow, .ait-fiber { pointer-events: none; fill: none; stroke-linecap: round; }
    .ait-fiber-glow {
      stroke: var(--ait-accent);
      stroke-width: 5.5;
      stroke-opacity: .30;
      stroke-dasharray: 16 84;
      filter: blur(2.5px);
      animation: ait-fiber 1.6s linear infinite;
    }
    .ait-fiber {
      stroke: var(--ait-accent);
      stroke-width: 2.25;
      stroke-dasharray: 8 92;
      filter: drop-shadow(0 0 3px var(--ait-accent));
      animation: ait-fiber 1.6s linear infinite;
    }
    @keyframes ait-fiber { to { stroke-dashoffset: -100; } }
    .ait-wire-label { cursor: pointer; }
    .ait-wire-label rect,
    .ait-wire-label-bg {
      fill: var(--ait-card-bg);
      stroke: var(--ait-card-border-hover);
      stroke-width: 1;
    }
    .ait-wire-label.is-selected rect {
      fill: var(--ait-accent);
      stroke: var(--ait-accent);
    }
    .ait-wire-label.is-skill rect {
      fill: var(--ait-card-bg);
      stroke: color-mix(in srgb, var(--ait-cat-skill) 55%, transparent);
    }
    .ait-wire-label text,
    .ait-wire-label-text {
      fill: var(--dsw-alias-label-primary);
      font-size: 10.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      user-select: none;
    }
    .ait-wire-label.is-selected text {
      fill: #ffffff;
    }
    .ait-wire-label.is-skill text {
      fill: var(--ait-cat-skill);
    }


    .ait-node {
      position: absolute;
      z-index: 1;
      isolation: isolate;
      contain: layout style;
      width: 280px;
      background: var(--ait-card-bg);
      border: 1px solid var(--ait-card-border);
      border-radius: 14px;
      box-shadow: var(--ait-card-shadow);
      transition: box-shadow .18s ease, border-color .18s ease, transform .18s cubic-bezier(.16, 1, .3, 1);
    }
    .ait-node:hover {
      border-color: var(--ait-card-border-hover);
      box-shadow: var(--ait-card-shadow-hover);
      z-index: 4;
    }
    .ait-node.selected {
      border-color: var(--ait-accent);
      box-shadow: 0 0 0 2.5px var(--ait-accent-ring), var(--ait-card-shadow-hover);
      z-index: 5;
    }
    .ait-node.selected:hover {
      z-index: 6;
    }
    .ait-node.reserved { border-style: dashed; }
    .ait-node.video { width: 360px; }
    .ait-node[data-status="error"] {
      border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 50%, transparent);
    }
    .ait-node[data-status="generating"] {
      border-color: color-mix(in srgb, var(--ait-accent) 46%, transparent);
    }
    .ait-node.is-paused, .ait-node[data-paused="1"] { opacity: 0.88; }


    .ait-port {
      position: absolute;
      top: 50%;
      margin-top: -6px;
      width: 12px;
      height: 12px;
      border-radius: 999px;
      corner-shape: round;
      border: 1.75px solid var(--ait-wire-default);
      background: var(--ait-card-bg);
      padding: 0;
      cursor: crosshair;
      z-index: 4;
      transition: transform .15s cubic-bezier(.16, 1, .3, 1), border-color .15s ease, background .15s ease, box-shadow .15s ease;
    }
    .ait-port.in { left: -6px; }
    .ait-port.out { right: -6px; }
    .ait-node:hover .ait-port, .ait-node.selected .ait-port { border-color: var(--ait-accent); }
    .ait-port:hover {
      transform: scale(1.3);
      background: var(--ait-accent);
      border-color: var(--ait-accent);
      box-shadow: 0 0 0 4px var(--ait-accent-soft);
    }


    .ait-node-h {
      display: flex;
      align-items: center;
      gap: 7px;
      min-height: 36px;
      padding: 6px 14px;
      background: var(--ait-card-head-bg);
      border-bottom: .5px solid var(--ait-card-border);
      border-radius: 13px 13px 0 0;
      box-sizing: border-box;
    }
    body[data-ds-dark-theme] .ait-node[data-dark-accent="1"] .ait-kind,
    body[data-ds-dark-theme] .ait-node[data-dark-accent="1"] .ait-node-title {
      filter: brightness(1.75) saturate(0.86);
    }
    .ait-kind {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex: none;
      padding: 2px 7px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.01em;
      line-height: 16px;
      background: var(--ait-cat-text-bg);
      color: var(--ait-cat-text);
    }
    .ait-node[data-node-type="lead"] .ait-kind,
    .ait-kicker[data-node-type="lead"],
    .ait-kind[data-node-type="lead"] {
      background: var(--ait-cat-lead-bg);
      color: var(--ait-cat-lead);
    }
    .ait-node[data-node-type="agent"] .ait-kind,
    .ait-node[data-node-group="agent"] .ait-kind,
    .ait-kicker[data-node-type="agent"],
    .ait-kind[data-node-type="agent"] {
      background: var(--ait-cat-agent-bg);
      color: var(--ait-cat-agent);
    }
    .ait-node[data-node-type="skill"] .ait-kind,
    .ait-node[data-node-group="skill"] .ait-kind,
    .ait-kicker[data-node-type="skill"],
    .ait-kind[data-node-type="skill"] {
      background: var(--ait-cat-skill-bg);
      color: var(--ait-cat-skill);
    }
    .ait-node[data-node-type="team"] .ait-kind,
    .ait-node[data-node-group="team"] .ait-kind,
    .ait-kicker[data-node-type="team"],
    .ait-kind[data-node-type="team"] {
      background: var(--ait-cat-team-bg);
      color: var(--ait-cat-team);
    }
    .ait-node[data-node-type="image"] .ait-kind,
    .ait-node[data-node-type="video"] .ait-kind,
    .ait-node[data-node-group="media"] .ait-kind,
    .ait-kicker[data-node-type="image"],
    .ait-kicker[data-node-type="video"],
    .ait-kind[data-node-type="image"],
    .ait-kind[data-node-type="video"] {
      background: var(--ait-cat-media-bg);
      color: var(--ait-cat-media);
    }
    .ait-node[data-node-type="format"] .ait-kind,
    .ait-node[data-node-type="folder"] .ait-kind,
    .ait-node[data-node-group="config"] .ait-kind,
    .ait-node[data-node-group="folder"] .ait-kind,
    .ait-kicker[data-node-type="format"],
    .ait-kicker[data-node-type="folder"],
    .ait-kind[data-node-type="format"],
    .ait-kind[data-node-type="folder"] {
      background: var(--ait-cat-config-bg);
      color: var(--ait-cat-config);
    }
    .ait-node-mark {
      flex: none;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 16px;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-secondary);
      border: .5px solid var(--ait-card-border);
    }
    .ait-node-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 13px;
      font-weight: 600;
      color: var(--dsw-alias-label-primary);
      line-height: 18px;
    }
    .ait-lock {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      border-radius: 999px;
      corner-shape: round;
      font-size: 10.5px;
      font-weight: 500;
      line-height: 16px;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-secondary);
      border: .5px solid var(--ait-card-border);
    }


    .ait-node-b {
      padding: 10px 14px 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
      min-width: 0;
      max-height: 224px;
      overflow: hidden;
      contain: layout style;
    }
    .ait-node.video .ait-node-b {
      max-height: 312px;
    }
    .ait-excerpt {
      margin: 0;
      color: var(--dsw-alias-label-secondary);
      font-size: 12.5px;
      line-height: 19px;
      display: -webkit-box;
      -webkit-line-clamp: 4;
      -webkit-box-orient: vertical;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .ait-media {
      display: block;
      width: 100%;
      max-height: 164px;
      object-fit: cover;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-node.video .ait-media {
      max-height: 224px;
      object-fit: contain;
      background: #0d0e12;
    }
    .ait-node-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-top: 7px;
      border-top: .5px solid var(--ait-card-border);
      margin-top: 2px;
    }
    .ait-node-foot-meta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 1;
    }
    .ait-status {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      font-weight: 500;
      line-height: 16px;
      color: var(--dsw-alias-label-secondary);
      min-width: 0;
    }
    .ait-status.generating {
      padding: 2px 8px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-accent-soft);
      color: var(--ait-accent);
    }
    .ait-status.generating .ait-status-dot {
      animation: ait-pulse 1.5s ease-in-out infinite;
    }
    .ait-status.error {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 8px;
      border-radius: 7px;
      background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
      color: var(--dsw-alias-state-error-primary);
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      box-sizing: border-box;
    }
    .ait-status.done { color: var(--dsw-alias-state-success-primary); }
    .ait-status.skipped { color: var(--dsw-alias-text-tertiary); }
    .ait-node[data-status="skipped"] { border-style: dashed; opacity: 0.68; }
    .ait-node[data-status="skipped"]:hover,
    .ait-node[data-status="skipped"].selected { opacity: 0.92; }
    .ait-retry-btn {
      height: 24px !important;
      padding: 0 8px !important;
      font-size: 11.5px !important;
      border-radius: 7px !important;
      flex: none;
      transition: opacity .15s ease, background .15s ease, color .15s ease;
    }
    .ait-node[data-status="done"] .ait-retry-btn { opacity: 0.62; }
    .ait-node[data-status="done"]:hover .ait-retry-btn,
    .ait-node[data-status="done"].selected .ait-retry-btn { opacity: 1; }
    .ait-node[data-status="error"] .ait-retry-btn {
      border-color: var(--ait-error-border) !important;
      color: var(--dsw-alias-state-error-primary) !important;
    }
    .ait-team-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      align-self: flex-start;
      padding: 2px 8px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-cat-team-bg);
      color: var(--ait-cat-team);
      font-size: 11.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
    }
    .ait-worker-names {
      margin: 0;
      overflow: hidden;
      color: var(--dsw-alias-label-secondary);
      font-size: 11.5px;
      line-height: 17px;
      white-space: nowrap;
      text-overflow: ellipsis;
    }


    .ait-skeleton {
      position: relative;
      overflow: hidden;
      min-height: 152px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-node.video .ait-skeleton { min-height: 216px; }
    .ait-skeleton-bar {
      position: absolute;
      z-index: 2;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      background: var(--ait-accent-soft);
    }
    .ait-skeleton-bar > span {
      display: block;
      height: 100%;
      background: var(--ait-accent);
      border-radius: 0 99px 99px 0;
      transition: width .6s cubic-bezier(.16, 1, .3, 1);
    }
    .ait-skeleton-body { display: flex; flex-direction: column; gap: 8px; padding: 14px 12px 12px; }
    .ait-skeleton-block, .ait-skeleton-line {
      border-radius: 8px;
      background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 14%, transparent);
    }
    .ait-skeleton-block { height: 86px; }
    .ait-node.video .ait-skeleton-block { height: 144px; }
    .ait-skeleton-line { height: 9px; border-radius: 99px; }
    .ait-skeleton-line.short { width: 58%; }
    .ait-skeleton-label {
      color: var(--dsw-alias-label-secondary);
      font-size: 11.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
    }
    .ait-skeleton::after {
      content: "";
      position: absolute;
      z-index: 1;
      inset: -20% auto -20% -30%;
      width: 52%;
      background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ait-card-bg) 72%, transparent), transparent);
      animation: ait-sweep 1.8s ease-in-out infinite;
      pointer-events: none;
    }
    @keyframes ait-sweep { from { transform: translateX(-40%); } to { transform: translateX(320%); } }
    .ait-upstream-bar {
      position: absolute;
      z-index: 2;
      top: 0;
      left: 12px;
      right: 12px;
      height: 2.5px;
      border-radius: 99px;
      background: var(--ait-accent-soft);
      overflow: hidden;
    }
    .ait-upstream-bar > span { display: block; height: 100%; border-radius: inherit; background: var(--ait-accent); }


    .ait-folder {
      border-style: dashed;
      background: color-mix(in srgb, var(--ait-card-bg) 92%, var(--ait-surface-subtle));
    }
    .ait-folder-b {
      min-height: 76px;
      align-items: center;
      justify-content: center;
      gap: 8px;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-folder-mark {
      width: 40px;
      height: 28px;
      border-radius: 6px;
      background: var(--ait-cat-config-bg);
      border: 1px solid color-mix(in srgb, var(--ait-cat-config) 28%, transparent);
      color: var(--ait-cat-config);
      position: relative;
      display: grid;
      place-items: center;
    }
    .ait-folder-mark::before {
      content: '';
      position: absolute;
      left: 4px;
      top: -6px;
      width: 15px;
      height: 6px;
      border-radius: 3px 3px 0 0;
      background: color-mix(in srgb, var(--ait-cat-config) 28%, transparent);
    }
    .ait-folder-count {
      display: inline-flex;
      align-items: center;
      padding: 1px 7px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-secondary);
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
    }
    .ait-folder-head {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .ait-folder-head .ait-folder-count { margin-right: auto; }
    .ait-folder-files { width: 100%; display: flex; flex-direction: column; gap: 4px; max-height: 124px; overflow: auto; }
    .ait-folder-file { width: 100%; justify-content: flex-start; gap: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
    .ait-folder-file-kind {
      flex: none;
      padding: 1px 5px;
      border-radius: 5px;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-tertiary);
      font-size: 10.5px;
      font-weight: 600;
    }
    .ait-folder-file-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }


    .ait-state-card {
      margin: auto;
      max-width: 360px;
      padding: 24px 26px;
      border-radius: 18px;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-card-border);
      box-shadow: var(--ait-card-shadow);
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .ait-state-card.is-error { border-color: var(--ait-error-border); }
    .ait-state-icon {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      display: grid;
      place-items: center;
      background: var(--ait-accent-soft);
      color: var(--ait-accent);
    }
    .ait-state-card.is-error .ait-state-icon {
      background: var(--ait-error-bg);
      color: var(--dsw-alias-state-error-primary);
    }
    .ait-state-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary); }
    .ait-state-desc { margin: 0; font-size: 12.5px; line-height: 18px; color: var(--dsw-alias-label-secondary); }


    .ait-empty-state {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      pointer-events: none;
      z-index: 3;
      padding: 24px;
    }
    .ait-empty-card {
      pointer-events: auto;
      max-width: 420px;
      width: 100%;
      padding: 28px 28px 22px;
      border-radius: 20px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(20px) saturate(160%);
      border: .5px solid var(--ait-glass-border);
      box-shadow: var(--ait-glass-shadow);
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .ait-empty-icon {
      width: 44px;
      height: 44px;
      border-radius: 14px;
      display: grid;
      place-items: center;
      background: var(--ait-accent-soft);
      color: var(--ait-accent);
      margin-bottom: 2px;
    }
    .ait-empty-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 600;
      color: var(--dsw-alias-label-primary);
      letter-spacing: -0.01em;
    }
    .ait-empty-desc,
    .ait-empty-hint {
      margin: 0;
      max-width: 330px;
      font-size: 12.5px;
      line-height: 19px;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-empty-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 6px;
    }
    .ait-empty-shortcuts,
    .ait-empty-keys {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 6px;
      margin: 8px 0 0;
      padding-top: 12px;
      border-top: .5px solid var(--ait-card-border);
      width: 100%;
      font-size: 11px;
      line-height: 16px;
      color: var(--dsw-alias-label-tertiary);
    }
    .ait-empty-shortcut-chip {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 6px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      font-size: 11px;
      color: var(--dsw-alias-label-secondary);
      white-space: nowrap;
    }
    .ait-kbd {
      display: inline-flex;
      align-items: center;
      padding: 1px 5px;
      border-radius: 5px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10.5px;
      font-weight: 500;
      color: var(--dsw-alias-label-secondary);
    }


    .ait-map {
      position: absolute;
      left: 16px;
      bottom: 16px;
      z-index: 6;
      width: 216px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transform: translateZ(0);
      backface-visibility: hidden;
    }
    .ait-map-caption {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 10px;
      border-radius: 10px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(18px) saturate(160%);
      border: .5px solid var(--ait-glass-border);
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-overview {
      position: relative;
      width: 216px;
      height: 136px;
      padding: 0;
      overflow: hidden;
      border: .5px solid var(--ait-glass-border);
      border-radius: 14px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(18px) saturate(160%);
      box-shadow: var(--ait-glass-shadow);
      cursor: grab;
      transform: translateZ(0);
      backface-visibility: hidden;
    }
    .ait-overview:focus-visible { outline: 2px solid var(--ait-accent); outline-offset: 2px; }
    .ait-overview:active { cursor: grabbing; }
    .ait-overview.is-empty { display: none; }
    .ait-overview svg { display: block; width: 100%; height: 100%; }
    .ait-overview-mask {
      fill: var(--ait-accent-soft);
      stroke: var(--ait-accent);
      stroke-width: 1.35;
      rx: 3;
    }
    .ait-map-tools {
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      box-sizing: border-box;
      padding: 4px;
      border-radius: 12px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(18px) saturate(160%);
      border: .5px solid var(--ait-glass-border);
      box-shadow: var(--ait-glass-shadow);
      gap: 2px;
    }
    .ait-map-tools button {
      border: 0 !important;
      background: transparent !important;
      box-shadow: none !important;
      border-radius: 8px !important;
      color: var(--dsw-alias-label-secondary);
      transition: background .14s ease, color .14s ease;
    }
    .ait-map-tools button:hover {
      background: var(--ait-surface-hover) !important;
      color: var(--dsw-alias-label-primary) !important;
    }
    .ait-map-tools button.is-active {
      background: var(--ait-accent-soft) !important;
      color: var(--ait-accent) !important;
    }
    .ait-map-tools button.is-suspended {
      background: var(--ait-warn-bg) !important;
      color: var(--dsw-alias-state-warn-primary, #d97706) !important;
    }
    .ait-map-tools button:not(.ait-zoom-readout) {
      width: 28px;
      height: 28px;
      min-width: 28px;
      padding: 0 !important;
    }
    .ait-hud-sep {
      width: 1px;
      height: 16px;
      background: var(--ait-card-border);
      flex: none;
      margin: 0 2px;
    }
    .ait-zoom-readout {
      min-width: 44px;
      height: 28px;
      padding: 0 5px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--dsw-alias-label-secondary);
      font: inherit;
      font-size: 11.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      contain: layout style paint;
    }



    .ait-mm-stage {
      position: relative;
      width: 100%;
      max-width: 100%;
      min-width: 0;
      box-sizing: border-box;
      overflow: hidden;
      padding: 9px 10px 10px;
      border-radius: 10px;
      background-color: var(--ait-surface-subtle);
      background-image: radial-gradient(circle, var(--ait-dot-color) 0.9px, transparent 0.9px);
      background-size: 14px 14px;
      border: .5px solid var(--ait-card-border);
    }
    .ait-mindmap {
      position: relative;
      width: 100%;
      max-width: 100%;
      min-width: 0;
      box-sizing: border-box;
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 5px 5px;
      --mm-hue: var(--ait-accent);
    }
    .ait-mm-stage.has-branches .ait-mindmap {
      padding-left: 24px;
    }
    .ait-mm-stage.has-branches .ait-mindmap::before {
      content: '';
      position: absolute;
      left: 7px;
      top: 26px;
      bottom: 12px;
      width: 1.5px;
      border-radius: 99px;
      background: linear-gradient(180deg, color-mix(in srgb, var(--ait-accent) 52%, transparent), color-mix(in srgb, var(--ait-card-border-hover) 62%, transparent));
      pointer-events: none;
    }
    .ait-mindmap li {
      position: relative;
      box-sizing: border-box;
      min-width: 0;
      font-size: 11.5px;
      line-height: 16px;
      color: var(--dsw-alias-label-primary);
    }
    .ait-mm-label {
      flex: 1 1 auto;
      min-width: 0;
      max-width: 100%;
      overflow: hidden;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .ait-mindmap li.is-root,
    .ait-mindmap li[data-depth="0"] {
      flex: 0 0 100%;
      width: 100%;
      max-width: 100%;
      z-index: 2;
      display: flex;
      align-items: flex-start;
      gap: 7px;
      padding: 6px 10px;
      border-radius: 9px;
      background: linear-gradient(135deg, color-mix(in srgb, var(--ait-accent) 16%, var(--ait-card-bg)), color-mix(in srgb, var(--ait-cat-agent) 10%, var(--ait-card-bg)));
      border: 1px solid color-mix(in srgb, var(--ait-accent) 36%, transparent);
      box-shadow: 0 1px 3px rgba(15, 17, 21, 0.06);
      font-size: 12px;
      line-height: 17px;
      font-weight: 650;
      color: var(--dsw-alias-label-primary);
      overflow: hidden;
    }
    .ait-mindmap li.is-root > .ait-mm-label,
    .ait-mindmap li[data-depth="0"] > .ait-mm-label {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .ait-mm-stage.has-branches .ait-mindmap li.is-root,
    .ait-mm-stage.has-branches .ait-mindmap li[data-depth="0"] {
      margin-left: -24px;
      flex: 0 0 calc(100% + 24px);
      width: calc(100% + 24px);
      max-width: calc(100% + 24px);
    }
    .ait-mindmap li.is-root::before,
    .ait-mindmap li[data-depth="0"]::before {
      content: '';
      width: 7px;
      height: 7px;
      margin-top: 5px;
      border-radius: 999px;
      corner-shape: round;
      flex: none;
      background: var(--ait-accent);
      box-shadow: 0 0 0 3px var(--ait-accent-soft);
    }
    .ait-mindmap li[data-branch="0"] { --mm-hue: var(--ait-accent); }
    .ait-mindmap li[data-branch="1"] { --mm-hue: var(--ait-cat-team); }
    .ait-mindmap li[data-branch="2"] { --mm-hue: var(--ait-cat-skill); }
    .ait-mindmap li[data-branch="3"] { --mm-hue: var(--ait-cat-media); }
    .ait-mindmap li.is-branch,
    .ait-mindmap li[data-depth="1"] {
      flex: 0 0 calc(100% + 6px);
      width: calc(100% + 6px);
      max-width: calc(100% + 6px);
      margin-left: -6px;
      margin-top: 3px;
      display: flex;
      align-items: flex-start;
      gap: 6px;
      padding: 4px 9px;
      border-radius: 8px;
      background: var(--ait-card-bg);
      border: .5px solid color-mix(in srgb, var(--mm-hue) 34%, var(--ait-card-border));
      box-shadow: 0 1px 2px rgba(15, 17, 21, 0.04);
      font-weight: 600;
      color: var(--dsw-alias-label-primary);
      overflow: visible;
    }
    .ait-mindmap li.is-branch > .ait-mm-label,
    .ait-mindmap li[data-depth="1"] > .ait-mm-label {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .ait-mindmap li.is-branch::before,
    .ait-mindmap li[data-depth="1"]::before {
      content: '';
      position: absolute;
      left: -11px;
      top: -6px;
      width: 11px;
      height: 20px;
      border-left: 1.5px solid color-mix(in srgb, var(--mm-hue) 68%, transparent);
      border-bottom: 1.5px solid color-mix(in srgb, var(--mm-hue) 68%, transparent);
      border-bottom-left-radius: 7px;
      pointer-events: none;
    }
    .ait-mindmap li.is-branch::after,
    .ait-mindmap li[data-depth="1"]::after {
      content: '';
      order: -1;
      width: 6px;
      height: 6px;
      margin-top: 5px;
      border-radius: 999px;
      corner-shape: round;
      flex: none;
      background: var(--mm-hue);
    }
    .ait-mindmap li.is-leaf,
    .ait-mindmap li[data-depth="2"],
    .ait-mindmap li[data-depth="3"] {
      flex: 0 1 auto;
      max-width: 100%;
      min-width: 0;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2.5px 8px;
      border-radius: 999px;
      corner-shape: round;
      background: color-mix(in srgb, var(--mm-hue) 9%, var(--ait-card-bg));
      border: .5px solid color-mix(in srgb, var(--mm-hue) 26%, var(--ait-card-border));
      color: var(--dsw-alias-label-secondary);
      font-size: 11px;
      line-height: 15px;
      overflow: hidden;
    }
    .ait-mindmap li.is-leaf > .ait-mm-label,
    .ait-mindmap li[data-depth="2"] > .ait-mm-label,
    .ait-mindmap li[data-depth="3"] > .ait-mm-label {
      display: block;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-mindmap li.is-leaf::before {
      content: '';
      width: 4px;
      height: 4px;
      border-radius: 999px;
      corner-shape: round;
      flex: none;
      background: var(--mm-hue);
      opacity: 0.78;
    }
    .ait-preview-doc .ait-mm-stage {
      padding: 12px 14px;
      margin-bottom: 12px;
    }
    .ait-preview-doc .ait-mindmap { gap: 7px 6px; }
    .ait-preview-doc .ait-mindmap li.is-root { font-size: 13px; line-height: 19px; padding: 7px 12px; }
    .ait-preview-doc .ait-mindmap li.is-branch { font-size: 12.5px; line-height: 18px; padding: 5px 11px; }
    .ait-preview-doc .ait-mindmap li.is-leaf { font-size: 12px; line-height: 17px; padding: 4px 10px; border-radius: 10px; align-items: flex-start; }
    .ait-preview-doc .ait-mindmap li.is-leaf::before { margin-top: 6px; }
    .ait-preview-doc .ait-mm-label { display: block; -webkit-line-clamp: unset; white-space: normal; }


    .ait-conversation-card {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: 8px 10px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-conversation-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      line-height: 16px;
    }
    .ait-conversation-role {
      font-weight: 600;
      color: var(--ait-cat-agent);
      text-transform: capitalize;
    }
    .ait-conversation-state {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--dsw-alias-label-tertiary);
      font-weight: 500;
    }
    .ait-conversation-state.is-live { color: var(--ait-accent); }
    .ait-conversation-activity {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 8px;
      border-radius: 999px;
      background: var(--ait-accent-soft);
      color: var(--ait-accent);
      font-size: 11px;
      line-height: 15px;
      font-weight: 500;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      align-self: flex-start;
      max-width: 100%;
    }
    .ait-conversation-tool {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-conversation-text {
      margin: 0;
      font-size: 12px;
      line-height: 18px;
      color: var(--dsw-alias-label-primary);
      display: -webkit-box;
      -webkit-line-clamp: 4;
      -webkit-box-orient: vertical;
      overflow: hidden;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .ait-conversation-text[data-streaming="true"]::after {
      content: '';
      display: inline-block;
      width: 6px;
      height: 12px;
      margin-left: 3px;
      vertical-align: -1px;
      border-radius: 2px;
      background: var(--ait-accent);
      animation: ait-caret 1s steps(2, start) infinite;
    }
    @keyframes ait-caret { to { opacity: 0; } }
    .ait-conversation-open {
      flex: 0 0 auto;
      align-self: flex-start;
      height: 24px !important;
      padding: 0 8px !important;
      font-size: 11.5px !important;
      border-radius: 7px !important;
      background: var(--ait-card-bg) !important;
      border: .5px solid var(--ait-card-border) !important;
      color: var(--dsw-alias-label-primary) !important;
    }
    .ait-conversation-open:hover {
      border-color: var(--ait-accent) !important;
      color: var(--ait-accent) !important;
    }


    .ait-declared-card {
      margin: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 174px;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-width: thin;
      overscroll-behavior: contain;
    }
    .ait-declared-card.grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-content: start;
      gap: 6px;
      max-height: 174px;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-width: thin;
      overscroll-behavior: contain;
    }
    .ait-declared-field {
      flex: 0 0 auto;
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
      padding: 5px 8px;
      border-radius: 8px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      overflow: hidden;
    }
    .ait-declared-card.grid .ait-declared-field.is-wide { grid-column: 1 / -1; }
    .ait-declared-field dt {
      margin: 0;
      font-size: 10.5px;
      font-weight: 600;
      color: var(--dsw-alias-label-tertiary);
      letter-spacing: 0.01em;
    }
    .ait-declared-field dd {
      margin: 0;
      font-size: 12px;
      line-height: 17px;
      color: var(--dsw-alias-label-primary);
      overflow-wrap: anywhere;
      min-width: 0;
    }
    .ait-declared-text {
      margin: 0;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .ait-declared-field ul {
      margin: 0;
      padding-left: 14px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ait-declared-field li {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-declared-more {
      display: inline-flex;
      align-items: center;
      margin-top: 2px;
      padding: 0 6px;
      border-radius: 999px;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-card-border);
      color: var(--dsw-alias-label-tertiary);
      font-size: 10px;
      font-weight: 600;
      width: fit-content;
    }
    .ait-declared-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 7px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-accent-soft);
      color: var(--ait-accent);
      font-size: 11px;
      font-weight: 600;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-card-code {
      margin: 0;
      padding: 6px 8px;
      border-radius: 8px;
      background: var(--dsw-alias-markdown-code-block, #16181d);
      color: var(--dsw-alias-label-primary);
      font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 11px;
      line-height: 15px;
      max-height: 84px;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
      border: .5px solid var(--ait-card-border);
    }
    .ait-image-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }
    .ait-image-grid .ait-media { height: 108px; max-height: 108px; object-fit: cover; }


    .ait-spec-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .ait-spec-chip {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-primary);
    }
    .ait-script-card {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ait-script-slug {
      padding: 4px 8px;
      border-radius: 7px;
      background: var(--ait-surface-subtle);
      border-left: 2.5px solid var(--ait-cat-text);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--dsw-alias-label-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-team-feed {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .ait-team-msg {
      display: flex;
      align-items: baseline;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 8px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      font-size: 11.5px;
      line-height: 16px;
    }
    .ait-team-author {
      flex: none;
      font-weight: 600;
      color: var(--ait-cat-team);
    }
    .ait-team-text {
      flex: 1;
      min-width: 0;
      color: var(--dsw-alias-label-secondary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-media-meta {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }


    .ait-node.compact {
      border-width: 1.5px;
    }
    .ait-node.compact .ait-node-h {
      min-height: 46px;
      padding: 8px 14px;
      border-bottom-color: transparent;
      border-radius: 13px;
    }
    .ait-node.compact .ait-node-title {
      font-size: 15px;
      line-height: 22px;
      font-weight: 700;
    }
    .ait-node.compact .ait-kind {
      font-size: 12px;
      padding: 3px 8px;
    }
    .ait-node.compact .ait-node-b {
      padding: 0 14px 10px;
      gap: 6px;
    }
    .ait-node.compact .ait-media { max-height: 112px; }
    .ait-node.compact .ait-node-foot {
      border-top: 0;
      padding-top: 0;
    }
    .ait-canvas[data-zoom-lod="overview"] .ait-node {
      border-width: 2.5px;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
    }
    .ait-canvas[data-zoom-lod="overview"] .ait-node-h {
      min-height: 64px;
      padding: 12px 16px;
      flex-wrap: wrap;
      gap: 6px 8px;
    }
    .ait-canvas[data-zoom-lod="overview"] .ait-kind {
      font-size: 14px;
      padding: 4px 10px;
      line-height: 18px;
    }
    .ait-canvas[data-zoom-lod="overview"] .ait-node-title {
      font-size: 20px;
      line-height: 26px;
      font-weight: 700;
      flex-basis: 100%;
    }
    .ait-canvas[data-zoom-lod="overview"] .ait-port {
      width: 16px;
      height: 16px;
      top: 50%;
      margin-top: -8px;
    }
    .ait-canvas[data-zoom-lod="overview"] .ait-port.in { left: -8px; }
    .ait-canvas[data-zoom-lod="overview"] .ait-port.out { right: -8px; }


    .ait-wires.has-focus .ait-wire-path:not(.is-active):not(.is-focus-context) {
      stroke-opacity: 0.09 !important;
    }
    .ait-wires.has-focus .ait-wire-path.is-focus-context {
      stroke-opacity: 0.56 !important;
      transition: stroke-opacity .22s ease;
    }
    .ait-wires.is-agent-focus .ait-wire-path.is-focus-fading {
      stroke-opacity: 0 !important;
      transition: stroke-opacity .38s cubic-bezier(.32, .72, 0, 1);
    }
    .ait-wires.is-quiet .ait-wire-path:not(.is-active):not(.is-focus-context) {
      stroke-opacity: 0.11 !important;
    }
    .ait-node.is-connected:not(.selected) {
      border-color: color-mix(in srgb, var(--ait-accent) 44%, var(--ait-card-border));
      z-index: 2;
    }
    .ait-node.is-focus-target:not(.selected) {
      border-color: color-mix(in srgb, var(--ait-accent) 52%, var(--ait-card-border));
      box-shadow: 0 0 0 1.5px var(--ait-accent-soft), var(--ait-card-shadow-hover);
      z-index: 3;
      transition: opacity .36s cubic-bezier(.32, .72, 0, 1), box-shadow .36s cubic-bezier(.32, .72, 0, 1), border-color .36s cubic-bezier(.32, .72, 0, 1);
    }
    .ait-node.is-focus-context:not(.selected) {
      border-color: color-mix(in srgb, var(--ait-card-border) 92%, var(--ait-accent) 18%);
      z-index: 2;
      transition: opacity .26s cubic-bezier(.32, .72, 0, 1), border-color .22s ease;
    }
    .ait-node.is-focus-context > .ait-node-h,
    .ait-node.is-focus-context > .ait-node-b,
    .ait-node.is-focus-context > .ait-port {
      opacity: 0.82;
      transition: opacity .2s ease;
    }
    .ait-node.is-focus-context:hover > .ait-node-h,
    .ait-node.is-focus-context:hover > .ait-node-b,
    .ait-node.is-focus-context:hover > .ait-port {
      opacity: 0.98;
    }
    .ait-node.is-focus-fading {
      opacity: 0;
      pointer-events: none;
      transition: opacity .36s cubic-bezier(.32, .72, 0, 1);
    }
    .ait-node.is-connected:hover:not(.selected) {
      z-index: 4;
    }
    .ait-node.is-dimmed {
      border-color: color-mix(in srgb, var(--ait-card-border) 78%, transparent);
      box-shadow: 0 1px 2px rgba(15, 17, 21, 0.03);
    }
    .ait-node.is-dimmed > .ait-node-h,
    .ait-node.is-dimmed > .ait-node-b,
    .ait-node.is-dimmed > .ait-port {
      opacity: 0.44;
      transition: opacity .15s ease;
    }
    .ait-focus-pill {
      position: absolute;
      top: 14px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 15;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 8px 5px 12px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(20px) saturate(160%);
      border: .5px solid color-mix(in srgb, var(--ait-accent) 32%, var(--ait-glass-border));
      box-shadow: var(--ait-glass-shadow);
      color: var(--dsw-alias-label-primary);
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      animation: ait-toast-in .28s cubic-bezier(.32, .72, 0, 1);
    }
    .ait-focus-pill.is-suspended {
      border-color: var(--ait-warn-border);
    }
    .ait-focus-pill-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--ait-accent);
      flex: none;
      animation: ait-pulse 1.6s ease-in-out infinite;
    }
    .ait-focus-pill.is-suspended .ait-focus-pill-dot {
      background: var(--dsw-alias-state-warn-primary, #d97706);
      animation: none;
    }
    .ait-focus-pill-meta {
      color: var(--dsw-alias-label-secondary);
      font-size: 11.5px;
    }
    .ait-focus-pill-btn {
      height: 22px !important;
      padding: 0 8px !important;
      font-size: 11.5px !important;
      border-radius: 999px !important;
    }


    .ait-node-quickbar {
      position: absolute;
      bottom: calc(100% + 8px);
      right: 0;
      z-index: 12;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 10px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(18px) saturate(160%);
      border: .5px solid var(--ait-glass-border);
      box-shadow: var(--ait-glass-shadow);
      animation: ait-quickbar-in .14s cubic-bezier(.16, 1, .3, 1);
    }
    @keyframes ait-quickbar-in {
      from { opacity: 0; transform: translateY(4px) scale(0.97); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .ait-node-quickbar button {
      height: 26px !important;
      padding: 0 8px !important;
      font-size: 11.5px !important;
      border-radius: 7px !important;
    }


    .ait-search-mask {
      position: absolute;
      inset: 0;
      z-index: 25;
      background: color-mix(in srgb, var(--dsw-alias-bg-mask-1, rgba(0,0,0,0.32)) 75%, transparent);
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding-top: min(14vh, 96px);
    }
    .ait-search-panel {
      width: min(460px, calc(100% - 32px));
      border-radius: 16px;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-glass-border);
      box-shadow: var(--ait-glass-shadow);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .ait-search-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-bottom: .5px solid var(--ait-card-border);
      color: var(--dsw-alias-label-tertiary);
    }
    .ait-search-input {
      flex: 1;
      border: 0;
      background: transparent;
      color: var(--dsw-alias-label-primary);
      font: inherit;
      font-size: 13.5px;
      line-height: 22px;
      outline: none;
    }
    .ait-search-list {
      max-height: 320px;
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ait-search-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      border: 0;
      background: transparent;
      padding: 8px 10px;
      border-radius: 9px;
      cursor: pointer;
      text-align: left;
      color: var(--dsw-alias-label-primary);
      font: inherit;
    }
    .ait-search-item:hover,
    .ait-search-item.is-active {
      background: var(--ait-surface-hover);
    }
    .ait-search-item-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .ait-search-empty { margin: 0; padding: 20px 14px; text-align: center; color: var(--dsw-alias-label-tertiary); font-size: 12.5px; }


    .ait-config-group {
      grid-column: 1 / -1;
      margin: 0;
      padding: 10px 12px;
      border-radius: 10px;
      border: .5px solid var(--ait-card-border);
      background: var(--ait-surface-subtle);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ait-config-group legend {
      padding: 0 4px;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-config-list-item {
      display: flex;
      align-items: flex-start;
      gap: 6px;
    }
    .ait-config-list-item > :first-child { flex: 1; min-width: 0; }
    .ait-zoom-readout:hover {
      background: var(--ait-surface-hover);
      color: var(--dsw-alias-label-primary);
    }
    .ait-fullscreen {
      position: absolute;
      right: 16px;
      bottom: 16px;
      z-index: 7;
      width: 34px;
      height: 34px;
      padding: 0 !important;
      border-radius: 12px !important;
      background: var(--ait-glass-bg) !important;
      backdrop-filter: blur(18px) saturate(160%);
      border: .5px solid var(--ait-glass-border) !important;
      box-shadow: var(--ait-glass-shadow);
      color: var(--dsw-alias-label-secondary);
      transition: right .22s cubic-bezier(.16, 1, .3, 1), background .15s ease, color .15s ease;
    }
    .ait-fullscreen:hover { color: var(--dsw-alias-label-primary) !important; }
    .ait-fullscreen.with-inspector { right: 396px; }
    .ait-selection-pill {
      position: absolute;
      bottom: 16px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 6;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 8px 5px 12px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(18px) saturate(160%);
      border: .5px solid var(--ait-glass-border);
      box-shadow: var(--ait-glass-shadow);
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-primary);
    }


    .ait-dock {
      position: absolute;
      z-index: 8;
      top: 12px;
      right: 12px;
      bottom: 12px;
      left: auto;
      width: min(372px, calc(100% - 24px));
      max-height: none;
      display: flex;
      flex-direction: column;
      padding: 0;
      border: .5px solid var(--ait-glass-border);
      border-radius: 16px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(24px) saturate(160%);
      box-shadow: var(--ait-glass-shadow);
      overflow: hidden;
      animation: ait-drawer-in .2s cubic-bezier(.16, 1, .3, 1);
    }
    @keyframes ait-drawer-in {
      from { opacity: 0; transform: translateX(14px); }
      to { opacity: 1; transform: translateX(0); }
    }
    .ait-dock-h {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
      min-width: 0;
      padding: 14px 14px 12px;
      border-bottom: .5px solid var(--ait-card-border);
      flex-shrink: 0;
    }
    .ait-dock-title-wrap {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
    }
    .ait-dock-h .ait-kicker {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex: none;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-secondary);
      font-size: 11px;
      font-weight: 600;
      line-height: 16px;
      letter-spacing: 0.01em;
    }
    .ait-dock-close {
      width: 26px;
      height: 26px;
      min-width: 26px;
      padding: 0 !important;
      border-radius: 8px !important;
      flex: none;
    }
    .ait-title-input,
    .ait-dock .ait-native-title {
      width: 100%;
      box-sizing: border-box;
      border: .5px solid transparent;
      border-radius: 8px;
      background: transparent;
      color: var(--dsw-alias-label-primary);
      padding: 4px 6px;
      margin: 0 -6px;
      width: calc(100% + 12px);
      height: 32px;
      font: inherit;
      font-size: 15px;
      font-weight: 600;
      line-height: 22px;
      letter-spacing: -0.01em;
      transition: background .15s ease, border-color .15s ease, box-shadow .15s ease;
    }
    .ait-dock .ait-native-title:hover {
      background: var(--ait-surface-subtle);
      border-color: var(--ait-card-border);
    }
    .ait-dock .ait-native-title:focus {
      outline: none;
      background: var(--dsw-specific-input-major, var(--ait-card-bg));
      border-color: var(--ait-accent);
      box-shadow: 0 0 0 3px var(--ait-accent-soft);
    }
    .ait-dock-readonly-title {
      display: block;
      font-size: 15px;
      font-weight: 600;
      line-height: 22px;
      color: var(--dsw-alias-label-primary);
    }
    .ait-dock-toggle-row,
    .ait-check-field {
      padding: 8px 10px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-dock-notice {
      margin: 0;
      padding: 8px 10px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-dock-controls {
      flex: 1;
      min-height: 0;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .ait-inspector-primary {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      width: 100%;
      min-width: 0;
      align-items: start;
    }
    .ait-inspector-primary > .ait-field.wide,
    .ait-inspector-primary > .ait-context-editor,
    .ait-inspector-primary > .ait-check,
    .ait-inspector-primary > .dsh-checkbox,
    .ait-inspector-primary > .ait-details,
    .ait-inspector-primary > .ait-note,
    .ait-inspector-primary > .ait-error,
    .ait-inspector-primary > .ait-warn,
    .ait-inspector-primary > .ait-row,
    .ait-inspector-primary > .ait-pre,
    .ait-inspector-primary > fieldset,
    .ait-inspector-primary > .ait-advanced {
      grid-column: 1 / -1;
    }
    .ait-dock-controls > .ait-advanced { width: 100%; }
    .ait-advanced {
      width: 100%;
      min-width: 0;
      border-top: .5px solid var(--ait-card-border);
      padding-top: 6px;
    }
    .ait-advanced-content {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      width: 100%;
      min-width: 0;
      padding: 10px 0 4px;
      align-items: start;
    }
    .ait-advanced-content > .ait-field.wide,
    .ait-advanced-content > .ait-context-editor,
    .ait-advanced-content > .ait-check,
    .ait-advanced-content > .dsh-checkbox,
    .ait-advanced-content > .ait-details,
    .ait-advanced-content > .ait-note,
    .ait-advanced-content > .ait-error,
    .ait-advanced-content > .ait-warn,
    .ait-advanced-content > .ait-run,
    .ait-advanced-content > .ait-pre,
    .ait-advanced-content > fieldset {
      grid-column: 1 / -1;
    }
    .ait-dock-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 10px 14px;
      border-top: .5px solid var(--ait-card-border);
      background: var(--ait-card-head-bg);
      flex-shrink: 0;
    }
    .ait-dock-spacer { flex: 1; }


    .ait-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
      color: var(--dsw-alias-label-secondary);
      font-size: 11.5px;
      font-weight: 500;
      line-height: 16px;
    }
    .ait-text {
      width: 100%;
      min-height: 88px;
      box-sizing: border-box;
      background: var(--dsw-specific-input-major, var(--ait-card-bg));
      color: var(--dsw-alias-label-primary);
      border: .5px solid var(--dsw-alias-border-l3, var(--ait-card-border));
      border-radius: 10px;
      padding: 9px 11px;
      font: inherit;
      font-size: 13px;
      line-height: 20px;
      resize: vertical;
      transition: border-color .15s ease, box-shadow .15s ease;
    }
    .ait-text:hover { border-color: var(--ait-card-border-hover); }
    .ait-text:focus {
      outline: none;
      border-color: var(--ait-accent);
      box-shadow: 0 0 0 3px var(--ait-accent-soft);
    }
    .ait-text::placeholder { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary)); }
    .ait-dock-controls .ait-text { min-height: 76px; }
    .ait-text:focus-visible, .ait-port:focus-visible { outline: 2px solid var(--ait-accent); outline-offset: 1px; }
    .ait-choice { width: 100%; justify-content: space-between; gap: 8px; }
    .ait-choice-value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
    .ait-choice-chevron {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      color: var(--dsw-alias-label-tertiary);
      transition: transform .16s cubic-bezier(.16, 1, .3, 1);
    }
    .ait-choice-chevron[data-open="1"] { transform: rotate(180deg); }
    .ait-details { display: flex; flex-direction: column; gap: 8px; }
    .ait-details summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12.5px; font-weight: 500; line-height: 20px; }
    .ait-context-editor { min-width: 0; width: 100%; }
    .ait-context-editor[open] { display: flex; flex-direction: column; gap: 10px; }
    .ait-context-sources {
      min-width: 0;
      margin: 0;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 160px;
      overflow: auto;
      border: .5px solid var(--ait-card-border);
      border-radius: 10px;
      background: var(--ait-surface-subtle);
    }
    .ait-context-sources legend { padding: 0 4px; font-size: 11.5px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
    .ait-context-sources .ait-check { height: auto; white-space: normal; overflow-wrap: anywhere; }
    .ait-context-packet { max-height: 360px; overflow-wrap: anywhere; font-size: 12px; }
    .ait-check { display: flex; gap: 8px; align-items: center; color: var(--dsw-alias-label-primary); font-size: 12.5px; }
    .ait-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .ait-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
    .ait-warn { margin: 0; color: var(--dsw-alias-state-warn-primary); font-size: 12px; line-height: 18px; }
    .ait-error { margin: 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
    .ait-danger { color: var(--dsw-alias-state-error-primary); }
    .ait-help { position: absolute; left: 12px; bottom: 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; pointer-events: none; opacity: .8; }
    .ait-center { margin: auto; color: var(--dsw-alias-label-secondary); }


    .ait-popover {
      position: fixed;
      z-index: 60;
      width: 316px;
      max-height: min(460px, calc(100vh - 24px));
      display: flex;
      flex-direction: column;
      border-radius: 16px;
      background: var(--ait-glass-bg);
      backdrop-filter: blur(26px) saturate(175%);
      border: .5px solid var(--ait-glass-border);
      box-shadow: 0 18px 48px -12px rgba(15, 17, 21, 0.24), 0 4px 12px rgba(15, 17, 21, 0.08);
      color: var(--dsw-alias-label-primary);
      font: 13px/20px var(--dsw-font-family, inherit);
      overflow: hidden;
      animation: ait-pop-in .15s cubic-bezier(.16, 1, .3, 1);
    }
    .ait-popover.is-project { width: 276px; }
    body[data-ds-dark-theme] .ait-popover {
      background: rgba(26, 27, 32, 0.92);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 22px 54px -10px rgba(0, 0, 0, 0.72);
    }
    @keyframes ait-pop-in {
      from { opacity: 0; transform: translateY(-4px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .ait-pop-banner {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 7px 12px;
      background: var(--ait-accent-soft);
      border-bottom: .5px solid color-mix(in srgb, var(--ait-accent) 22%, transparent);
      color: var(--ait-accent);
      font-size: 11.5px;
      font-weight: 600;
    }
    .ait-pop-search {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 12px;
      border-bottom: .5px solid var(--ait-card-border);
      color: var(--dsw-alias-label-tertiary);
    }
    .ait-pop-search input {
      flex: 1;
      min-width: 0;
      border: 0;
      background: transparent;
      color: var(--dsw-alias-label-primary);
      font: inherit;
      font-size: 13px;
      line-height: 20px;
      outline: none;
    }
    .ait-pop-search input::placeholder { color: var(--dsw-alias-label-tertiary); }
    .ait-pop-body {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      overscroll-behavior: contain;
    }
    .ait-pop-group { display: flex; flex-direction: column; gap: 2px; }
    .ait-pop-group-label {
      padding: 4px 8px 2px;
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--dsw-alias-label-tertiary);
    }
    .ait-pop-item {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 7px 8px;
      border: 0;
      border-radius: 10px;
      background: transparent;
      color: var(--dsw-alias-label-primary);
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition: background .12s ease, transform .1s ease;
    }
    .ait-pop-item:hover,
    .ait-pop-item.is-active {
      background: var(--ait-surface-hover);
    }
    .ait-pop-item.is-current {
      background: var(--ait-accent-soft);
    }
    .ait-pop-icon {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      flex: none;
      display: grid;
      place-items: center;
      background: var(--ait-cat-text-bg);
      color: var(--ait-cat-text);
    }
    .ait-pop-icon[data-cat="agent"] { background: var(--ait-cat-agent-bg); color: var(--ait-cat-agent); }
    .ait-pop-icon[data-cat="media"] { background: var(--ait-cat-media-bg); color: var(--ait-cat-media); }
    .ait-pop-icon[data-cat="skill"] { background: var(--ait-cat-skill-bg); color: var(--ait-cat-skill); }
    .ait-pop-icon[data-cat="team"] { background: var(--ait-cat-team-bg); color: var(--ait-cat-team); }
    .ait-pop-icon[data-cat="config"] { background: var(--ait-cat-config-bg); color: var(--ait-cat-config); }
    .ait-pop-icon[data-cat="lead"] { background: var(--ait-cat-lead-bg); color: var(--ait-cat-lead); }
    .ait-pop-meta {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .ait-pop-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .ait-pop-title {
      font-size: 13px;
      font-weight: 600;
      line-height: 18px;
      color: var(--dsw-alias-label-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-pop-mark {
      flex: none;
      padding: 0 6px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      color: var(--dsw-alias-label-tertiary);
      font-size: 10px;
      font-weight: 600;
      line-height: 16px;
    }
    .ait-pop-desc {
      font-size: 11px;
      line-height: 15px;
      color: var(--dsw-alias-label-tertiary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ait-pop-check {
      flex: none;
      color: var(--ait-accent);
      display: inline-flex;
      align-items: center;
    }
    .ait-pop-foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 8px;
      border-top: .5px solid var(--ait-card-border);
      background: var(--ait-card-head-bg);
    }
    .ait-pop-foot > button { flex: 1 1 44%; justify-content: center; }
    .ait-start-btn {
      color: var(--ait-accent) !important;
      background: var(--ait-accent-soft) !important;
      font-weight: 600;
    }
    .ait-empty-building-dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 999px;
      margin-right: 6px;
      background: var(--ait-accent);
      animation: ait-caret 1.2s ease-in-out infinite;
    }


    .ait-native-input, .ait-native-title { width: 100%; box-sizing: border-box; min-width: 0; }
    .ait-native-title { flex: 1; }
    .ait-native-modal { width: min(560px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); }
    .ait-native-modal-content { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
    .ait-preview-modal { width: min(860px, calc(100vw - 32px)); }
    .ait-run-modal { width: min(960px, calc(100vw - 32px)); }
    .ait-form { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    .ait-preview-stage { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 14px; }
    .ait-preview-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 8px 12px;
      border-radius: 12px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-preview-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ait-preview-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 8px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-card-border);
      font-size: 11.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-preview-gallery {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px;
      border-radius: 14px;
      background: #0d0f14;
      border: .5px solid var(--ait-card-border);
    }
    .ait-preview-media-wrap {
      border-radius: 10px;
      overflow: hidden;
      background: #090a0e;
      display: grid;
      place-items: center;
    }
    .ait-preview-media {
      width: 100%;
      max-height: min(56vh, 520px);
      object-fit: contain;
      display: block;
    }
    .ait-preview-thumbs {
      display: flex;
      align-items: center;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 2px;
    }
    .ait-preview-thumb {
      width: 68px;
      height: 44px;
      padding: 0;
      border-radius: 7px;
      overflow: hidden;
      border: 1.5px solid transparent;
      background: #171a22;
      cursor: pointer;
      opacity: 0.65;
      flex: none;
      transition: opacity .15s ease, border-color .15s ease;
    }
    .ait-preview-thumb:hover { opacity: 0.9; }
    .ait-preview-thumb.is-active { opacity: 1; border-color: var(--ait-accent); }
    .ait-preview-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ait-preview-doc {
      padding: 18px 20px;
      border-radius: 14px;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-card-border);
      box-shadow: 0 1px 2px rgba(15, 17, 21, 0.03);
    }
    .ait-details {
      border-radius: 12px;
      border: .5px solid var(--ait-card-border);
      background: var(--ait-surface-subtle);
      overflow: hidden;
    }
    .ait-details > summary {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      cursor: pointer;
      list-style: none;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--dsw-alias-label-primary);
      user-select: none;
      transition: background .14s ease;
    }
    .ait-details > summary::-webkit-details-marker { display: none; }
    .ait-details > summary:hover { background: var(--ait-surface-hover); }
    .ait-details > summary::before {
      content: '▸';
      font-size: 11px;
      color: var(--dsw-alias-label-tertiary);
      transition: transform .15s ease;
    }
    .ait-details[open] > summary::before { transform: rotate(90deg); }
    .ait-details[open] > summary { border-bottom: .5px solid var(--ait-card-border); }
    .ait-details > .ait-pre {
      border: 0;
      border-radius: 0;
      background: transparent;
      padding: 12px 14px;
      max-height: 280px;
    }
    .ait-pre {
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      border-radius: 10px;
      padding: 10px 12px;
      max-height: 240px;
      overflow: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 18px;
      margin: 0;
    }
    .ait-md { overflow: auto; max-height: min(60vh, 620px); color: var(--dsw-alias-label-primary); font: 13.5px/23px inherit; }
    .ait-md h1, .ait-md h2, .ait-md h3, .ait-md h4 { margin: 16px 0 8px; font-weight: 650; line-height: 1.35; letter-spacing: -0.015em; }
    .ait-md h1:first-child, .ait-md h2:first-child, .ait-md h3:first-child { margin-top: 0; }
    .ait-md h1 { font-size: 19px; padding-bottom: 6px; border-bottom: .5px solid var(--ait-card-border); }
    .ait-md h2 { font-size: 16px; }
    .ait-md h3, .ait-md h4 { font-size: 14.5px; }
    .ait-md p, .ait-md ul, .ait-md ol, .ait-md blockquote, .ait-md table, .ait-md pre { margin: 0 0 11px; }
    .ait-md > :last-child { margin-bottom: 0; }
    .ait-md ul, .ait-md ol { padding-left: 1.4em; }
    .ait-md li { margin-bottom: 4px; }
    .ait-md code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      border-radius: 5px;
      padding: 1px 5px;
    }
    .ait-md pre {
      padding: 12px 14px;
      overflow: auto;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-md pre code { background: none; border: 0; padding: 0; }
    .ait-md blockquote {
      padding: 8px 14px;
      border-left: 3px solid var(--ait-accent);
      border-radius: 0 8px 8px 0;
      background: var(--ait-surface-subtle);
      color: var(--dsw-alias-label-secondary);
    }
    .ait-md table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 12.5px; border: .5px solid var(--ait-card-border); border-radius: 10px; overflow: hidden; }
    .ait-md th, .ait-md td { border-bottom: .5px solid var(--ait-card-border); border-right: .5px solid var(--ait-card-border); padding: 7px 10px; text-align: left; vertical-align: top; }
    .ait-md th:last-child, .ait-md td:last-child { border-right: 0; }
    .ait-md tr:last-child td { border-bottom: 0; }
    .ait-md th { background: var(--ait-surface-subtle); font-weight: 600; }
    .ait-md a { color: var(--ait-accent); text-decoration: none; }
    .ait-md a:hover { text-decoration: underline; }
    .ait-md hr { border: 0; border-top: .5px solid var(--ait-card-border); margin: 16px 0; }

    .ait-project-list { display: flex; flex-direction: column; gap: 6px; max-height: 360px; overflow: auto; margin: 0; padding: 0; list-style: none; }
    .ait-project-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px;
      border-radius: 10px;
      border: .5px solid var(--ait-card-border);
      background: var(--ait-surface-subtle);
      transition: border-color .14s ease, background .14s ease;
    }
    .ait-project-row.is-active {
      border-color: color-mix(in srgb, var(--ait-accent) 42%, transparent);
      background: var(--ait-accent-soft);
    }
    .ait-project-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 7px;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-accent-soft);
      color: var(--ait-accent);
      font-size: 11px;
      font-weight: 600;
      flex: none;
    }

    .ait-workers {
      display: grid;
      grid-template-columns: 220px minmax(0, 1fr);
      min-height: 0;
      flex: 1;
      overflow: hidden;
      border: .5px solid var(--ait-card-border);
      border-radius: 12px;
    }
    .ait-preview-workers {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px 14px;
      border-radius: 14px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-worker-list { overflow: auto; display: flex; flex-direction: column; gap: 6px; }
    .ait-worker-icon {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      flex: none;
      display: grid;
      place-items: center;
      background: var(--ait-cat-agent-bg);
      color: var(--ait-cat-agent);
    }
    .ait-worker-tab {
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 10px;
      width: 100%;
      height: auto !important;
      padding: 9px 12px !important;
      border-radius: 10px !important;
      background: var(--ait-card-bg) !important;
      border: .5px solid var(--ait-card-border) !important;
      text-align: left;
      transition: border-color .14s ease, background .14s ease;
    }
    .ait-worker-tab:hover:not(:disabled) {
      border-color: color-mix(in srgb, var(--ait-accent) 45%, var(--ait-card-border)) !important;
      background: var(--ait-accent-soft) !important;
    }
    .ait-worker-info { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; flex: 1; }
    .ait-worker-arrow { display: inline-flex; color: var(--dsw-alias-label-tertiary); flex: none; }
    .ait-worker-tab.active { background: var(--ait-card-bg); }
    .ait-worker-name { font-weight: 600; color: var(--dsw-alias-label-primary); }
    .ait-worker-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .ait-worker-column { min-height: 0; display: flex; flex-direction: column; }
    .ait-thread { overflow: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
    .ait-worker-compose { display: flex; gap: 8px; align-items: flex-end; padding: 8px 12px 12px; border-top: .5px solid var(--ait-card-border); }
    .ait-worker-compose .ait-text { min-height: 64px; flex: 1; }
    .ait-msg { max-width: 88%; padding: 8px 10px; border-radius: 10px; }
    .ait-msg.user { align-self: flex-end; background: var(--ait-accent-soft); }
    .ait-msg.assistant { align-self: flex-start; background: var(--ait-surface-subtle); }
    .ait-msg-role { display: block; margin-bottom: 4px; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }

    .ait-skill-groups { display: flex; flex-direction: column; gap: 8px; max-height: 280px; overflow: auto; }
    .ait-skill-group { margin: 0; border: .5px solid var(--ait-card-border); border-radius: 12px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
    .ait-skill-group legend { padding: 0 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; }


    .ait-run { margin: 0; padding-left: 18px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 20px; display: flex; flex-direction: column; gap: 4px; }
    .ait-run-banner {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 14px 16px;
      border-radius: 14px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-run-banner-row,
    .ait-run-banner-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .ait-run-round-wrap {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
    }
    .ait-run-status-badge {
      display: inline-flex;
      align-items: center;
      align-self: flex-start;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      corner-shape: round;
      font-size: 12px;
      font-weight: 600;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-card-border);
      color: var(--dsw-alias-label-primary);
    }
    .ait-run-status-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      corner-shape: round;
      background: currentColor;
      flex: none;
    }
    .ait-run-status-badge[data-status="running"] .ait-run-status-dot,
    .ait-run-status-badge[data-status="revising"] .ait-run-status-dot {
      animation: ait-pulse 1.6s ease-in-out infinite;
    }
    .ait-run-status-badge[data-status="running"],
    .ait-run-status-badge[data-status="revising"] {
      background: var(--ait-accent-soft);
      border-color: color-mix(in srgb, var(--ait-accent) 30%, transparent);
      color: var(--ait-accent);
    }
    .ait-run-status-badge[data-status="paused"],
    .ait-run-status-badge[data-status="awaiting-promotion"],
    .ait-run-status-badge[data-status="awaiting-acceptance"] {
      background: var(--ait-warn-bg);
      border-color: var(--ait-warn-border);
      color: var(--dsw-alias-state-warn-primary, #d97706);
    }
    .ait-run-status-badge[data-status="blocked"],
    .ait-run-status-badge[data-status="exhausted"] {
      background: var(--ait-error-bg);
      border-color: var(--ait-error-border);
      color: var(--dsw-alias-state-error-primary);
    }
    .ait-run-status-badge[data-status="complete"] {
      background: var(--ait-success-bg);
      border-color: var(--ait-success-border);
      color: var(--dsw-alias-state-success-primary);
    }
    .ait-run-round {
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-run-progress-track {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      corner-shape: round;
      background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 18%, transparent);
      overflow: hidden;
    }
    .ait-run-progress-fill {
      display: block;
      height: 100%;
      border-radius: 999px;
      corner-shape: round;
      background: var(--ait-accent);
      transition: width .4s cubic-bezier(.16, 1, .3, 1);
    }
    .ait-run-reason {
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border-left: 2.5px solid var(--ait-accent);
      font-size: 13px;
      line-height: 20px;
      color: var(--dsw-alias-label-primary);
    }
    .ait-run-metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 10px;
      margin: 0;
    }
    .ait-run-metric-card,
    .ait-run-metrics > div {
      padding: 12px 14px;
      border-radius: 12px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .ait-run-metrics dt { font-size: 11.5px; font-weight: 500; color: var(--dsw-alias-label-secondary); margin: 0; }
    .ait-run-metrics dd {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      line-height: 26px;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-primary);
    }
    .ait-run-confirmation {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 14px 16px;
      border: 1px solid var(--ait-warn-border);
      border-radius: 14px;
      background: var(--ait-warn-bg);
    }
    .ait-run-confirmation h3,
    .ait-run-confirm-msg { font-size: 13px; font-weight: 500; margin: 0; line-height: 20px; color: var(--dsw-alias-label-primary); }
    .ait-run-confirmation p { margin: 0; font-size: 12.5px; line-height: 19px; }
    .ait-run-scope-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .ait-run-scope-chip {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--ait-card-bg);
      border: .5px solid var(--ait-card-border);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      color: var(--dsw-alias-label-primary);
    }
    .ait-run-limits {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 18px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-run-limit-row { display: inline-flex; align-items: center; gap: 6px; }
    .ait-run-limit-value { font-weight: 600; color: var(--dsw-alias-label-primary); }
    .ait-preserve-text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
    .ait-case-evidence {
      border: .5px solid var(--ait-card-border);
      border-radius: 12px;
      padding: 12px 14px;
      background: var(--ait-card-bg);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .ait-case-evidence > summary,
    .ait-case-summary {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      cursor: pointer;
      font-weight: 600;
      font-size: 13px;
      color: var(--dsw-alias-label-primary);
      list-style: none;
    }
    .ait-case-evidence > summary::-webkit-details-marker { display: none; }
    .ait-case-title { display: inline-flex; align-items: center; gap: 6px; }
    .ait-case-title::before {
      content: '▸';
      display: inline-block;
      font-size: 11px;
      color: var(--dsw-alias-label-tertiary);
      transition: transform .15s ease;
    }
    .ait-case-evidence[open] .ait-case-title::before { transform: rotate(90deg); }
    .ait-case-meta { font-weight: 400; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
    .ait-case-body { display: flex; flex-direction: column; gap: 10px; padding-top: 10px; border-top: .5px solid var(--ait-card-border); }
    .ait-evidence-columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; min-width: 0; }
    .ait-evidence-column {
      min-width: 0;
      overflow-wrap: anywhere;
      padding: 12px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ait-evidence-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
      padding-bottom: 6px;
      border-bottom: .5px solid var(--ait-card-border);
    }
    .ait-evidence-meta { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ait-evidence-column h4 { font-size: 12.5px; font-weight: 600; margin: 0; color: var(--dsw-alias-label-primary); }
    .ait-evidence-column p { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
    .ait-evidence-score-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .ait-evidence-score { font-size: 13px; font-weight: 600; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary); }
    .ait-evidence-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      corner-shape: round;
      font-size: 11px;
      font-weight: 600;
    }
    .ait-evidence-badge.passed,
    .ait-evidence-badge.is-pass { background: var(--ait-success-bg); color: var(--dsw-alias-state-success-primary); }
    .ait-evidence-badge.failed,
    .ait-evidence-badge.is-fail { background: var(--ait-error-bg); color: var(--dsw-alias-state-error-primary); }
    .ait-evidence-issues { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 5px; font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
    .ait-evidence-issue-meta { font-weight: 600; color: var(--dsw-alias-label-primary); margin-right: 4px; font-variant-numeric: tabular-nums; }
    .ait-evidence-frames { display: flex; flex-direction: column; gap: 8px; }
    .ait-evidence-frames figure { margin: 0; display: flex; flex-direction: column; gap: 4px; }
    .ait-evidence-frames img {
      display: block;
      width: 100%;
      max-height: 200px;
      object-fit: cover;
      border-radius: 8px;
      background: #0d0e12;
      border: .5px solid var(--ait-card-border);
    }
    .ait-evidence-frames figcaption { color: var(--dsw-alias-label-tertiary); font-size: 11px; font-variant-numeric: tabular-nums; }
    .ait-run-section-title { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
    .ait-run-review-list { display: flex; flex-direction: column; gap: 8px; }
    .ait-run-review-card { padding: 10px 12px; border-radius: 10px; background: var(--ait-surface-subtle); border: .5px solid var(--ait-card-border); display: flex; flex-direction: column; gap: 6px; }
    .ait-run-review-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }


    .ait-settings-page {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 8px 0 32px;
      max-width: 760px;
      color: var(--dsw-alias-label-primary);
      font: 13px/20px var(--dsw-font-family, inherit);
    }
    .ait-settings-head,
    .ait-settings-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding-bottom: 2px;
    }
    .ait-settings-title {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      line-height: 26px;
      letter-spacing: -0.015em;
      color: var(--dsw-alias-label-primary);
    }
    .ait-settings-card {
      border-radius: 16px;
      background: var(--dsw-alias-settings-card-fill, var(--ait-card-bg));
      border: .5px solid var(--dsw-alias-settings-card-stroke, var(--ait-card-border));
      box-shadow: 0 1px 2px rgba(15, 17, 21, 0.03);
      overflow: hidden;
    }
    .ait-settings-state { padding: 20px; display: flex; flex-direction: column; gap: 12px; }
    .ait-settings-card-head {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      padding: 14px 18px 12px;
      border-bottom: .5px solid var(--ait-card-border);
      background: var(--ait-card-head-bg);
    }
    .ait-settings-card-title { margin: 0; font-size: 14px; font-weight: 600; line-height: 20px; color: var(--dsw-alias-label-primary); }
    .ait-settings-card-desc { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
    .ait-settings-card-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; }
    .ait-settings-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }
    .ait-settings-label {
      font-size: 12.5px;
      font-weight: 500;
      line-height: 18px;
      color: var(--dsw-alias-label-primary);
    }
    .ait-settings-hint {
      margin: 0;
      font-size: 12px;
      line-height: 18px;
      color: var(--dsw-alias-label-secondary);
    }
    .ait-settings-switch-wrap {
      display: flex;
      align-items: center;
      min-height: 32px;
      padding: 0 10px;
      border-radius: 8px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
    }
    .ait-settings-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
    .ait-settings-preset-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .ait-settings-preset-card {
      margin: 0;
      padding: 12px 14px;
      border-radius: 12px;
      border: .5px solid var(--ait-card-border);
      background: var(--ait-card-bg);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ait-settings-preset-legend,
    .ait-settings-preset-card legend { padding: 0 4px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
    .ait-settings-skill-catalog,
    .ait-settings-skill-list { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .ait-settings-skill-item {
      display: flex;
      align-items: baseline;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 10px;
      background: var(--ait-surface-subtle);
      border: .5px solid var(--ait-card-border);
      font-size: 12px;
      line-height: 18px;
    }
    .ait-settings-skill-name { font-weight: 600; color: var(--dsw-alias-label-primary); flex: none; }
    .ait-settings-skill-desc { color: var(--dsw-alias-label-secondary); }
    .ait-settings-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: none;
      padding: 3px 10px;
      border-radius: 999px;
      corner-shape: round;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
    }
    .ait-settings-status-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      corner-shape: round;
      background: currentColor;
      flex: none;
    }
    .ait-settings-status-pill.is-ok { background: var(--ait-success-bg); color: var(--dsw-alias-state-success-primary); }
    .ait-settings-status-pill.is-warn { background: var(--ait-warn-bg); color: var(--dsw-alias-state-warn-primary); }
    .ait-settings-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding-top: 6px;
    }
    .ait-settings-footer-left,
    .ait-settings-footer-right,
    .ait-settings-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .ait-settings-feedback { margin: 0; font-size: 12.5px; font-weight: 500; }


    html.ait-theater-focus .ait-focus-frame { grid-template-columns: 0px minmax(0, 1fr) minmax(0px, var(--ait-rightbar-width, 0px)) !important; }
    html.ait-theater-focus .ait-focus-frame > .ait-focus-sidebar { visibility: hidden !important; overflow: hidden !important; pointer-events: none !important; }
    html.ait-theater-focus header[data-window-drag] { display: none !important; }
    [data-conversation-content].ait-theater-split { --ait-chat-width: min(420px, 36vw, 100%); position: relative; }
    [data-conversation-content].ait-theater-split > [data-conversation-scroll] {
      --dsh-chat-content-width: 100%;
      --dsh-chat-user-width: 100%;
      --dsh-composer-card-max-width: 100%;
      box-sizing: border-box;
      width: var(--ait-chat-width);
      max-width: 100%;
      margin-left: auto;
      border-left: .5px solid var(--dsw-alias-border-l1);
      background: var(--dsw-alias-bg-base);
      position: relative;
      z-index: 5;
    }
    [data-conversation-content].ait-theater-split > [data-width-handle] { display: none; }
    [data-conversation-content].ait-theater-split > .ait-canvas-host {
      position: absolute;
      z-index: 4;
      top: 0;
      bottom: 0;
      left: 0;
      right: var(--ait-chat-width);
      display: flex;
      min-width: 0;
      background: var(--dsw-alias-bg-base);
    }
    [data-conversation-content].ait-theater-split > .ait-canvas-host > .ait-root { flex: 1; min-width: 0; min-height: 0; }
    .ait-dock-chat { height: 100%; min-height: 0; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); }
    .ait-dock-chat [data-conversation-content] { flex: 1; min-height: 0; height: 100%; }
    .ait-dock-chat [data-conversation-scroll] { overflow: auto; }
    .ait-alert-modal { max-width: 540px; }
    .ait-alert-stage { display: flex; flex-direction: column; gap: 14px; }
    .ait-alert-hero {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid color-mix(in srgb, var(--dsw-alias-feedback-error, #ef4444) 36%, transparent);
      background: color-mix(in srgb, var(--dsw-alias-feedback-error, #ef4444) 10%, transparent);
    }
    .ait-alert-hero.is-blocked {
      border-color: color-mix(in srgb, var(--dsw-alias-feedback-warning, #f59e0b) 40%, transparent);
      background: color-mix(in srgb, var(--dsw-alias-feedback-warning, #f59e0b) 10%, transparent);
    }
    .ait-alert-icon {
      flex: none;
      width: 32px;
      height: 32px;
      border-radius: 8px;
      display: grid;
      place-items: center;
      color: var(--dsw-alias-feedback-error, #ef4444);
      background: color-mix(in srgb, var(--dsw-alias-feedback-error, #ef4444) 16%, transparent);
    }
    .ait-alert-hero.is-blocked .ait-alert-icon {
      color: var(--dsw-alias-feedback-warning, #f59e0b);
      background: color-mix(in srgb, var(--dsw-alias-feedback-warning, #f59e0b) 16%, transparent);
    }
    .ait-alert-headline { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1; }
    .ait-alert-badge {
      align-self: flex-start;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      color: var(--dsw-alias-feedback-error, #ef4444);
      background: color-mix(in srgb, var(--dsw-alias-feedback-error, #ef4444) 14%, transparent);
    }
    .ait-alert-hero.is-blocked .ait-alert-badge {
      color: var(--dsw-alias-feedback-warning, #f59e0b);
      background: color-mix(in srgb, var(--dsw-alias-feedback-warning, #f59e0b) 14%, transparent);
    }
    .ait-alert-summary { margin: 0; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-text-primary); word-break: break-word; }
    .ait-alert-meta {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--dsw-alias-border-subtle);
      background: var(--dsw-alias-bg-surface);
    }
    .ait-alert-kv { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .ait-alert-k { font-size: 11px; color: var(--dsw-alias-text-secondary); }
    .ait-alert-v { font-size: 12px; font-weight: 600; color: var(--dsw-alias-text-primary); word-break: break-word; }
    .ait-alert-v code { font-family: var(--dsw-font-mono, monospace); font-size: 11.5px; }
    .ait-alert-detail {
      margin: 0;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--dsw-alias-border-subtle);
      background: var(--dsw-alias-bg-base);
      font-family: var(--dsw-font-mono, monospace);
      font-size: 12px;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 160px;
      overflow: auto;
    }
    .ait-alert-hint { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--dsw-alias-text-secondary); }
    .ait-alert-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
    .ait-alert-pill {
      color: var(--dsw-alias-feedback-error, #ef4444) !important;
      border-color: color-mix(in srgb, var(--dsw-alias-feedback-error, #ef4444) 42%, transparent) !important;
      background: color-mix(in srgb, var(--dsw-alias-feedback-error, #ef4444) 12%, transparent) !important;
    }
    .ait-alert-pill[data-alert-severity="blocked"] {
      color: var(--dsw-alias-feedback-warning, #f59e0b) !important;
      border-color: color-mix(in srgb, var(--dsw-alias-feedback-warning, #f59e0b) 42%, transparent) !important;
      background: color-mix(in srgb, var(--dsw-alias-feedback-warning, #f59e0b) 12%, transparent) !important;
    }
    .ait-settings-modal { max-width: 760px; }
    .ait-card-progress { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .ait-card-progress-track { flex: 1; height: 6px; border-radius: 999px; background: var(--dsw-alias-border-subtle); overflow: hidden; }
    .ait-card-progress-fill { height: 100%; border-radius: 999px; background: var(--ait-accent, var(--dsw-alias-brand-primary, #3b82f6)); }
    .ait-card-progress-val { font-size: 11px; font-weight: 600; color: var(--dsw-alias-text-primary); font-variant-numeric: tabular-nums; }
    .ait-card-table-wrap { max-height: 104px; overflow: hidden; display: flex; flex-direction: column; gap: 3px; }
    .ait-card-table { width: 100%; border-collapse: collapse; font-size: 11px; line-height: 1.35; }
    .ait-card-table th, .ait-card-table td { text-align: left; padding: 2px 5px; border-bottom: 1px solid var(--dsw-alias-border-subtle); word-break: break-word; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ait-card-table th { font-weight: 600; color: var(--dsw-alias-text-secondary); }
    .ait-card-kv { display: flex; flex-wrap: wrap; gap: 5px; max-height: 84px; overflow: hidden; }
    .ait-card-kv-item { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-subtle); background: var(--dsw-alias-bg-surface); font-size: 11px; max-width: 100%; }
    .ait-card-kv-k { color: var(--dsw-alias-text-secondary); flex: none; }
    .ait-card-kv-v { font-weight: 600; color: var(--dsw-alias-text-primary); max-width: 112px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ait-card-md { font-size: 11.5px; line-height: 1.45; max-height: 104px; overflow: hidden; }
    .ait-lead-skills { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
    .ait-lead-skill-chip { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; background: var(--ait-cat-skill-bg, var(--ait-surface-subtle)); color: var(--ait-cat-skill, var(--dsw-alias-label-secondary)); border: .5px solid color-mix(in srgb, var(--ait-cat-skill, #b87014) 30%, transparent); font-size: 11px; font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ait-lead-skills-empty { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
    .ait-folder-arrange { gap: 4px; }


    @media (max-width: 720px) {
      .ait-dock {
        top: auto;
        left: 8px;
        right: 8px;
        bottom: 8px;
        width: auto;
        max-height: 62%;
        animation: none;
      }
      .ait-fullscreen.with-inspector { right: 16px; }
      .ait-evidence-columns { grid-template-columns: minmax(0, 1fr); }
      .ait-dock-actions { flex-wrap: wrap; }
    }
    @media (max-width: 600px) {
      .ait-settings-grid-2,
      .ait-settings-preset-grid { grid-template-columns: minmax(0, 1fr); }
    }


    @media (prefers-reduced-motion: reduce) {
      .ait-root *, .ait-settings-page *, .ait-native-modal * {
        animation: none !important;
        transition: none !important;
      }
    }
    @media (prefers-reduced-transparency: reduce) {
      .ait-dock,
      .ait-overview,
      .ait-map-tools,
      .ait-fullscreen,
      .ait-empty-card,
      .ait-toast,
      .ait-bar,
      .ait-popover,
      .ait-selection-pill,
      .ait-focus-pill {
        background: var(--ait-card-bg) !important;
        backdrop-filter: none !important;
      }
    }
    `;

    const TYPE_KEYS = {
      record: 'typeRecord',
      lead: 'typeLead',
      agent: 'typeAgent',
      team: 'typeTeam',
      skill: 'typeSkill',
      folder: 'typeFolder',
    };
    const ADD_TYPES = ['record', 'agent', 'folder', 'team', 'skill'];
    const NODE_WIDTH = 280;
    const NODE_HEIGHT = 160;
    const NODE_GAP = 32;
    const ERRORS = {
      'workflow-graph-locked': 'workflowGraphLocked',
      'workflow-capability-unavailable': 'workflowCapabilityMissing',
      materialUploadSize: 'materialUploadSize',
      materialUploadFailed: 'materialUploadFailed',
      'no-key': 'keyMissing',
      'need-prompt': 'needPrompt',
      'no-node': 'noNode',
      'no-agent': 'noAgent',
      'no-model': 'noModel',
      'no-llm': 'noLlm',
      'need-image': 'needImage',
      'need-video': 'needVideo',
      cycle: 'cycle',
      'lead-line': 'leadLine',
      'lead-skill': 'leadSkill',
      reserved: 'reserved',
      'bad-url': 'badUrl',
      'no-target': 'noTarget',
      'needs-review': 'needsReview',
      'empty-output': 'emptyOutput',
      gateway: 'gateway',
      'no-session': 'noSession',
      'session-workspace-unavailable': 'sessionWorkspaceUnavailable',
      'canvas-owned-by-another-session': 'canvasOwnedByAnotherSession',
      'review-evidence-required': 'reviewEvidenceRequired',
      'agent-role-unavailable': 'agentRoleUnavailable',
      'agent-runtime-required': 'agentRuntimeRequired',
      'checks-not-completed': 'checksNotCompleted',
      'no-workspace-changes': 'noWorkspaceChanges',
      'workspace-required': 'workspaceRequired',
      'unknown-node-type': 'unknownNodeType',
      'executor-required': 'executorRequired',
      'auth-error': 'authError',
      'bad-config': 'badConfig',
      loadFailed: 'loadFailed',
    };
    const NODE_MENUS = {
      record: { fields: ['body', 'frozen', 'folder'], actions: ['generate', 'preview', 'discuss', 'delete'] },
      agent: { fields: ['body', 'model', 'thinking', 'context', 'role', 'dispatch', 'checks', 'frozen', 'folder'], actions: ['preview', 'discuss', 'delete'] },
      skill: { fields: [], actions: ['preview', 'delete'] },
      lead: { fields: [], actions: [] },
      team: { fields: ['body', 'folder'], actions: ['delete'] },
      folder: { fields: [], actions: ['fold', 'delete'] },
    };
    return { ZH, EN, Icons, CSS, TYPE_KEYS, ADD_TYPES, NODE_WIDTH, NODE_HEIGHT, NODE_GAP, ERRORS, NODE_MENUS };
  },
});
