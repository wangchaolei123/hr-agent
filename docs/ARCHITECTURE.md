# 项目总体架构

> 最近更新：2026-05-30

## 系统概览

hr-agent 是半自动 AI 招聘工具 MVP。阶段3已形成 Mock 执行闭环：HR 给飞书机器人发送岗位需求，Agent 解析岗位并生成招呼草稿，再向 HR 发送审批卡片；HR 点击确认后，系统在有候选人信息时创建 SQLite 任务，经限流后调用执行器执行并反馈结果。阶段4 在此基础上接入真实 IM 通知 sidecar（`@openclaw-china/feishu-china`，npm 直连），并把执行器解耦到 `BrowserExecutor` 接口（默认仍为 Mock）。阶段5 新增候选人回复初筛与同意制简历收集：`POST /api/screen` mock 入口 → 初筛合规护栏 → 初筛卡片 → HR 点「请求简历」写同意审计并执行 `request_resume` 任务。

> 说明：openclaw-china 是 OpenClaw/moltbot 的中国 IM 渠道插件集（飞书/企微/钉钉/QQ/微信等），不提供招聘平台浏览器自动化；故 sidecar 仅承担 IM 通知，招聘平台真实外发由 BrowserExecutor 的未来实现负责。

## 技术栈

| 层级 | 技术 | 说明 |
|------|------|------|
| 服务入口 | Fastify | 提供飞书 webhook 与本地调试 API |
| 飞书集成 | `@larksuiteoapi/node-sdk` | 长连接接收事件，发送文本消息与互动卡片 |
| LLM | OpenAI 兼容 Chat Completions | 结构化岗位解析与招呼草稿生成；支持 `json_schema` 与 `json_object` 兼容路径 |
| 校验 | zod | 共享 schema、飞书事件输入、审批动作校验 |
| 数据 | better-sqlite3 + 内存审批/澄清/初筛会话 | SQLite 记录任务、审计、限流窗口；审批、岗位澄清与初筛会话暂存内存 |
| 测试 | node:test + tsx | 单元测试与 Fastify inject webhook 测试 |

## 目录结构

```
hr-agent/
├── apps/agent/          # Fastify 服务、飞书 webhook、L2 Agent
├── packages/prompts/    # 岗位解析与招呼语 prompt
├── packages/shared/     # zod schema、招呼语合规护栏、共享类型
├── packages/queue/      # SQLite 任务/审计/限流基础能力
├── packages/executor/   # BrowserExecutor 接口 + MockBrowserExecutor 默认实现
├── scripts/             # workspace 测试辅助脚本
└── docs/                # 进度、架构、待办
```

## 模块职责

| 模块/目录 | 职责 |
|-----------|------|
| `apps/agent/src/server.ts` | 接收飞书 HTTP 回调，校验 token，提供 `/api/recruit`、`/api/screen` 等调试 API |
| `apps/agent/src/lark/ws-service.ts` | 启动飞书长连接，注册消息事件与卡片回调 handler |
| `apps/agent/src/agent/l2-agent.ts` | 调用结构化 LLM 客户端解析岗位、补全稀疏岗位技能、生成招呼语 |
| `apps/agent/src/agent/task-runner.ts` | 执行 approved 任务，负责限流、调用 BrowserExecutor、回写状态与审计 |
| `apps/agent/src/lark/client.ts` | 发送飞书文本消息和审批卡片，支持测试注入 sender |
| `apps/agent/src/sidecar/openclaw-sidecar.ts` | openclaw-china sidecar：OpenClawSidecar 接口、Mock 与 FeishuChinaSidecar 真实实现 |
| `apps/agent/src/llm/openai-client.ts` | 调用 OpenAI 兼容接口，兼容 DeepSeek `json_object` 结构化输出 |
| `apps/agent/src/sessions/approval-store.ts` | 阶段1内存审批会话存储 |
| `apps/agent/src/sessions/requirement-draft-store.ts` | 岗位需求澄清草稿存储，用于多轮补齐经验、base、业务方向 |
| `apps/agent/src/sessions/screening-store.ts` | 初筛会话内存存储，供初筛卡片回调关联岗位与候选人 |
| `packages/prompts/src/greeting-prompt.ts` | 岗位解析与招呼语 LLM prompt、JSON Schema |
| `packages/shared/src/greeting-compliance.ts` | 招呼语运行时合规护栏（riskFlags、语义、敏感/夸大/编造检测） |
| `packages/shared/src/screening-compliance.ts` | 初筛结果合规护栏（declined/unclear/低匹配/riskFlags → 强制人工） |
| `packages/shared/src/schemas.ts` | 业务对象、审批/初筛动作、飞书事件输入 zod schema |
| `packages/queue/src/task-queue.ts` | SQLite 任务队列、状态流转、审计日志与分钟级限流 |
| `packages/executor/src/mock-browser-executor.ts` | 模拟发送招呼、读取消息、请求简历与写入快照 |

## 数据流

