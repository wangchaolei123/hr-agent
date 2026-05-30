import type { Env } from "../config.js";

/** OpenAI 兼容接口的聊天消息结构 */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** 结构化 JSON 输出请求的配置项 */
export interface StructuredOutputOptions {
  jsonSchema: Record<string, unknown>;
  schemaName: string;
}

/**
 * OpenAI 兼容 LLM 客户端。
 *
 * 用途：封装 chat/completions 调用，供 L2 Agent 做岗位解析、话术生成与初筛。
 * 依赖：环境变量 OPENAI_BASE_URL / OPENAI_API_KEY / OPENAI_MODEL。
 */
export class OpenAIClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private useJsonObjectFormat: boolean;

  /**
   * 初始化 OpenAI 兼容客户端。
   *
   * 用途：从环境配置读取 API 地址、密钥与模型名。
   *
   * @param env - 已校验的应用环境配置
   * @returns 无（构造函数）
   * @throws 无
   *
   * @example
   * const llm = new OpenAIClient(loadConfig());
   */
  constructor(env: Env) {
    this.baseUrl = env.OPENAI_BASE_URL.replace(/\/$/, "");
    this.apiKey = env.OPENAI_API_KEY;
    this.model = env.OPENAI_MODEL;
    this.useJsonObjectFormat =
      /deepseek/i.test(this.baseUrl) || /deepseek/i.test(this.model);
  }

  /**
   * 发送普通聊天补全请求。
   *
   * 用途：需要自由文本回复时调用（非结构化场景）。
   *
   * @param messages - 对话消息列表，含 system/user/assistant 角色
   * @returns 模型返回的首条 assistant 文本内容
   * @throws {Error} HTTP 非 2xx 或 API 返回错误
   *
   * @example
   * const text = await llm.chat([{ role: "user", content: "你好" }]);
   */
  async chat(messages: ChatMessage[]): Promise<string> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: 0.3,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`OpenAI API error ${response.status}: ${text}`);
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices[0]?.message?.content ?? "";
  }

  /**
   * 发送结构化 JSON 输出请求。
   *
   * 用途：岗位解析、话术生成、初筛等需严格 schema 的场景。
   *
   * @param messages - 对话消息列表
   * @param options - JSON Schema 与 schema 名称，用于 response_format
   * @returns 解析后的 JSON 对象，类型由调用方泛型指定
   * @throws {Error} HTTP 非 2xx、API 错误或 JSON 解析失败
   *
   * @example
   * const job = await llm.chatStructured(messages, {
   *   jsonSchema: JOB_PARSE_JSON_SCHEMA,
   *   schemaName: "job_requirement",
   * });
   */
  async chatStructured<T>(
    messages: ChatMessage[],
    options: StructuredOutputOptions,
  ): Promise<T> {
    const requestMessages = this.useJsonObjectFormat
      ? withJsonObjectInstruction(messages, options)
      : messages;

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: requestMessages,
        temperature: 0.2,
        response_format: this.buildStructuredResponseFormat(options),
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      if (!this.useJsonObjectFormat && shouldRetryWithJsonObject(text)) {
        return this.chatStructuredWithJsonObject<T>(messages, options);
      }
      throw new Error(`OpenAI API error ${response.status}: ${text}`);
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    const content = data.choices[0]?.message?.content ?? "{}";
    return JSON.parse(content) as T;
  }

  /**
   * 使用兼容性更广的 json_object 格式重试结构化输出。
   *
   * 用途：兼容 DeepSeek 等暂不支持 OpenAI json_schema 的网关。
   *
   * @param messages - 原始对话消息
   * @param options - JSON Schema 与 schema 名称
   * @returns 解析后的 JSON 对象
   * @throws {Error} HTTP 非 2xx、API 错误或 JSON 解析失败
   */
  private async chatStructuredWithJsonObject<T>(
    messages: ChatMessage[],
    options: StructuredOutputOptions,
  ): Promise<T> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: withJsonObjectInstruction(messages, options),
        temperature: 0.2,
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`OpenAI API error ${response.status}: ${text}`);
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    const content = data.choices[0]?.message?.content ?? "{}";
    return JSON.parse(content) as T;
  }

  /**
   * 构建当前网关支持的结构化输出格式。
   *
   * @param options - JSON Schema 与 schema 名称
   * @returns OpenAI 兼容 response_format
   * @throws 无
   */
  private buildStructuredResponseFormat(options: StructuredOutputOptions) {
    if (this.useJsonObjectFormat) {
      return { type: "json_object" };
    }

    return {
      type: "json_schema",
      json_schema: {
        name: options.schemaName,
        strict: true,
        schema: options.jsonSchema,
      },
    };
  }
}

/**
 * 为 json_object 模式追加 schema 提示。
 *
 * 用途：当网关不支持严格 json_schema 时，仍尽量让模型按同一结构输出。
 *
 * @param messages - 原始消息
 * @param options - JSON Schema 与 schema 名称
 * @returns 追加了 JSON 输出要求的消息副本
 * @throws 无
 */
function withJsonObjectInstruction(
  messages: ChatMessage[],
  options: StructuredOutputOptions,
): ChatMessage[] {
  const schemaText = JSON.stringify(options.jsonSchema);
  return [
    ...messages,
    {
      role: "user",
      content: `请只输出合法 JSON 对象，不要使用 Markdown。JSON 必须符合 ${options.schemaName} schema：${schemaText}`,
    },
  ];
}

/**
 * 判断错误是否表示当前网关不支持 json_schema。
 *
 * @param text - API 错误响应文本
 * @returns 可切换到 json_object 重试时为 true
 * @throws 无
 */
function shouldRetryWithJsonObject(text: string): boolean {
  return /response_format/i.test(text) && /json_schema|unavailable|unsupported/i.test(text);
}
