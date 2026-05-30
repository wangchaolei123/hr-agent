import * as lark from "@larksuiteoapi/node-sdk";
import type { Env } from "../config.js";
import { isLarkConfigured } from "../config.js";
import type { AppContext } from "../app-context.js";
import { handleWsCardAction, handleWsMessageReceive } from "./events.js";

/** 长连接 WSClient 实例引用，便于测试与优雅关闭 */
let wsClient: lark.WSClient | undefined;

/**
 * 启动飞书长连接（WSClient），接收事件与卡片回调。
 *
 * 用途：LARK_CONNECTION_MODE=websocket 时替代 HTTP webhook；无需公网域名与 ngrok。
 * 依赖：@larksuiteoapi/node-sdk WSClient、EventDispatcher。
 *
 * @param ctx - 应用上下文
 * @returns 无
 * @throws {Error} 飞书凭证未配置或 WSClient 启动失败
 *
 * @example
 * await startLarkWsClient(ctx);
 */
export async function startLarkWsClient(ctx: AppContext): Promise<void> {
  const { env } = ctx;
  if (!isLarkConfigured(env)) {
    throw new Error("长连接模式需要配置 LARK_APP_ID 与 LARK_APP_SECRET");
  }

  const baseConfig = {
    appId: env.LARK_APP_ID!,
    appSecret: env.LARK_APP_SECRET!,
    appType: lark.AppType.SelfBuild,
    domain: lark.Domain.Feishu,
  };

  const eventDispatcher = new lark.EventDispatcher({
    encryptKey: env.LARK_ENCRYPT_KEY || undefined,
  }).register({
    "im.message.receive_v1": async (data: unknown) => {
      await handleWsMessageReceive(ctx, data);
    },
    "card.action.trigger": async (data: unknown) => {
      return handleWsCardAction(ctx, data);
    },
  });

  wsClient = new lark.WSClient({
    ...baseConfig,
    loggerLevel: lark.LoggerLevel.info,
  });

  await wsClient.start({ eventDispatcher });
  console.log("飞书长连接已建立（WSClient）");
}

/**
 * 停止飞书长连接客户端。
 *
 * 用途：进程退出前释放 WS 连接；测试 teardown 时调用。
 *
 * @returns 无
 * @throws 无
 */
export async function stopLarkWsClient(): Promise<void> {
  if (!wsClient) return;
  const closable = wsClient as lark.WSClient & { close?: () => Promise<void> };
  if (typeof closable.close === "function") {
    await closable.close();
  }
  wsClient = undefined;
}

/**
 * 判断当前环境是否配置为长连接模式。
 *
 * @param env - 应用环境配置
 * @returns LARK_CONNECTION_MODE 为 websocket 时为 true
 * @throws 无
 */
export function isLarkWsMode(env: Env): boolean {
  return env.LARK_CONNECTION_MODE === "websocket";
}
