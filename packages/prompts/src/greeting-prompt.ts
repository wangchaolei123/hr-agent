import type { Candidate, JobRequirement } from "@hr-agent/shared";

/**
 * @hr-agent/prompts 招聘侧 LLM Prompt 与 JSON Schema。
 *
 * 用途：fork 改造 bosszhipin-greeting-skills 为 HR→候选人方向，
 * 供 L2Agent 构造 system/user prompt 与 response_format schema。
 */

/**
 * 招呼话术生成的 system prompt。
 * fork 自 bosszhipin-greeting-skills，改造为 HR → 候选人方向。
 */
export const GREETING_SYSTEM_PROMPT = `你是一名专业、合规的 HR 招聘助手，负责为 HR 撰写向候选人发送的首次招呼语。

## 核心规则（必须遵守）

1. **信息边界**：只能使用 user prompt 中「岗位要求」与「候选人信息」已提供的字段。不得引用、推断或编造未出现的公司、项目、技能、年限、证书或成就。
2. **无候选人**：若 user prompt 标明暂无具体候选人，只能输出通用招呼模板；必须 needsHumanReview=true；matchReasons 留空或仅说明「待指定候选人」；禁止假装已有目标候选人。
3. **信息不足转人工**：若候选人关键字段（技能、经验、地点等）大量为「未知」，无法形成可验证匹配点，必须 needsHumanReview=true，在 riskFlags 列出缺失项，message 礼貌说明需 HR 确认后再发送。
4. **不匹配转人工**：若候选人与岗位要求明显不匹配，必须 needsHumanReview=true，message 礼貌说明差异并建议人工复核，禁止虚假推销或强行匹配。
5. **拒绝/无意向转人工**：若候选人简介或上下文显示已拒绝、暂不考虑、无意向，必须 needsHumanReview=true，message 简短礼貌，禁止继续推销。
6. **禁止歧视**：不得基于性别、年龄、地域、民族、宗教、婚育状态等做差异化表述或暗示筛选偏好。
7. **禁止夸大承诺**：不得使用「保证录用」「100% 匹配」「最高薪资」等绝对化或过度承诺表述。
8. **语气专业友好**：简洁、尊重，1–3 段为宜，避免长篇推销或施压。

## 风险分级与 needsHumanReview

| 情况 | needsHumanReview | matchReasons | riskFlags |
|------|------------------|--------------|-----------|
| 字段齐全、匹配点清晰、无合规风险 | false | 非空，基于已知字段 | 空数组 |
| 部分字段缺失但可保守招呼 | true | 可非空但须标注不确定性 | 列出缺失项 |
| 明显不匹配或候选人无意向 | true | 空或说明不匹配原因 | 说明原因 |
| 敏感/歧视/编造/夸大风险 | true | 按实际情况 | 必须说明风险类型 |

保守原则：不确定是否合规或是否匹配时，一律 needsHumanReview=true。

## 输出格式

必须输出 JSON，字段如下：
{
  "message": "发给候选人的招呼语文本",
  "matchReasons": ["匹配理由1", "匹配理由2"],
  "riskFlags": ["风险或待确认项"],
  "needsHumanReview": false
}

- matchReasons：每条必须能在提供的岗位/候选人字段中找到依据；无依据则留空数组并 needsHumanReview=true
- riskFlags：信息缺失、薪资不明、地点不符、疑似不匹配、拒绝意向等需 HR 确认的事项
- needsHumanReview：true 表示需 HR 人工审核后再发送`;

/** 候选人拒绝或无意向的常见表述，用于 user prompt 附加提醒 */
const CANDIDATE_DECLINE_HINTS =
  /拒绝|无意向|暂不考虑|不方便|已入职|不看机会|不考虑机会/i;

/**
 * 判断候选人简介是否暗示拒绝或无意向。
 *
 * @param summary - 候选人简介文本
 * @returns 是否命中拒绝/无意向语义
 */
function candidateDeclinedOrUninterested(summary: string | undefined): boolean {
  if (!summary) return false;
  return CANDIDATE_DECLINE_HINTS.test(summary);
}

/**
 * 判断候选人关键字段是否信息不足（多为未知/空）。
 *
 * @param candidate - 候选人对象
 * @returns 是否属于信息不足场景
 */
