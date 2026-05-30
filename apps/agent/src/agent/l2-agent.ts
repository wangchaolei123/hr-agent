import {
  JobRequirementSchema,
  GreetingOutputSchema,
  ScreeningResultSchema,
  enforceGreetingCompliance,
  type JobRequirement,
  type Candidate,
  type GreetingOutput,
  type ScreeningResult,
} from "@hr-agent/shared";
import {
  JOB_PARSE_SYSTEM_PROMPT,
  GREETING_SYSTEM_PROMPT,
  SCREENING_SYSTEM_PROMPT,
  JOB_PARSE_JSON_SCHEMA,
  GREETING_JSON_SCHEMA,
  SCREENING_JSON_SCHEMA,
  buildJobParseUserPrompt,
  buildGreetingUserPrompt,
  buildScreeningUserPrompt,
} from "@hr-agent/prompts";

/** 结构化 LLM 对话消息 */
export interface StructuredChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** 结构化输出请求选项 */
export interface StructuredChatOptions {
  jsonSchema: Record<string, unknown>;
  schemaName: string;
}

/** 支持 chatStructured 的 LLM 客户端抽象，便于测试注入 mock */
export interface StructuredChatClient {
  chatStructured<T>(
    messages: StructuredChatMessage[],
    options: StructuredChatOptions,
  ): Promise<T>;
}

/**
 * L2 招聘主控 Agent。
 *
 * 用途：解析岗位、生成招呼话术、初筛候选人回复；不直接操作招聘平台页面。
 * 对外入口：parseJobRequirement / generateGreeting / screenCandidateReply。
 * 依赖：StructuredChatClient（通常为 OpenAIClient）、@hr-agent/prompts、@hr-agent/shared。
 */
export class L2Agent {
  /**
   * 创建 L2 Agent 实例。
   *
   * @param llm - 支持结构化 JSON 输出的 LLM 客户端
   */
  constructor(private llm: StructuredChatClient) {}

  /**
   * 从 HR 自然语言输入解析岗位需求。
   *
   * 用途：HR 发送「帮我找 Java 开发」等消息后的第一步处理。
   *
   * @param hrMessage - HR 原始输入文本，非空
   * @returns 经 zod 校验的 JobRequirement，含 rawInput 回写
   * @throws {Error} LLM 调用失败或 schema 校验不通过
   *
   * @example
   * const job = await agent.parseJobRequirement("帮我找 Java 开发，3年经验");
   */
  async parseJobRequirement(hrMessage: string): Promise<JobRequirement> {
    const raw = await this.llm.chatStructured<Record<string, unknown>>(
      [
        { role: "system", content: JOB_PARSE_SYSTEM_PROMPT },
        { role: "user", content: buildJobParseUserPrompt(hrMessage) },
      ],
      { jsonSchema: JOB_PARSE_JSON_SCHEMA, schemaName: "job_requirement" },
    );
    return enrichJobRequirement(
      JobRequirementSchema.parse({ ...raw, rawInput: hrMessage }),
    );
  }

  /**
   * 生成面向候选人的招呼话术（结构化输出）。
   *
   * 用途：岗位解析完成后，生成待 HR 审批的招呼草稿。
   *
   * @param job - 已解析的岗位需求
   * @param candidate - 可选，目标候选人信息；缺失时生成通用模板并强制转人工
   * @returns 经合规护栏处理的 GreetingOutput
   * @throws {Error} LLM 调用失败或 schema 校验不通过
   *
   * @example
   * const greeting = await agent.generateGreeting(job, candidate);
   */
  async generateGreeting(
    job: JobRequirement,
    candidate?: Candidate,
  ): Promise<GreetingOutput> {
    const raw = await this.llm.chatStructured<Record<string, unknown>>(
      [
        { role: "system", content: GREETING_SYSTEM_PROMPT },
        { role: "user", content: buildGreetingUserPrompt(job, candidate) },
      ],
      { jsonSchema: GREETING_JSON_SCHEMA, schemaName: "greeting_output" },
    );
    const parsed = GreetingOutputSchema.parse(raw);
    return enforceGreetingCompliance(parsed);
  }

