import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createExtensions } from './src/extensions.js'
import { theaterToolDenial, THEATER_TOOL_ALLOW } from './src/logic.js'
import { cwdFromAgent, syncLeadSkillsFromDisk } from './src/workspace.js'
import { createStore } from './src/store.js'
import { createTheater } from './src/service.js'
import { createUploadHandler } from './src/runtime/upload.js'
import { createLeadToolScope, leadToolDenial } from './src/runtime/lead-tools.js'
import { loadSchemastery } from './src/runtime/host-imports.js'

const Schema = loadSchemastery() || { object() { return {} } }

export const inject = ['webServer', 'tools', 'agents', 'skills', 'agentTeams']

export const Config = Schema.object({})

export function theaterAgentSkill() {
  const file = path.join(import.meta.dirname, 'agent', 'theater-canvas', 'SKILL.md')
  const text = readFileSync(file, 'utf8')
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  const description = match?.[1].match(/^description:\s*(.+)$/m)?.[1]?.trim() || ''
  return {
    name: 'theater-canvas',
    description,
    content: (match?.[2] || '').trim(),
    source: 'bundled',
    path: file,
    resourceBase: { kind: 'directory', path: path.dirname(file) },
  }
}

const PROMPT = '你是极简可扩展画布内核的主智能体。画布内核只内置 6 个领域无关的最小原语节点（record、agent、lead、team、skill、folder）和 4 个核心边角色（source、target、feedback、skill）；所有垂直领域能力（编程、测试、视频制作、生图、评测等）均通过技能包（Skill Pack，含 canvas.json、SKILL.md、scripts/ 与 templates/）或图内声明扩展。你只负责读取输入、规划、选择技能包与技能、建图和连线；连接的子智能体和技能脚本节点（executor: skill-script）负责生产、写回和讨论。不得调用原生写文件、编辑、shell、run_code 或另建智能体团队替代画布执行。用 capabilities 发现已安装的 skillPacks、可用技能、扩展以及 Graphdown/Python DSL 规范，get_skill 按需读取方法；新工作流先读取 workflow-builder，设计交付物、阶段价值、类型展示和上下文，再原子提交。默认首选 compile_graphdown（Graphdown 一等画布 DSL：YAML 头部支持 packs: [pack-id] 一键导入技能包节点/边/角色、可选 light_thinking/light_model + ## types 统一字段与视图含通用 media 展示和 skill-script 执行器 + ## edges + ## roles 含可选 mcp 透传 + ## graph 支持 Mermaid 箭头/@team/@folder/@for 及 when 条件零消耗跳过、until 有界循环退出、lane 泳道会话复用与 light 轻思考档 + ## @id Markdown 正文块），局部更新用 patch_nodes，导出用 export_graphdown；复杂程序化展开可用 compile_python / export_python（同样支持 canvas(..., packs=[...])）。建图粒度遵循三条平衡原则：（1）用户明确列出了具体节点或阶段清单时，忠实保留其列出的每个阶段、门禁与分工；（2）用户要求翻译或复刻一套含多份 playbook/模板/规则集的方法论时，提炼其“结构化执行引擎”（通常 6–16 个实质智能体、深度 ≤ 4）：将模式选择作为路由卡数据传给参数化阶段按需读取，严禁把几十份文档静态枚举展开成上百个互斥折叠夹；（3）用户只给简洁或开放目标而未规定画布结构时，默认搭建“宽而浅、实而少”的紧凑高效拓扑（通常 3–6 个活跃节点，优先产出可运行工件并用技能包脚本或 auto:* 检查做真实闭环验证）。每个工作流从主智能体后方的「任务输入节点」出发：若用户只要求搭建画布而未给出明确可执行任务，严禁自编假任务启动运行，应将任务输入节点正文留空并在头部设 auto_run: false 等待用户填写；仅当用户给出明确任务时写入并自动调度。list_templates/instantiate_template 自动汇聚工作区与全部已安装技能包中的可复用模板；workflow_status/workflow_control 提供通用状态和运行控制。表达需求、卡片说明和最终汇报时遵循 clear-expression 技能规范：用自然流畅、说人话的表达，先给一句明确结论，再分点写清交付物、实测结果与未验证项。不要读取画布存储文件，也不要用画布开发本仓库。'

