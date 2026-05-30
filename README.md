# hr-agent

半自动 AI 招聘工具 MVP — Node/TypeScript monorepo。

## 架构

- **L1 入口**：飞书 Lark SDK（`@larksuiteoapi/node-sdk`）
- **L2 主控**：`apps/agent` — 岗位解析、话术生成、初筛、审批卡片
- **话术**：`packages/prompts` — fork 改造 bosszhipin-greeting-skills 为 HR→候选人
- **队列/限流**：`packages/queue` — SQLite 任务表（不接 Redis）
- **执行层**：`packages/executor` — `BrowserExecutor` 接口 + MockBrowserExecutor（后续可替换 Playwright 等真实执行器）
- **Sidecar**：openclaw-china 中国 IM 渠道（阶段4，已 npm 直连 `@openclaw-china/feishu-china` 做真实飞书通知，可扩展企微/钉钉/QQ）

## 快速开始

```bash
# 安装依赖
pnpm install

# 配置环境变量
cp .env.example .env
# 编辑 .env 填入 OPENAI_API_KEY 等

# 构建
pnpm build

# 开发模式
pnpm dev

# 运行测试
pnpm test
```

## 本地调试（无需飞书）

```bash
# 发起招聘请求
curl -X POST http://localhost:3000/api/recruit \
  -H "Content-Type: application/json" \
  -d '{"message": "帮我找 Java 开发，3年以上经验，北京"}'

# 确认审批（使用返回的 sessionId）
curl -X POST http://localhost:3000/api/approve \
  -H "Content-Type: application/json" \
  -d '{"sessionId": "<sessionId>", "action": "confirm"}'

# 查看审计
curl http://localhost:3000/api/audit

# 阶段5：mock 候选人回复初筛（推送初筛卡片给 HR）
curl -X POST http://localhost:3000/api/screen \
  -H "Content-Type: application/json" \
  -d '{
    "jobRequirement": { "title": "Java 开发", "skills": ["Java"], "screeningCriteria": ["3年以上 Java 经验"] },
    "candidateReply": "我对这个岗位很感兴趣，可以聊聊。",
    "candidate": { "name": "张三", "platform": "mock", "platformUserId": "u-001", "skills": ["Java"] },
    "hrUserId": "ou_hr"
  }'
```

阶段3 起，`confirm` 在存在候选人信息时会创建 `send_greeting` 任务并立即执行 Mock 外发；缺少候选人时仅提示 HR，不自动伪造候选人。

阶段5 起，HR 在初筛卡片点「请求简历」即视为 HR 声明已获候选人同意（`hr_asserts`），系统写审计后创建并执行 `request_resume` Mock 任务；点「跳过」仅审计并清理会话。

对「帮我招聘一个运营助理」这类笼统需求，Agent 会先追问工作经验、base 地和业务方向；HR 补充后，系统会先发送岗位汇总，再生成审批卡片。

## 包结构

```
hr-agent/
├── apps/agent/          # L2 主控 Fastify 服务
├── packages/shared/     # zod schema、类型、字段权限
├── packages/queue/      # SQLite 任务队列 + 限流
├── packages/executor/   # BrowserExecutor 接口 + MockBrowserExecutor
└── packages/prompts/    # 招聘话术 prompt
```

> `apps/agent/src/sidecar/openclaw-sidecar.ts` 提供 openclaw-china sidecar：默认 Mock，`OPENCLAW_CHINA_ENABLED=true` 时使用 `@openclaw-china/feishu-china` 真实推送飞书通知。

## 环境变量

见 `.env.example`。openclaw-china 相关：`OPENCLAW_CHINA_ENABLED`、`OPENCLAW_CHINA_CHANNEL`、`OPENCLAW_CHINA_CONFIG_PATH`。

## 阶段进度

- [x] 阶段0：monorepo 脚手架
- [x] 阶段1：真实飞书闭环（岗位解析 + 审批卡片 + 按钮回调）
- [x] 阶段2：招聘话术 skill + zod 合规校验
- [x] 阶段3：Mock 执行层 + SQLite 任务/限流/审计
- [x] 阶段4：openclaw-china 真实 IM 通知 sidecar（飞书）+ 执行器接口解耦
- [x] 阶段5：候选人回复初筛 + 同意制简历收集（API 层）