  /**
   * 对候选人回复做意向与技能初筛。
   *
   * 用途：阶段5 — 候选人回复后评估是否推进、是否需人工介入。
   *
   * @param job - 关联岗位需求
   * @param candidateReply - 候选人回复原文
   * @param candidate - 可选，已知候选人档案
   * @returns 结构化初筛结果 ScreeningResult
   * @throws {Error} LLM 调用失败或 schema 校验不通过
   *
   * @example
   * const result = await agent.screenCandidateReply(job, "我对岗位感兴趣", candidate);
   */
  async screenCandidateReply(
    job: JobRequirement,
    candidateReply: string,
    candidate?: Candidate,
  ): Promise<ScreeningResult> {
    const raw = await this.llm.chatStructured<Record<string, unknown>>(
      [
        { role: "system", content: SCREENING_SYSTEM_PROMPT },
        {
          role: "user",
          content: buildScreeningUserPrompt(job, candidateReply, candidate),
        },
      ],
      { jsonSchema: SCREENING_JSON_SCHEMA, schemaName: "screening_result" },
    );
    return ScreeningResultSchema.parse(raw);
  }
}

/** 常见岗位技能补全规则 */
const ROLE_SKILL_PRESETS: ReadonlyArray<{
  patterns: readonly RegExp[];
  skills: readonly string[];
  screeningCriteria: readonly string[];
}> = [
  {
    patterns: [/python/i, /爬虫/, /数据开发/],
    skills: [
      "Python",
      "Django",
      "FastAPI",
      "Flask",
      "SQL",
      "Redis",
      "Linux",
      "Git",
      "RESTful API",
    ],
    screeningCriteria: [
      "熟悉 Python 编程语言",
      "掌握至少一种 Python Web 框架（Django/FastAPI/Flask）",
      "具备数据库 SQL 使用经验",
      "了解 Redis、Linux、Git 等常用后端开发工具",
    ],
  },
  {
    patterns: [/java/i],
    skills: [
      "Java",
      "Spring Boot",
      "MySQL",
      "Redis",
      "Maven",
      "Linux",
      "Git",
      "RESTful API",
    ],
    screeningCriteria: [
      "熟悉 Java 编程语言",
      "掌握 Spring Boot 或主流 Java 后端框架",
      "具备 MySQL/Redis 等常见中间件使用经验",
      "了解 Linux、Git 与接口开发实践",
    ],
  },
  {
    patterns: [/前端/, /frontend/i, /react/i, /vue/i],
    skills: [
      "JavaScript",
      "TypeScript",
      "React",
      "Vue",
      "HTML/CSS",
      "Vite/Webpack",
      "Git",
      "RESTful API",
    ],
    screeningCriteria: [
      "熟悉 JavaScript/TypeScript",
      "掌握 React 或 Vue 等主流前端框架",
      "具备 HTML/CSS 与工程化构建经验",
      "了解接口联调与 Git 协作流程",
    ],
  },
  {
    patterns: [/go\b/i, /golang/i, /go开发/i],
    skills: [
      "Go",
      "Gin",
      "gRPC",
      "MySQL",
      "Redis",
      "Linux",
      "Git",
      "Docker",
    ],
    screeningCriteria: [
      "熟悉 Go 编程语言",
      "掌握 Gin/gRPC 等常见服务开发方式",
      "具备 MySQL/Redis 使用经验",
      "了解 Linux、Docker 与 Git 协作流程",
    ],
  },
];

/**
 * 补全岗位解析结果中的通用技能栈。
 *
 * 用途：HR 输入很短（如“Python 开发”）时，LLM 可能只返回一个显式技能；这里基于岗位名称补齐常见技能，提升审批卡片可用性。
 *
 * @param job - 已经通过 zod 校验的岗位需求
 * @returns 补齐技能与筛选标准后的岗位需求
 * @throws 无
 *
 * @example
 * const enriched = enrichJobRequirement(parsedJob);
 */
export function enrichJobRequirement(job: JobRequirement): JobRequirement {
  const haystack = [
    job.title,
    job.rawInput,
    job.description,
    ...job.skills,
  ]
    .filter(Boolean)
    .join(" ");

  const preset = ROLE_SKILL_PRESETS.find((item) =>
    item.patterns.some((pattern) => pattern.test(haystack)),
  );
  if (!preset) return job;

  const skills = mergeUnique(job.skills, preset.skills).slice(0, 8);
  const screeningCriteria =
    job.screeningCriteria.length >= 3
      ? job.screeningCriteria
      : mergeUnique(job.screeningCriteria, preset.screeningCriteria).slice(0, 6);

  return { ...job, skills, screeningCriteria };
}

/**
 * 合并字符串数组并按小写去重。
 *
 * @param base - 原数组
 * @param additions - 待补充数组
 * @returns 合并后的新数组
 * @throws 无
 *
 * @example
 * mergeUnique(["Python"], ["python", "FastAPI"]);
 */
function mergeUnique(
  base: readonly string[],
  additions: readonly string[],
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of [...base, ...additions]) {
    const normalized = item.trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}