const PLAN_INTERVIEW_ON = '构图前需求追问（已开启）：收到宽泛、存在多条设计路线或明显取舍的开放任务时，先快速查清工作区事实，再用 ask_user_question 进行 1–2 轮简短的多选追问（每题提供 2–4 个具体选项，把推荐项放首位并标 "(Recommended)" 且附一句取舍说明，保留自由输入），对齐目标、交付边界与关键风格/结构取舍后再原子建图；完整追问方法可用 get_skill 读取 plan-interview。若用户已给出具体节点清单、明确说“直接做/无需追问”、或任务单一无需取舍，则跳过追问直接建图。'
const PLAN_INTERVIEW_OFF = '构图前需求追问（已关闭）：不要在建图前额外追问，直接基于现有信息合理决策并原子建图（仅在真实授权边界、高风险覆盖或阻塞时请求确认）。'

export function apply(ctx, config) {
  const store = createStore(config || {})
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  ctx.effect(() => {
    const offs = []
    offs.push(ctx.webServer.register({
      kind: 'exact',
      path: '/ai-theater/rpc',
      handler: (req, res) => handleRpc(req, res, theater),
    }))
    offs.push(ctx.webServer.register({
      kind: 'prefix',
      path: '/ai-theater/media',
      handler: (req, res) => handleMedia(req, res, store),
    }))
    offs.push(ctx.webServer.register({ kind: 'exact', path: '/ai-theater/upload', handler: createUploadHandler(theater) }))
    offs.push(ctx.tools.register(toolDefinition(theater)))
    const denyTool = (exec) => {
      if (!exec?.agent) return undefined
      const child = isChildSession(exec?.agent)
      if (exec?.name === 'theater_canvas' && child) return '画布子智能体只执行分配的任务，不能调用 theater_canvas 编排工作流。'
      const preset = presetOf(ctx, exec?.agent)
      return leadToolDenial(preset, exec?.name, child)
        ?? theaterToolDenial(preset, exec?.name, exec?.arguments, workspaceOf(exec?.agent), !child)
    }
    const globalGuard = typeof ctx.tools.guard === 'function'
    if (globalGuard) offs.push(ctx.tools.guard(denyTool))
    const initialSnapshot = store.snapshot().catch(() => {})
    const attached = new Map()
    const pending = new Map()
    const attachmentWarnings = new WeakSet()
    let disposed = false
    const warnAttachment = (agent, error) => {
      if (!agent || attachmentWarnings.has(agent)) return
      attachmentWarnings.add(agent)
      const message = `[dsh-workflow-canvas] 无法挂载会话 ${ownSessionId(agent) || 'unknown'} 的画布提示词或工具权限：${String(error?.message || error).slice(0, 800)}。旧版会话遗留的提示词和工具限制不能通过宿主公开 API 移除；请新建剧场会话或重新创建该会话的运行时，热重载不代表迁移成功。`
      if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(message)
      else console.warn(message)
    }
    const detachTheater = (agent) => {
      pending.get(agent)?.()
      const attachment = attached.get(agent)
      attached.delete(agent)
      if (!attachment) return
      return Promise.allSettled([attachment.prompt, attachment.childRestriction, () => attachment.lead?.dispose()].map((off) => {
        try { return off?.() } catch (error) { warnAttachment(agent, error) }
      }))
    }
    const attachTheater = (agent) => {
      if (disposed || !agent || typeof agent !== 'object') return false
      try {
        const preset = presetOf(ctx, agent)
        if (preset !== 'theater') {
          if (preset || attached.has(agent)) void detachTheater(agent)
          return Boolean(preset)
        }
        const child = isChildSession(agent)
        if (attached.has(agent) && attached.get(agent).child !== child) void detachTheater(agent)
        if (!attached.has(agent)) attached.set(agent, { child })
        const attachment = attached.get(agent)
        if (child) {
          if (!attachment.ready) attachment.childRestriction = restrictTheaterTools(agent)
          attachment.ready = true
          return true
        }
        attachment.lead ||= createLeadToolScope(agent, globalGuard ? null : denyTool, (error) => warnAttachment(agent, error))
        attachment.lead.refresh()
        if (attachment.ready) return true
        theater.rememberLead(agent)
        const prompts = agent.ctx.systemPrompt
        if (!prompts || typeof prompts.section !== 'function') return false

        attachment.prompt = prompts.section({
          name: 'dsh-workflow-canvas',
          order: 30,
          interpolate: false,
          text: () => {
            const cwd = cwdFromAgent(agent, ctx.get?.('workingDirectory'))
            if (cwd) void syncLeadSkillsFromDisk(cwd)
            const interviewPolicy = theater.planInterviewEnabled(cwd) ? PLAN_INTERVIEW_ON : PLAN_INTERVIEW_OFF
            const base = `${PROMPT}\n${interviewPolicy}`
            return cwd ? `${base}\n技能目录：${path.join(cwd, '.agents', 'skills')}` : base
          },
        })
        attachment.ready = true
        return true
      } catch (error) {
        warnAttachment(agent, error)
        return false
      }
    }
    offs.push(ctx.on('agent/created', ({ agent }) => {
      pending.get(agent)?.()
      if (attachTheater(agent)) return
      const timer = setInterval(() => {
        if (attachTheater(agent)) pending.get(agent)?.()
      }, 50)
      const stop = setTimeout(() => pending.get(agent)?.(), 3000)
      pending.set(agent, () => { clearInterval(timer); clearTimeout(stop); pending.delete(agent) })
    }))
    offs.push(ctx.on('agent-preset/selected', (sessionId) => {
      const agent = ctx.get('agents')?.get?.(sessionId)
      if (agent) attachTheater(agent)
    }))
    offs.push(ctx.on('agent/disposed', ({ agent }) => detachTheater(agent)))
    offs.push(ctx.on('tools/change', () => {
      for (const attachment of attached.values()) attachment.lead?.refresh()
    }))
    try {
      const registry = ctx.agents?.get ? ctx.agents : ctx.get?.('agents')
      const current = typeof registry?.list === 'function'
        ? registry.list()
        : typeof registry?.values === 'function'
          ? [...registry.values()]
          : []
      for (const agent of current) attachTheater(agent)
    } catch {}
    if (typeof ctx.provide === 'function') {
      const dispose = ctx.provide('aiTheater', extensions)
      if (typeof dispose === 'function') offs.push(dispose)
    }
    return async () => {
      disposed = true
      for (const cancel of pending.values()) cancel()
      const closing = theater.dispose()
      await Promise.allSettled([...attached.keys()].map(detachTheater))
      for (const off of offs) {
        try { await off?.() } catch {}
      }
      await closing
      await initialSnapshot
    }
  })
}

