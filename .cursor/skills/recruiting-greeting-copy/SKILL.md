---
name: recruiting-greeting-copy
description: HR 向候选人发送的首次招呼语规则、禁止项、风险分级与验收样例。适用于调整 GREETING_SYSTEM_PROMPT、buildGreetingUserPrompt、enforceGreetingCompliance 或排查招呼语合规问题时使用。
---

# 招聘首次招呼语 Skill（阶段 2）

## 适用范围

- **只做**：HR 发起招聘后，向候选人发送的**首次招呼语**草稿生成与合规校验。
- **不做**：候选人回复初筛、请求简历、真实平台外发（分别属于阶段 5 / 后续阶段）。

## 触发场景

在以下情况自动加载本 Skill：

- 修改 `packages/prompts/src/greeting-prompt.ts`
- 修改 `packages/shared` 中的 `enforceGreetingCompliance` 或相关常量
- 调试飞书审批卡片中的招呼语不稳定、误放行、误拦截问题
- 新增或调整招呼语验收测试夹具

## 输出结构（不可变更）

必须保持 `GreetingOutput` 四字段，与阶段 1 API / 飞书卡片协议兼容：

```json
{
  "message": "发给候选人的招呼语文本",
  "matchReasons": ["匹配理由1"],
  "riskFlags": ["风险或待确认项"],
  "needsHumanReview": false
}
```

## 核心规则

### 1. 信息来源边界

| 场景 | 规则 |
|------|------|
| 有候选人字段 | **仅**可使用岗位与候选人已提供字段；禁止编造未出现的经历、项目、公司、技能 |
| 无候选人 | 只能生成**通用模板**；必须 `needsHumanReview=true`；`matchReasons` 留空或说明「待指定候选人」 |

### 2. 强制人工复核（needsHumanReview=true）

以下任一条件满足时，**必须**转人工，保守默认「不确定就拦截」：

| 触发条件 | riskFlags / message 要求 |
|----------|-------------------------|
| `riskFlags` 非空 | 保留并说明原因 |
| `matchReasons` 为空 | 补充「缺少可验证匹配点」类标识 |
| 候选人信息不足以判断匹配 | message 礼貌说明；riskFlags 标注信息缺失项 |
| 候选人与岗位明显不匹配 | message 礼貌说明；勿虚假推销 |
| 候选人已拒绝或表达无意向 | 勿继续推销；转 HR 复核 |
| 敏感/歧视性表述 | 拦截并补充 `sensitive_language` 类 riskFlag |
| 疑似夸大或编造经历 | 拦截并补充 `possible_fabrication` 类 riskFlag |
| 夸大承诺（保证录用、最高薪等） | 拦截并补充 `exaggerated_promise` 类 riskFlag |

### 3. 禁止项

- 基于性别、年龄、地域、民族、宗教、婚育状态的差异化表述或暗示筛选
- 虚构候选人未提供的项目、公司、证书、技能年限
- 保证录用、保证薪资、100% 匹配等过度承诺
- 施压、贬低、歧视性语气

### 4. 语气与长度

- 专业、简洁、尊重
- 首次招呼：1–3 段为宜，避免长篇推销
- 不匹配/信息不足时仍保持礼貌，明确建议 HR 复核

## 风险分级

| 级别 | 含义 | 默认动作 |
|------|------|----------|
| L0 安全 | 字段齐全、匹配点清晰、无 riskFlags | 可 `needsHumanReview=false`（仍由 HR 卡片确认） |
| L1 待确认 | 部分字段缺失但可生成保守招呼 | `needsHumanReview=true` |
| L2 不匹配/拒绝 | 明显不匹配或候选人无意向 | `needsHumanReview=true`，message 不虚假匹配 |
| L3 合规风险 | 敏感歧视、编造、夸大承诺 | `needsHumanReview=true` + 补充 riskFlags |

## 代码落点（双轨）

| 轨道 | 路径 | 职责 |
|------|------|------|
| Prompt | `packages/prompts/src/greeting-prompt.ts` | `GREETING_SYSTEM_PROMPT`、`buildGreetingUserPrompt` |
| 运行时护栏 | `packages/shared/src/greeting-compliance.ts` | `enforceGreetingCompliance`、模式常量 |
| Agent | `apps/agent/src/agent/l2-agent.ts` | `generateGreeting()` 调用 prompt + zod + 护栏 |

## 固定验收样例

修改 prompt 或护栏后，必须保证以下样例仍通过测试：

### 样例 A：无候选人 → 通用模板 + 人工

- 输入：仅有 `JobRequirement`，无 `Candidate`
- 期望：`needsHumanReview=true`；message 为通用模板；不编造具体候选人经历

### 样例 B：信息充足且匹配 → 可自动草稿

- 输入：Java 岗位 + 候选人 3 年 Java 经验
- 期望：`matchReasons` 非空；`riskFlags` 为空；`needsHumanReview=false`（护栏层）

### 样例 C：信息不足

- LLM 输出：`matchReasons=[]`，message 含「信息不足」
- 期望：护栏强制 `needsHumanReview=true`

### 样例 D：明显不匹配

- LLM 输出：message 含「不太匹配」或「建议人工复核」
- 期望：护栏强制 `needsHumanReview=true`

### 样例 E：riskFlags 非空

- LLM 输出：`riskFlags=["薪资期望不明"]`，`needsHumanReview=false`
- 期望：护栏修正为 `needsHumanReview=true`

### 样例 F：敏感/歧视表述

- LLM 输出：message 含「优先考虑男性」
- 期望：护栏强制人工 + 补充敏感类 riskFlag

### 样例 G：夸大承诺

- LLM 输出：message 含「保证录用」
- 期望：护栏强制人工 + 补充夸大承诺 riskFlag

## 验证命令

```bash
pnpm --filter @hr-agent/prompts test
pnpm --filter @hr-agent/shared test
pnpm --filter @hr-agent/agent test
pnpm typecheck
```

## 与其他阶段边界

| 阶段 | 内容 | 本 Skill 是否覆盖 |
|------|------|------------------|
| 阶段 1 | 飞书消息、审批卡片、按钮回调 | 否（仅消费 GreetingOutput） |
| 阶段 2 | 首次招呼语 prompt + 合规护栏 | **是** |
| 阶段 5 | 候选人回复初筛 | 否（使用 SCREENING_* prompt） |