1. 飞书通过长连接或 `/webhook/lark` 发送 `im.message.receive_v1` 文本消息事件。
2. HTTP webhook 模式下服务端校验 `LARK_VERIFICATION_TOKEN`，立即返回 `{ ok: true }`；长连接模式由 WSClient handler 处理事件。
3. 后台任务调用 L2Agent 解析岗位；岗位解析 prompt 会要求 AI 补充常见技能栈，L2Agent 对稀疏技能做本地兜底补全。
4. 若运营/助理等笼统岗位缺少工作年限、base 地或业务方向，Agent 先向 HR 追问并把草稿暂存到 RequirementDraftStore；HR 补充后合并上下文重新解析。
5. 需求补齐后，Agent 先发送岗位汇总文本，再由 L2Agent 生成招呼草稿（prompt → zod → enforceGreetingCompliance），写入审批会话。
6. LarkClient 向 HR 发送审批卡片，卡片 value 包含 `sessionId` 和 `confirm | modify | cancel`。
7. 飞书通过长连接或 `/webhook/lark` 发送 `card.action.trigger`，服务端立即返回 toast。
8. `confirm` 且存在候选人时，创建 `send_greeting` 任务，标记为 `approved` 并立即调用 TaskRunner。
9. TaskRunner 消耗限流配额，调用 BrowserExecutor（默认 Mock），回写 `done` / `failed`、快照路径与审计日志。
10. Agent 向 HR 发送文本摘要；若 `OPENCLAW_CHINA_ENABLED=true`，同时经 FeishuChinaSidecar 推送审批/任务状态通知（失败不阻塞、记 `sidecar_notify_failed` 审计）。缺少候选人时不创建任务，仅提示 HR 并同样推送通知。
11. **阶段5 初筛**：`POST /api/screen` 接收 mock 候选人回复 → `screenCandidateReply` → `enforceScreeningCompliance` → 写入 ScreeningStore → 推送初筛卡片（`request_resume` / `skip_candidate`）。
12. HR 点「请求简历」→ 写 `resume_consent_asserted` 审计（`consentModel: hr_asserts`）→ 创建并执行 `request_resume` 任务 → 通知 HR + sidecar；点「跳过」写 `candidate_skipped` 并清理会话。
13. 卡片回调路由：先解析 `LarkApprovalActionValueSchema`（confirm/modify/cancel），失败再解析 `LarkScreeningActionValueSchema`，均不匹配则 warning toast。

## 架构决策记录

| 日期 | 决策 | 理由 |
|------|------|------|
| 2026-05-30 | 使用 docs/ 三文档 + sync-project-docs Skill 维护项目状态 | 确保每步工作可追踪、架构与待办保持同步 |
| 2026-05-30 | 阶段1 webhook 采用快速响应 + 后台异步处理 | 避免飞书 3 秒回调超时影响用户体验 |
| 2026-05-30 | 阶段1只支持未加密飞书 HTTP 回调 | 先完成真实闭环，解密能力留给后续加固 |
| 2026-05-30 | L2Agent 依赖抽象为结构化聊天接口 | 允许 fake LLM 测试，避免单元测试依赖外部网络 |
| 2026-05-30 | 阶段2 双轨话术合规：prompt 规则 + greeting-compliance 运行时护栏 | 不确定即转人工；固定验收夹具防止 prompt 回归；Skill 文档供开发复用 |
| 2026-05-30 | DeepSeek 使用 `json_object` 兼容模式 | DeepSeek 当前不支持 OpenAI `json_schema` response_format，改由 prompt 约束 + zod 本地校验兜底 |
| 2026-05-30 | 阶段3 confirm 后立即执行 Mock send_greeting 任务 | 形成端到端 MVP；缺候选人不自动伪造，保持合规保守默认 |
| 2026-05-30 | 阶段4 openclaw-china 仅承担 IM 通知，npm 直连 feishu-china | openclaw-china 是 IM 渠道插件集而非招聘平台自动化；moltbot 为可选 peerDep，可直接 import sendMessageFeishu |
| 2026-05-30 | 阶段4 TaskRunner 解耦到 BrowserExecutor 接口 | 为后续替换真实执行器（Playwright 等）铺路，执行器与调度逻辑分离 |
| 2026-05-30 | sidecar 通知失败不阻塞主流程 | 通知为旁路增强，飞书原生反馈仍为主链路，异常仅记审计 |
| 2026-05-30 | 岗位解析采用 AI 扩展 + 本地兜底补全 | 短输入如「Python 开发」显式技能太少，需在审批卡片中展示更可执行的常见技能栈 |
| 2026-05-30 | 对运营/助理/业务类笼统岗位先澄清再审批 | 这类需求仅靠职位名容易生成空泛话术；先补齐经验、base、业务方向后再让 HR 确认 |
| 2026-05-30 | 阶段5 同意模型采用 hr_asserts | HR 点「请求简历」即声明已获候选人同意，必须写 resume_consent_asserted 审计；不接真实平台 inbound |
| 2026-05-30 | 初筛与审批卡片动作分 schema 路由 | LarkApprovalActionValueSchema 保留 confirm/modify/cancel；request_resume/skip_candidate 走 LarkScreeningActionValueSchema |