export function toolDefinition(theater) {
  return {
    name: 'theater_canvas',
    description: '主智能体用此工具读取输入、规划建图、连接依赖、分配技能和查看运行状态；连接的子智能体负责生产、写回和讨论。有效模板实例化、编排导入和 workflow_control(start/resume) 会异步调度执行，启动后应立即结束当前回合等待画布自动唤醒，不要循环轮询 workflow_status/get_project 或通过 message 代写子节点字段。团队节点是持久通信频道，消息只能在 source 依赖满足时调度可运行的成员，不另建镜像团队。根会话不能 generate/poll_video。',
    timeoutMs: 180000,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['list_projects', 'get_project', 'get_skill', 'preview', 'capabilities', 'create_project', 'upsert_node', 'upsert_nodes', 'patch_nodes', 'delete_node', 'assign_skills', 'connect', 'disconnect', 'generate', 'poll_video', 'message', 'discuss', 'configure_workflow', 'workflow_status', 'workflow_control', 'report_diagnostic', 'list_templates', 'instantiate_template', 'export_orchestration', 'import_orchestration', 'compile_graphdown', 'export_graphdown', 'compile_python', 'export_python'],
          description: '要执行的编排操作。新工作流默认首选 compile_graphdown（Graphdown 一等画布 DSL），局部更新正文/字段用 patch_nodes，导出用 export_graphdown；需要复杂程序化展开或工程师维护时用 compile_python / export_python（与 Graphdown 共用同一套 theater-orchestration v1 引擎）。generate/poll_video 名称保留兼容性，但根会话工具始终拒绝；生产由调度器和连接的子智能体执行。',
        },
        projectId: { type: 'string', description: '项目 id。省略时使用当前项目。compile_graphdown、compile_python 与 import_orchestration 传入已有项目 id 时就地更新该项目，不新建副本。' },
        nodeId: { type: 'string', description: '节点 id。get_project 带上它会返回全文。preview 和 message 用来指定子智能体。' },
        text: { type: 'string', description: 'message 要发给正在运行的子智能体的话。' },
        nodeIds: { type: 'array', items: { type: 'string' }, description: 'discuss 选中的材料节点。创建带策划子智能体和汇总节点的可导出工作流，自动按连线执行。' },
        note: { type: 'string', description: 'discuss 的讨论目标。主智能体只规划，子智能体给出意见和结论。' },
        includeUpstream: { type: 'boolean', description: '讨论是否带上选中节点的上游材料，默认 true。' },
        edgeId: { type: 'string', description: '连线 id，用于 disconnect。' },
        edgeType: { type: 'string', description: 'connect 使用当前模板 edgeTypes 声明的 id；继承其 role、名称和视觉样式，不能改变调度语义。' },
        from: { type: 'string', description: '连线起点节点 id。' },
        to: { type: 'string', description: '连线终点节点 id。' },
        role: {
          type: 'string',
          enum: ['source', 'feedback', 'skill', 'target'],
          description: 'source 是本轮上游输入，feedback 是通用循环上一轮的产物反馈（首轮无反馈），skill 是挂载技能，target 是智能体写回线。省略时普通节点为 source；领域语义通过 edgeTypes 声明扩展。',
        },
        priority: { type: 'number', description: '写回线的优先级。数字大的先写。生图写回高于评审写回。' },
        loopLimit: { type: 'number', description: 'target 写回线在同一版输入上的显式写回上限为 1 到 99；省略或 0 表示未指定这条线的次数上限，不等于工作流无限运行。工作流仍遵守声明的轮次和暂停。' },
        title: { type: 'string', description: '新建项目的标题。' },
        skill: { type: 'string', description: 'get_skill 读取的普通技能名称（如 theater-canvas、workflow-builder、plan-interview、clear-expression）。与 capabilityId 二选一，读普通技能时不要同时传 capabilityId。' },
        capabilityId: { type: 'string', description: 'get_skill 仅用于读取 capabilities.workflowCapabilities 返回的工作流扩展能力配套技能（如 graph-loop、drama-skill-evolution）；与普通 skill 二选一，不要同时传不同的 skill 名称。' },
        templateId: { type: 'string', description: 'list_templates 返回的工作流模板 id。' },
        input: { type: 'object', additionalProperties: true, description: 'instantiate_template 的模板输入，或 workflow_control 当前操作的 inputSchema 所声明的参数。由主智能体从用户授权和画布整理，不要求用户编写 JSON。有效模板实例化和 import_orchestration 导入在校验保存后自动按连线调度，无需额外手动开始；启动确认不等于完成。' },
        file: { type: 'string', description: '工作区内的编排文件相对路径。export_orchestration/import_orchestration 使用 .json 结尾；compile_graphdown/export_graphdown 使用 .gd.md/.graphdown/.md 结尾；compile_python/export_python 使用 .py 结尾。' },
        code: { type: 'string', description: 'compile_graphdown（Graphdown 源码）或 compile_python（受限 Python 源码）直接传入的编排文本（均静态解析，不执行任意代码）。与 file 二选一。' },
        dryRun: { type: 'boolean', description: 'compile_graphdown 或 compile_python 设为 true 时仅编译并校验，返回 orchestration 对象而不导入画布。默认 false（原子导入并调度）。' },
        patches: {
          description: 'patch_nodes 的增量节点补丁：可传 { nodeId: "正文" | { title?, body?, prompt?, data?, checks?, thinking?, frozen?, paused? } } 映射，或 [{ id, ... }] 数组。仅更新指定字段并保留所有连线与类型。',
          anyOf: [
            { type: 'object', additionalProperties: true },
            { type: 'array', items: { type: 'object', additionalProperties: true } },
          ],
        },
        orchestration: { type: 'object', additionalProperties: true, description: 'import_orchestration 直接传入的编排对象。与 file 二选一。kind 必须是 theater-orchestration，version 为 1。' },
        control: { type: 'string', description: 'workflow_control 的运行操作，使用 workflow_status 返回的 execution.controls 中的 action（常见 start/pause/resume/apply，扩展可增添操作）。按该操作的 confirmation 遵守授权边界。调用 start/resume 启动异步执行后应结束本回合等待画布完成/阻塞唤醒，不要循环轮询状态。' },
        confirmed: { type: 'boolean', description: '用户已明确授权当前操作及其具体范围和额度，例如开始、延长有限运行时间或应用合格技能；不代表允许无上限花费。' },
        workflow: { type: 'object', additionalProperties: true, description: 'upsert_nodes 可同时传 workflow，与 nodes 原子建图并配置后才启动；配置无效则整批不写入。通用循环使用 {enabled:true,mode:"loop",maxRounds:3}，整个图中可自动执行的节点及其写回输出每轮按连线运行，静态和冻结输入保留，不需要评审或记录节点，也无需额外开始。失败在当前轮重试，完成声明轮数后停止。省略 mode 时兼容评审循环：enabled、maxRounds、workerIds（agent id）、reviewIds（独立评审输出节点 id）、recordId，可选 requireAcceptance 和 acceptance:{projectId,nodeIds}。单独 configure_workflow 用于后续配置、status:paused/running 暂停恢复或绑定验收，不要先建可执行图再启用循环。轮次和完成状态由系统证据决定。' },
        diagnostic: { type: 'object', additionalProperties: true, description: 'report_diagnostic：message、kind、nodeId、sessionId。解决已有错误用 id 和 status:resolved；不要把未验证的错误标为解决。' },
        assignments: {
          type: 'array',
          description: 'assign_skills 用。每项包含 type 和 skills；type 可为节点类型、group:text/config/media/agent、role:角色、team:团队节点id。技能自动接到对应节点及其写入者，模板导出保留这些分配。',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              type: { type: 'string' },
              skills: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        node: {
          type: 'object',
          description: 'upsert_node 的节点。内置内核类型为 record、agent、team、skill、folder，也支持技能包或 ## types 声明的自定义节点类型。文本放 body，结构化字段放 data。文档用 file 指向工作区文件，range 是 [起始字符, 结束字符]。upstream 是上一级，每项有 id 和 role。已有 id 则更新。',
          additionalProperties: true,
        },
        nodes: {
          type: 'array',
          description: 'upsert_nodes 一次写入的节点。同一批里用 upstream 互指 id。需要自动循环时同一次调用必须传顶层 workflow，避免自动执行抢先启动；团队只负责持久通信，source 才是执行依赖。',
          items: { type: 'object', additionalProperties: true },
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value ?? null) }]
      },
    },
    async execute(args, exec) {
      if (isChildSession(exec?.agent)) return { ok: false, error: 'lead-only', message: '画布子智能体不能调用 theater_canvas；只使用分配的工具完成当前节点。' }
      const action = args?.action
      if (action === 'generate' || action === 'poll_video') return { ok: false, error: 'lead-cannot-produce' }
      const sessionId = ownSessionId(exec?.agent)
      let result
      try {
        result = await (async () => {
        if (action === 'list_templates') return described(await theater.listTemplates(sessionId))
        if (action === 'get_skill') return described(await theater.getSkill(args.skill, sessionId, args.capabilityId))
        if (action === 'instantiate_template') return described(await theater.instantiateTemplate(args.templateId, args.input, sessionId))
        if (action === 'export_orchestration') return described(await theater.exportOrchestration(args.projectId, args.file, sessionId))
        if (action === 'import_orchestration') return described(await theater.importOrchestration(args.orchestration, args.file, sessionId, args.projectId))
        if (action === 'compile_graphdown') return described(await theater.compileGraphdown(args.code, args.file, args.dryRun === true, sessionId, args.projectId))
        if (action === 'export_graphdown') return described(await theater.exportGraphdown(args.projectId, args.file, sessionId))
        if (action === 'patch_nodes') return described(await theater.patchNodes(args.projectId, args.patches, sessionId))
        if (action === 'compile_python') return described(await theater.compilePython(args.code, args.file, args.dryRun === true, sessionId, args.projectId))
        if (action === 'export_python') return described(await theater.exportPython(args.projectId, args.file, sessionId))
        if (action === 'create_project') return described(await theater.createProject(args.title, sessionId))
        if (action === 'upsert_node') return described(await theater.upsertNode(args.projectId, args.node, sessionId, { agent: exec?.agent, signal: exec?.signal }))
        if (action === 'upsert_nodes') return described(await theater.upsertNodes(args.projectId, args.nodes, sessionId, { agent: exec?.agent, signal: exec?.signal }, args.workflow))
        if (action === 'delete_node') return described(await theater.deleteNode(args.projectId, args.nodeId, sessionId))
        if (action === 'assign_skills') return described(await theater.assignSkills(args.projectId, args.assignments, sessionId))
        if (action === 'discuss') return described(await theater.discuss({ ...args, sessionId }))
        if (action === 'connect') return described(await theater.connect(args.projectId, args.from, args.to, sessionId, args.role, { type: args.edgeType, priority: args.priority, loopLimit: args.loopLimit }))
        if (action === 'disconnect') return described(await theater.disconnect(args.projectId, args.edgeId, sessionId))
        if (action === 'configure_workflow') return described(await theater.configureWorkflow(args.projectId, args.workflow, sessionId))
        if (action === 'workflow_status') return described(await theater.workflowStatus(args.projectId, sessionId))
        if (action === 'workflow_control') return described(await theater.workflowControl(args.projectId, args.control, { confirmed: args.confirmed, ...(args.input != null ? { input: args.input } : {}) }, sessionId))
        if (action === 'report_diagnostic') return described(await theater.reportDiagnostic(args.projectId, args.diagnostic, sessionId))
        return described(await theater.tool(action, args || {}, sessionId))
        })()
      } catch (error) {
        result = { ok: false, error: error?.code || 'gateway', message: String(error?.message || error).slice(0, 800) }
      }
      await theater.recordToolFailure?.(action, args, result, sessionId).catch(() => {})
      return result
    },
  }
}

