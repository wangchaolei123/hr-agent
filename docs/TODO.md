# 待办项目

> 最近更新：2026-05-30

## 待办

| 优先级 | 任务 | 说明 |
|--------|------|------|
| P1 | 支持飞书加密回调 | 根据 `LARK_ENCRYPT_KEY` 解密 `encrypt` payload |
| P2 | sidecar 扩展企微/钉钉/QQ | 复用 OpenClawSidecar 接口，接入更多 @openclaw-china 渠道 |
| P2 | 合规模式白名单/微调 | 根据真实 LLM 输出分布，降低 regex 误报率 |

## 进行中

（无）

## 已完成

| 完成日期 | 任务 | 说明 |
|----------|------|------|
| 2026-05-30 | 创建 sync-project-docs Skill | 每完成一步自动更新进度/架构/待办 |
| 2026-05-30 | 初始化 docs 文档体系 | PROGRESS、ARCHITECTURE、TODO |
| 2026-05-30 | 完成阶段0 monorepo 脚手架 | 建立 workspace、基础 TypeScript 配置与包目录 |
| 2026-05-30 | 实现阶段1飞书 webhook 代码 | 支持 URL 验证、消息事件、卡片回调、token 校验与异步处理 |
| 2026-05-30 | 补充阶段1测试 | 覆盖 schema、L2Agent、LarkClient、Fastify webhook |
| 2026-05-30 | 修复队列限流消费返回值 | `consumeRateLimit()` 现在返回本次消费结果，而不是下一次检查结果 |
| 2026-05-30 | 修复 DeepSeek 结构化输出兼容 | 使用 `json_object` 兼容 DeepSeek，解决机器人收到消息后不回卡片的问题 |
| 2026-05-30 | 完成阶段1真实飞书联调 | HR 发消息、Agent 解析岗位、发送审批卡片、按钮回调反馈链路已验收 |
| 2026-05-30 | 阶段2 recruiting-greeting-copy Skill | 沉淀首次招呼语规则、禁止项、风险分级与固定验收样例 |
| 2026-05-30 | 阶段2 prompt 强化 | GREETING_SYSTEM_PROMPT / buildGreetingUserPrompt 覆盖信息边界与转人工规则 |
| 2026-05-30 | 阶段2 合规护栏 | enforceGreetingCompliance 扩展敏感/夸大/编造/语义检测 |
| 2026-05-30 | 阶段2 测试基线 | prompts/shared/agent 固定验收夹具，防止 prompt 回归 |
| 2026-05-30 | 阶段3 Mock 执行闭环 | confirm 后创建 send_greeting 任务、审批、限流、Mock 执行、通知 HR |
| 2026-05-30 | 阶段3 测试基线 | 覆盖成功、缺候选人、执行失败、限流失败与 approvedAt 审计字段 |
| 2026-05-30 | 阶段4 真实 IM 通知 sidecar | FeishuChinaSidecar 接入 @openclaw-china/feishu-china，confirm/任务状态推送飞书 |
| 2026-05-30 | 阶段4 执行器接口解耦 | TaskRunner 改用 BrowserExecutor 接口，保留 MockBrowserExecutor 为默认实现 |
| 2026-05-30 | 阶段4 配置与测试 | config 增加渠道/配置文件加载校验；补 sidecar/events/task-runner 测试 |
| 2026-05-30 | 岗位技能解析优化 | AI prompt + L2 兜底补全常见岗位技能栈，改善「Python 开发」只显示单一技能的问题 |
| 2026-05-30 | 岗位需求澄清流程 | 对「招聘运营助理」等笼统需求先追问经验、base、业务方向，补齐后汇总并发送审批卡片 |
| 2026-05-30 | 阶段5 初筛与简历收集 | /api/screen 初筛、ScreeningStore、初筛卡片 request_resume/skip_candidate、hr_asserts 同意审计 |
| 2026-05-30 | 阶段5 测试基线 | enforceScreeningCompliance 固定夹具；/api/screen 与卡片回调端到端测试 |

## 暂缓 / 不做

| 任务 | 原因 |
|------|------|
| 真实招聘平台外发 | 阶段3/5 仅执行 Mock 外发；真实平台执行留到后续执行器替换 |
