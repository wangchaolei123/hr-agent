# 项目进度

> 最近更新：2026-05-30

## 当前阶段

阶段5：候选人回复初筛 + 同意制简历收集（API 层）— **已完成**。

说明：新增 `POST /api/screen` mock 入口、`ScreeningStore` 初筛会话、初筛合规护栏与飞书初筛卡片回调（`request_resume` / `skip_candidate`）；HR 点「请求简历」即视为 HR 声明已获候选人同意（`hr_asserts`），写 `resume_consent_asserted` 审计后创建并执行 `request_resume` 任务。不接真实招聘平台。

下一阶段：飞书加密回调加固；真实招聘平台执行器替换仍为后续项。

## 里程碑

| 里程碑 | 目标 | 状态 |
|--------|------|------|
| M0 | monorepo 脚手架与基础文档 | 已完成 |
| M1 | 真实飞书闭环：消息解析、审批卡片、按钮回调 | 已完成 |
| M2 | 招聘话术 skill + zod 合规校验 | 已完成 |
| M3 | Mock 执行层 + SQLite 任务/限流/审计闭环 | 已完成 |
| M4 | openclaw-china 真实 IM 通知 sidecar + 执行器接口解耦 | 已完成 |
| M5 | 候选人回复初筛 + 同意制简历收集（API 层） | 已完成 |

## 已完成

| 日期 | 步骤 | 说明 | 关联文件/PR |
|------|------|------|-------------|
| 2026-05-30 | 创建 sync-project-docs Skill | 定义每步完成后同步进度/架构/待办的流程 | `.cursor/skills/sync-project-docs/` |
| 2026-05-30 | 初始化项目文档 | 创建 PROGRESS、ARCHITECTURE、TODO 三份文档 | `docs/` |
| 2026-05-30 | 完成阶段0 monorepo 脚手架 | 建立 apps/packages workspace、TypeScript 配置与基础包结构 | `package.json` |
| 2026-05-30 | 实现阶段1飞书闭环代码 | 支持 URL 验证、文本消息事件、审批卡片回调、token 校验与异步处理 | `apps/agent/src/server.ts` |
| 2026-05-30 | 增加阶段1测试基线 | 覆盖飞书 schema、L2Agent fake LLM、Lark mock sender、webhook 注入测试 | `apps/agent/src/*.test.ts` |
| 2026-05-30 | 补充严格中文注释 | 按 sync-project-docs 规范为全部函数/类/导出 API 添加用途、参数、返回值、用法 JSDoc | `apps/agent/src/**`, `packages/**/src/**` |
| 2026-05-30 | 修复 DeepSeek 结构化输出兼容 | DeepSeek/不支持 `json_schema` 的网关改用 `json_object`，并保留 zod 本地校验 | `apps/agent/src/llm/openai-client.ts` |
| 2026-05-30 | 完成阶段1真实飞书联调 | 飞书消息进入本地服务，岗位解析、审批卡片发送与按钮回调链路完成验收 | `apps/agent/src/lark/**` |
| 2026-05-30 | 完成阶段2招呼语 Skill | 创建 recruiting-greeting-copy Skill，沉淀规则、禁止项、风险分级与验收样例 | `.cursor/skills/recruiting-greeting-copy/` |
| 2026-05-30 | 强化招呼语 prompt | 细化 GREETING_SYSTEM_PROMPT 与 buildGreetingUserPrompt，覆盖无候选人/信息不足/拒绝/禁止编造 | `packages/prompts/src/greeting-prompt.ts` |
| 2026-05-30 | 扩展合规护栏 | 新增 greeting-compliance 模块，覆盖 riskFlags、空匹配、语义、敏感/夸大/编造检测 | `packages/shared/src/greeting-compliance.ts` |
| 2026-05-30 | 阶段2测试与验收 | prompts/shared/agent 固定验收夹具，pnpm test + typecheck 通过 | `packages/**/**.test.ts`, `apps/agent/src/agent/l2-agent.test.ts` |
| 2026-05-30 | 完成阶段3任务闭环 | HR 确认后创建 send_greeting 任务、审批、限流、Mock 执行、回写状态并通知 HR | `apps/agent/src/lark/events.ts` |
| 2026-05-30 | 补充阶段3测试 | 覆盖 API/webhook confirm、缺候选人跳过、执行失败、限流失败、approvedAt 审计字段 | `apps/agent/src/server.test.ts`, `packages/queue/src/task-queue.test.ts` |
| 2026-05-30 | 完成阶段4 sidecar 真实接入 | 新增 FeishuChinaSidecar，npm 直连 @openclaw-china/feishu-china；confirm/任务状态推送飞书并记审计；失败不阻塞 | `apps/agent/src/sidecar/openclaw-sidecar.ts`, `apps/agent/src/lark/events.ts` |
| 2026-05-30 | 阶段4 执行器解耦 | TaskRunner 构造参数由 MockBrowserExecutor 改为 BrowserExecutor 接口，可替换真实执行器 | `apps/agent/src/agent/task-runner.ts` |
| 2026-05-30 | 阶段4 配置与测试 | config 增加 OPENCLAW_CHINA_CHANNEL/CONFIG_PATH 与加载校验；补 sidecar/events/task-runner 测试 | `apps/agent/src/config.ts`, `apps/agent/src/**/*.test.ts` |
| 2026-05-30 | 优化岗位技能解析 | 岗位解析 prompt 要求 AI 补充通用技能栈，L2Agent 对稀疏技能做 Python/Java/前端/Go 常见栈兜底补全 | `packages/prompts/src/greeting-prompt.ts`, `apps/agent/src/agent/l2-agent.ts` |
| 2026-05-30 | 新增岗位需求澄清流程 | 运营/助理等笼统岗位缺少经验、base、业务方向时先追问，补齐后汇总并进入审批卡片 | `apps/agent/src/lark/events.ts`, `apps/agent/src/sessions/requirement-draft-store.ts` |
| 2026-05-30 | 完成阶段5 初筛与简历收集 | 新增 /api/screen、ScreeningStore、enforceScreeningCompliance、初筛卡片双路由与 request_resume 同意制审计 | `apps/agent/src/lark/events.ts`, `packages/shared/src/screening-compliance.ts` |
| 2026-05-30 | 阶段5 测试与文档 | shared/events/server 覆盖初筛 API、卡片回调、合规护栏；全量 test + typecheck 通过 | `apps/agent/src/**/*.test.ts`, `packages/shared/src/*.test.ts` |

## 进行中

（无）

## 阻塞与风险

| 项 | 说明 | 处理方式 |
|----|------|----------|
| 飞书加密回调 | 阶段1仅支持未加密 HTTP 回调 | 飞书后台先关闭回调加密；后续阶段补解密 |
| 真实 LLM 配置 | 运行需要 `OPENAI_API_KEY` 或兼容网关 | DeepSeek 已支持 `json_object` 兼容路径；其他网关仍需验证结构化输出能力 |
| 合规模式误报 | 保守 regex 可能拦截边缘合规文案 | 阶段2 以保守为默认；后续可结合 LLM 二次审计或白名单微调 |
| Mock 执行语义 | 阶段3仍不触达真实招聘平台 | 只写 SQLite 任务、审计与本地快照；真实平台外发留到后续执行器替换 |
| 澄清会话存储 | 岗位需求澄清草稿暂存在内存 | 适合 MVP 联调；服务重启会丢失，后续可迁移到 SQLite |