function workspaceOf(agent) {
  try {
    if (agent && Object.prototype.hasOwnProperty.call(agent, 'session')) {
      const cwd = agent.session?.header?.cwd
      if (typeof cwd === 'string') return cwd
    }
  } catch {}
  return ''
}

function isChildSession(agent) {
  try { return Boolean(agent?.session?.header?.parentSession) } catch { return false }
}

function presetOf(ctx, agent) {
  try {
    const preset = ctx.get('agentPresets')?.composedPreset?.(agent?.ctx)
    if (typeof preset === 'string') return preset
  } catch {}
  try {
    if (agent && Object.prototype.hasOwnProperty.call(agent, 'session')) {
      const header = agent.session?.header
      if (typeof header?.agentPreset === 'string') return header.agentPreset
    }
  } catch {}
  return ''
}

function restrictTheaterTools(agent) {
  const tools = agent?.ctx?.tools
  if (!tools || typeof tools.restrict !== 'function') return
  let allow = THEATER_TOOL_ALLOW.filter((name) => name !== 'theater_canvas')
  try {
    const known = tools.view?.(agent)?.restrictableNames
    if (known) allow = allow.filter((name) => known.has(name))
  } catch {}
  if (!allow.length) return
  try { return tools.restrict({ allow }) } catch {}
}

