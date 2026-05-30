import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Env } from "./config.js";
import { loadConfig, loadOpenClawChinaConfig } from "./config.js";
import { OpenAIClient } from "./llm/openai-client.js";
import { L2Agent } from "./agent/l2-agent.js";
import { TaskRunner } from "./agent/task-runner.js";
import { ApprovalStore } from "./sessions/approval-store.js";
import { RequirementDraftStore } from "./sessions/requirement-draft-store.js";
import { ScreeningStore } from "./sessions/screening-store.js";
import { TaskQueue } from "@hr-agent/queue";
import { MockBrowserExecutor } from "@hr-agent/executor";
import { LarkClient } from "./lark/client.js";
import {
  FeishuChinaSidecar,
  MockOpenClawSidecar,
  type OpenClawSidecar,
} from "./sidecar/openclaw-sidecar.js";

/** 应用运行时上下文，聚合 L2、队列、飞书与 sidecar 依赖 */
export interface AppContext {
  env: Env;
  agent: L2Agent;
  queue: TaskQueue;
  taskRunner: TaskRunner;
  approvalStore: ApprovalStore;
  requirementDraftStore: RequirementDraftStore;
  screeningStore: ScreeningStore;
  lark: LarkClient;
  sidecar: OpenClawSidecar;
}

/**
 * 根据环境构造 sidecar：启用且配置就绪时返回真实飞书 sidecar，否则降级为 Mock。
 *
 * 用途：createAppContext 装配 sidecar 依赖；配置缺失时不阻断启动。
 *
 * @param env - 应用环境配置
 * @returns OpenClawSidecar 实例（真实或 Mock）
 * @throws {Error} 指定了 OPENCLAW_CHINA_CONFIG_PATH 但内容不合法时
 *
 * @example
 * const sidecar = createSidecar(env);
 */
export function createSidecar(env: Env): OpenClawSidecar {
  if (!env.OPENCLAW_CHINA_ENABLED) {
    return new MockOpenClawSidecar(false);
  }

  const feishuConfig = loadOpenClawChinaConfig(env);
  if (!feishuConfig) {
    console.warn(
      "[OpenClaw Sidecar] 已启用但缺少渠道配置（appId/appSecret），降级为 Mock。",
    );
    return new MockOpenClawSidecar(true);
  }

  return new FeishuChinaSidecar(feishuConfig);
}

/**
 * 创建应用上下文并初始化全部依赖。
 *
 * 用途：服务启动与测试前组装 L2Agent、TaskQueue、LarkClient 等单例。
 *
 * @returns 完整的 AppContext
 * @throws {Error} 环境变量校验失败
 *
 * @example
 * const ctx = createAppContext();
 * const app = await buildServer(ctx);
 */
export function createAppContext(): AppContext {
  const env = loadConfig();
  mkdirSync(dirname(env.DATABASE_PATH), { recursive: true });
  mkdirSync("./data/snapshots", { recursive: true });

  const llm = new OpenAIClient(env);
  const agent = new L2Agent(llm);
  const queue = new TaskQueue({
    dbPath: env.DATABASE_PATH,
    rateLimitPerMinute: env.RATE_LIMIT_PER_MINUTE,
  });
  const executor = new MockBrowserExecutor({ snapshotDir: "./data/snapshots" });
  const taskRunner = new TaskRunner(queue, executor);
  const approvalStore = new ApprovalStore();
  const requirementDraftStore = new RequirementDraftStore();
  const screeningStore = new ScreeningStore();
  const lark = new LarkClient(env);
  const sidecar = createSidecar(env);

  return {
    env,
    agent,
    queue,
    taskRunner,
    approvalStore,
    requirementDraftStore,
    screeningStore,
    lark,
    sidecar,
  };
}