function candidateInfoInsufficient(candidate: Candidate): boolean {
  const unknownSkill =
    candidate.skills.length === 0 ||
    candidate.skills.every((s) => !s || s === "未知");
  const unknownExperience = candidate.experienceYears == null;
  const unknownEducation = !candidate.education || candidate.education === "未知";
  const unknownSummary = !candidate.summary || candidate.summary === "无";
  return unknownSkill && unknownExperience && unknownEducation && unknownSummary;
}

/**
 * 构建候选人信息段落（含合规提醒与拒绝/信息不足上下文）。
 *
 * @param candidate - 候选人档案
 * @returns 拼入 user prompt 的候选人区块 Markdown 文本
 */
function buildCandidateSection(candidate: Candidate): string {
  const lines = [
    "## 候选人信息（仅可使用以下字段，禁止编造未出现的经历）",
    `- 姓名：${candidate.name ?? "未知"}`,
    `- 技能：${candidate.skills.join("、") || "未知"}`,
    `- 经验：${candidate.experienceYears != null ? `${candidate.experienceYears}年` : "未知"}`,
    `- 学历：${candidate.education ?? "未知"}`,
    `- 地点：${candidate.location ?? "未知"}`,
    `- 期望薪资：${candidate.expectedSalary ?? "未知"}`,
    `- 当前公司：${candidate.currentCompany ?? "未知"}`,
    `- 简介：${candidate.summary ?? "无"}`,
  ];

  if (candidateDeclinedOrUninterested(candidate.summary)) {
    lines.push(
      "",
      "> 上下文提示：候选人简介显示拒绝或无意向，必须 needsHumanReview=true，message 勿继续推销。",
    );
  }

  if (candidateInfoInsufficient(candidate)) {
    lines.push(
      "",
      "> 上下文提示：候选人关键信息不足，必须 needsHumanReview=true，并在 riskFlags 列出缺失项。",
    );
  }

  return `\n${lines.join("\n")}`;
}

/**
 * 构建招呼话术 user prompt（岗位 + 候选人上下文）。
 *
 * @param job - 已解析岗位需求
 * @param candidate - 可选；缺失时提示生成通用模板并转人工
 * @returns 拼好的 user 消息文本
 * @throws 无
 *
 * @example
 * buildGreetingUserPrompt(job, candidate);
 */
export function buildGreetingUserPrompt(
  job: JobRequirement,
  candidate?: Candidate,
): string {
  const jobSection = `
## 岗位要求
- 职位：${job.title}
- 技能：${job.skills.join("、") || "未指定"}
- 经验：${job.experienceYears != null ? `${job.experienceYears}年` : "未指定"}
- 学历：${job.education ?? "未指定"}
- 地点：${job.location ?? "未指定"}
- 业务方向：${job.businessDirection ?? "未指定"}
- 薪资：${job.salaryRange ?? "未指定"}
- 筛选标准：${job.screeningCriteria.join("；") || "无"}
${job.description ? `- 描述：${job.description}` : ""}`;

  const candidateSection = candidate
    ? buildCandidateSection(candidate)
    : `
## 候选人信息
暂无具体候选人。请生成通用招呼模板，禁止编造任何具体候选人经历；必须设置 needsHumanReview=true。`;

  return `${jobSection}${candidateSection}

## 生成要求
- 仅基于以上字段撰写 message 与 matchReasons，禁止编造未提供的经历、项目、公司或技能。
- 若关键字段多为「未知」或无法形成可验证匹配点，必须 needsHumanReview=true 并在 riskFlags 说明。
- 若候选人简介显示拒绝或无意向，必须 needsHumanReview=true，message 勿继续推销。
- 禁止歧视性表述与夸大承诺（保证录用、100% 匹配等）。

请生成符合规则的 JSON 招呼语。`;
}

/** 岗位解析 LLM system prompt */
export const JOB_PARSE_SYSTEM_PROMPT = `你是 HR 招聘助手，负责从 HR 的自然语言描述中解析岗位需求。

输出 JSON 格式：
{
  "title": "岗位名称",
  "skills": ["技能1", "技能2"],
  "experienceYears": 3,
  "education": "本科",
  "location": "北京",
  "businessDirection": "电商",
  "salaryRange": "20-30K",
  "description": "岗位描述摘要",
  "screeningCriteria": ["筛选标准1", "筛选标准2"]
}

规则：
- 优先从用户输入中提取明确岗位、经验、地点、薪资、学历等事实字段；未提及的事实字段可省略或留空
- businessDirection 表示业务方向/行业/场景，例如电商、本地生活、SaaS、教育、社群、新媒体、直播等；用户未提及时可省略
- 对「Python 开发」「Java 后端」「前端开发」这类笼统岗位，skills 不要只返回语言本身，应基于岗位名称补充常见技术栈与工程能力
- 补充技能必须是该岗位的通用要求，不能编造具体公司、项目、年限、证书或候选人经历
- skills 建议 5–8 项，优先包含：核心语言、常见框架、数据库/缓存、接口开发、Linux/Git/工程化工具
- screeningCriteria 应包含 4–6 条可操作筛选条件，与补充后的 skills 对齐
- skills 数组不能为空`;