function ownSessionId(agent) {
  if (!agent || typeof agent !== 'object') return ''
  try {
    if (typeof agent.id === 'string' && agent.id.startsWith('session-')) return agent.id
    if (Object.prototype.hasOwnProperty.call(agent, 'session') && typeof agent.session?.id === 'string') return agent.session.id
  } catch {
    return ''
  }
  return ''
}

function described(result) {
  if (!result || typeof result !== 'object') return { ok: false, message: '空结果' }
  const message = typeof result.message === 'string'
    ? result.message
    : result.ok === false
      ? (result.detail || result.error || '操作失败')
      : (result.project?.nodeCount == null ? '完成' : `完成，节点 ${result.project.nodeCount} 个`)
  try {
    return JSON.parse(JSON.stringify({ ...result, message }))
  } catch {
    return { ok: result.ok === true, message }
  }
}

async function handleRpc(req, res, theater) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'method' })
  try {
    const body = await readJson(req)
    const method = body?.method
    const params = body?.params || {}
    const prepared = await theater.prepareSession(params.sessionId)
    if (!prepared.ok) return send(res, 400, prepared)
    const result = await dispatch(theater, method, params)
    send(res, 200, result)
  } catch (error) {
    send(res, 400, { ok: false, error: error?.code || 'bad-request', detail: String(error?.message || error).slice(0, 400) })
  }
}

