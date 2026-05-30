import { config } from "dotenv";
import { z } from "zod";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import type { FeishuChinaConfig } from "./sidecar/openclaw-sidecar.js";

/**
 * 加载 .env 文件：优先 monorepo 根目录，其次 apps/agent、当前工作目录。
 *
 * 用途：pnpm dev 在 apps/agent 下执行时，仍能读取项目根目录的 .env。
 *
 * @returns 无
 * @throws 无
 */
function loadEnvFiles(): void {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(moduleDir, "../../../.env"),
    resolve(moduleDir, "../.env"),
    resolve(process.cwd(), ".env"),
  ];

  for (const path of candidates) {
    if (existsSync(path)) {
      config({ path });
      return;
    }
  }

  config();
}

loadEnvFiles();

/** 环境变量 Zod 校验 schema，启动时一次性解析 */
const EnvSchema = z.object({
  OPENAI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
  LARK_APP_ID: z.string().optional(),
  LARK_APP_SECRET: z.string().optional(),
  LARK_VERIFICATION_TOKEN: z.string().optional(),
  LARK_ENCRYPT_KEY: z.string().optional(),
  /** webhook=HTTP 回调；websocket=长连接（无需 ngrok） */
  LARK_CONNECTION_MODE: z.enum(["webhook", "websocket"]).default("webhook"),
  AGENT_HOST: z.string().default("0.0.0.0"),
  AGENT_PORT: z.coerce.number().default(3000),
  DATABASE_PATH: z.string().default("./data/hr-agent.db"),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().default(10),
  OPENCLAW_CHINA_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .default("false"),
  /** sidecar 目标渠道，阶段4 首个落地为飞书 */
  OPENCLAW_CHINA_CHANNEL: z.enum(["feishu"]).default("feishu"),
  /** sidecar 渠道配置文件路径（JSON）；缺省时回退使用 LARK_APP_ID/SECRET */
  OPENCLAW_CHINA_CONFIG_PATH: z.string().optional(),
});

/** 应用运行时环境配置类型 */
export type Env = z.infer<typeof EnvSchema>;

/**
 * 加载并校验环境变量。
 *
 * 用途：服务启动时读取 .env 与 process.env，得到类型安全的配置对象。
 *
 * @returns 校验通过的 Env 对象，DATABASE_PATH 已转为绝对路径
 * @throws {Error} 必填项缺失或格式不合法时抛出
 *
 * @example
 * const env = loadConfig();
 * console.log(env.AGENT_PORT);
 */
export function loadConfig(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("环境变量校验失败:", parsed.error.format());
    throw new Error("Invalid environment configuration");
  }
  return {
    ...parsed.data,
    DATABASE_PATH: resolve(parsed.data.DATABASE_PATH),
  };
}

/**
 * 判断飞书应用凭证是否已配置。
 *
 * 用途：LarkClient 降级为 Mock 模式前的判断、长连接启动前校验。
 *
 * @param env - 应用环境配置
 * @returns 同时存在 LARK_APP_ID 与 LARK_APP_SECRET 时为 true
 * @throws 无
 *
 * @example
 * if (isLarkConfigured(env)) { /* 使用真实飞书 SDK *\/ }
 */
export function isLarkConfigured(env: Env): boolean {
  return Boolean(env.LARK_APP_ID && env.LARK_APP_SECRET);
}

/** openclaw-china 飞书渠道配置文件 Schema（OPENCLAW_CHINA_CONFIG_PATH 指向的 JSON） */
const OpenClawChinaFeishuConfigSchema = z.object({
  appId: z.string().min(1),
  appSecret: z.string().min(1),
  receiveIdType: z.enum(["open_id", "chat_id"]).optional(),
  sendMarkdownAsCard: z.boolean().optional(),
});

/**
 * 加载 openclaw-china 飞书渠道配置。
 *
 * 用途：createAppContext 决定使用真实 FeishuChinaSidecar 还是 Mock 时调用。
 * 优先读取 OPENCLAW_CHINA_CONFIG_PATH 指向的 JSON；缺省时回退使用 LARK_APP_ID/SECRET。
 *
 * @param env - 应用环境配置
 * @returns 已校验的飞书 sidecar 配置；未启用或凭证缺失时返回 null
 * @throws {Error} 指定了配置文件但内容不合法时
 *
 * @example
 * const cfg = loadOpenClawChinaConfig(env);
 * if (cfg) sidecar = new FeishuChinaSidecar(cfg);
 */
export function loadOpenClawChinaConfig(env: Env): FeishuChinaConfig | null {
  if (!env.OPENCLAW_CHINA_ENABLED) return null;

  if (env.OPENCLAW_CHINA_CONFIG_PATH) {
    const path = resolve(env.OPENCLAW_CHINA_CONFIG_PATH);
    if (!existsSync(path)) {
      throw new Error(`openclaw-china 配置文件不存在: ${path}`);
    }
    const raw = JSON.parse(readFileSync(path, "utf-8")) as unknown;
    const parsed = OpenClawChinaFeishuConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(
        `openclaw-china 配置文件校验失败: ${JSON.stringify(parsed.error.format())}`,
      );
    }
    return parsed.data;
  }

  if (env.LARK_APP_ID && env.LARK_APP_SECRET) {
    return { appId: env.LARK_APP_ID, appSecret: env.LARK_APP_SECRET };
  }

  return null;
}