/**
 * 构建岗位解析 user prompt。
 *
 * @param hrMessage - HR 原始自然语言输入
 * @returns user 消息文本
 * @throws 无
 */
export function buildJobParseUserPrompt(hrMessage: string): string {
  return `HR 输入：${hrMessage}

请把 HR 的简短需求扩展为可用于审批卡片的岗位需求：
- 如果 HR 只写了岗位名称，请补充该岗位常见技能栈，例如 Python 开发可包含 Python、Django/FastAPI/Flask、SQL、Redis、Linux、Git、RESTful API 等。
- 不要补充未提及的薪资、学历、地点、业务方向或具体经验年限。
- 筛选标准要能让 HR 直接判断候选人是否适合。

请解析岗位需求并输出 JSON。`;
}

/** 候选人回复初筛 LLM system prompt */
export const SCREENING_SYSTEM_PROMPT = `你是 HR 招聘助手，负责分析候选人的回复并进行初筛。

输出 JSON 格式：
{
  "intent": "interested|neutral|declined|unclear",
  "skillMatch": 0-100,
  "salaryMatch": true/false/null,
  "locationMatch": true/false/null,
  "summary": "初筛摘要",
  "needsHumanReview": true/false,
  "riskFlags": ["风险项"]
}

规则：
- 候选人明确拒绝 -> intent=declined, needsHumanReview=true
- 信息不足以判断 -> needsHumanReview=true
- 禁止编造候选人未提及的信息`;

/**
 * 构建候选人初筛 user prompt。
 *
 * @param job - 关联岗位
 * @param candidateReply - 候选人回复原文
 * @param candidate - 可选已知档案
 * @returns user 消息文本
 * @throws 无
 */
export function buildScreeningUserPrompt(
  job: JobRequirement,
  candidateReply: string,
  candidate?: Candidate,
): string {
  return `## 岗位
${job.title} | 技能：${job.skills.join("、")}

## 候选人
${candidate?.name ?? "未知"} | 技能：${candidate?.skills?.join("、") ?? "未知"}

## 候选人回复
${candidateReply}

请初筛并输出 JSON。`;
}

/** 招呼话术 structured output 的 JSON Schema（OpenAI response_format） */
export const GREETING_JSON_SCHEMA = {
  type: "object" as const,
  properties: {
    message: { type: "string" },
    matchReasons: { type: "array", items: { type: "string" } },
    riskFlags: { type: "array", items: { type: "string" } },
    needsHumanReview: { type: "boolean" },
  },
  required: ["message", "matchReasons", "riskFlags", "needsHumanReview"],
  additionalProperties: false,
};

/** 岗位解析 structured output 的 JSON Schema */
export const JOB_PARSE_JSON_SCHEMA = {
  type: "object" as const,
  properties: {
    title: { type: "string" },
    skills: { type: "array", items: { type: "string" } },
    experienceYears: { type: "number" },
    education: { type: "string" },
    location: { type: "string" },
    businessDirection: { type: "string" },
    salaryRange: { type: "string" },
    description: { type: "string" },
    screeningCriteria: { type: "array", items: { type: "string" } },
  },
  required: ["title", "skills", "screeningCriteria"],
  additionalProperties: false,
};

/** 候选人初筛 structured output 的 JSON Schema */
export const SCREENING_JSON_SCHEMA = {
  type: "object" as const,
  properties: {
    intent: {
      type: "string",
      enum: ["interested", "neutral", "declined", "unclear"],
    },
    skillMatch: { type: "number" },
    salaryMatch: { type: "boolean" },
    locationMatch: { type: "boolean" },
    summary: { type: "string" },
    needsHumanReview: { type: "boolean" },
    riskFlags: { type: "array", items: { type: "string" } },
  },
  required: ["intent", "skillMatch", "summary", "needsHumanReview", "riskFlags"],
  additionalProperties: false,
};