async function dispatch(theater, method, params) {
  if (!params.sessionId && !['models', 'settings', 'listTemplates'].includes(method)) return { ok: false, error: 'no-session' }
  switch (method) {
    case 'state': return theater.state(params.sessionId)
    case 'revision': return theater.revision(params.sessionId)
    case 'activity': return theater.activity(params.projectId, params.nodeIds, params.sessionId)
    case 'arrange': return theater.arrange(params.projectId, params.sessionId)
    case 'models': return theater.models()
    case 'capabilities': return theater.capabilities(params.sessionId)
    case 'listTemplates': return theater.listTemplates(params.sessionId)
    case 'instantiateTemplate': return theater.instantiateTemplate(params.templateId, params.input, params.sessionId)
    case 'exportOrchestration': return theater.exportOrchestration(params.projectId, params.file, params.sessionId)
    case 'importOrchestration': return theater.importOrchestration(params.orchestration, params.file, params.sessionId, params.projectId)
    case 'compileGraphdown': return theater.compileGraphdown(params.code, params.file, params.dryRun === true, params.sessionId, params.projectId)
    case 'exportGraphdown': return theater.exportGraphdown(params.projectId, params.file, params.sessionId)
    case 'patchNodes': return theater.patchNodes(params.projectId, params.patches, params.sessionId)
    case 'compilePython': return theater.compilePython(params.code, params.file, params.dryRun === true, params.sessionId, params.projectId)
    case 'exportPython': return theater.exportPython(params.projectId, params.file, params.sessionId)
    case 'configureWorkflow': return theater.configureWorkflow(params.projectId, params.workflow, params.sessionId)
    case 'workflowStatus': return theater.workflowStatus(params.projectId, params.sessionId)
    case 'workflowControl': return theater.workflowControl(params.projectId, params.action || params.control, { confirmed: params.confirmed, ...(params.input != null ? { input: params.input } : {}) }, params.sessionId)
    case 'reportDiagnostic': return theater.reportDiagnostic(params.projectId, params.diagnostic, params.sessionId)
    case 'claimProject': return theater.claimProject(params.projectId, params.sessionId, { force: params.force === true })
    case 'createProject': return theater.createProject(params.title, params.sessionId)
    case 'deleteProject': return theater.deleteProject(params.projectId, params.sessionId)
    case 'renameProject': return theater.renameProject(params.projectId, params.title, params.sessionId)
    case 'setActive': return theater.setActive(params.projectId, params.sessionId)
    case 'saveProject': return theater.saveProject(params.project, params.sessionId, { nodeIds: params.seenNodeIds, edgeIds: params.seenEdgeIds })
    case 'skills': return theater.skills(params.sessionId)
    case 'settings': return theater.updateSettings(params, params.sessionId)
    case 'preview': return theater.preview(params.projectId, params.nodeId, params.sessionId)
    case 'generate': return theater.startGenerate(params.projectId, params.nodeId, params.sessionId)
    case 'retry': return theater.retry(params.projectId, params.nodeId, params.sessionId)
    case 'dismissAlert': return theater.dismissAlert(params.projectId, params.alertId, { resume: params.resume === true, retryNode: params.retryNode === true, nodeId: params.nodeId }, params.sessionId)
    case 'controls': {
      const patch = {}
      if (typeof params.paused === 'boolean') patch.paused = params.paused
      if (params && Object.hasOwn(params, 'autoRetry')) patch.autoRetry = params.autoRetry
      if (typeof params.projectId === 'string' && params.projectId) patch.projectId = params.projectId
      return theater.setControls(patch, params.sessionId)
    }
    case 'nodeQuote': return theater.nodeQuote(params)
    case 'discuss': return theater.discuss(params)
    case 'promptLead': return theater.promptLead(params.sessionId, params.text)
    case 'quietTeam': return theater.quietTeam(params.sessionId, params.sessionIds)
    case 'openRound': return theater.openRound(params.title, params.sessionId)
    case 'replyWorker': return theater.replyWorker(params)
    case 'runReserved': return theater.runReserved(params.kind, params.projectId, params.nodeId, params.sessionId)
    default: return { ok: false, error: 'bad-method' }
  }
}

function singleByteRange(header, length) {
  const text = Array.isArray(header) ? header.join(',') : header
  if (typeof text !== 'string') return { kind: 'full' }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(text.trim())
  if (!match) return { kind: 'full' }
  const startText = match[1]
  const endText = match[2]
  if (startText === '' && endText === '') return { kind: 'full' }
  if (startText === '') {
    const suffix = Number(endText)
    if (!Number.isSafeInteger(suffix)) return { kind: 'full' }
    if (suffix === 0 || length === 0) return { kind: 'unsatisfiable' }
    const start = suffix >= length ? 0 : length - suffix
    return { kind: 'partial', start, end: length - 1 }
  }
  const start = Number(startText)
  if (!Number.isSafeInteger(start)) return { kind: 'full' }
  if (endText !== '') {
    const end = Number(endText)
    if (!Number.isSafeInteger(end) || start > end) return { kind: 'full' }
    if (start >= length) return { kind: 'unsatisfiable' }
    return { kind: 'partial', start, end: Math.min(end, length - 1) }
  }
  if (start >= length) return { kind: 'unsatisfiable' }
  return { kind: 'partial', start, end: length - 1 }
}

async function handleMedia(req, res, store) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { ok: false, error: 'method' })
  const pathname = (req.url || '').split('?')[0]
  const id = pathname.split('/').filter(Boolean).at(-1) || ''
  const media = await store.readMedia(id)
  if (!media) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
    return
  }
  const length = media.buffer.length
  const range = singleByteRange(req.headers?.range, length)
  const headers = {
    'content-type': media.mime,
    'cache-control': 'private, max-age=3600',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
  }
  if (range.kind === 'unsatisfiable') {
    res.writeHead(416, {
      ...headers,
      'content-range': `bytes */${length}`,
      'content-length': 0,
    })
    res.end()
    return
  }
  if (range.kind === 'partial') {
    const end = range.end + 1
    const slice = typeof media.buffer.subarray === 'function'
      ? media.buffer.subarray(range.start, end)
      : media.buffer.slice(range.start, end)
    res.writeHead(206, {
      ...headers,
      'content-range': `bytes ${range.start}-${range.end}/${length}`,
      'content-length': range.end - range.start + 1,
    })
    res.end(req.method === 'HEAD' ? undefined : slice)
    return
  }
  res.writeHead(200, {
    ...headers,
    'content-length': length,
  })
  res.end(req.method === 'HEAD' ? undefined : media.buffer)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 8_000_000) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function send(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}
