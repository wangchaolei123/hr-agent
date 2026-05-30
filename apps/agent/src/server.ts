import Fastify from "fastify";
import type { AppContext } from "./app-context.js";
import {
  ApprovalActionSchema,
  LarkEncryptedCallbackSchema,
  LarkEventHeaderSchema,
  LarkUrlVerificationSchema,
  type Candidate,
  type JobRequirement,
} from "@hr-agent/shared";
import {
  handleApprovalAction,
  handleCandidateScreening,
  handleHrMessage,
  handleWebhookCardAction,
  handleWebhookMessageReceive,
} from "./lark/events.js";

export type { AppContext } from "./app-context.js";
export { createAppContext } from "./app-context.js";

/**
 * 构建 Fastify HTTP 服务并注册路由。
 *
 * 用途：暴露飞书 webhook、本地调试 API、任务与审计查询端点。
 *
 * @param ctx - 应用上下文
 * @returns 已注册路由的 Fastify 实例（未 listen）
 * @throws 无
 *
 * @example
 * const app = await buildServer(ctx);
 * await app.listen({ port: 3000 });
 */
export async function buildServer(ctx: AppContext) {
  const app = Fastify({ logger: true });
  /** 飞书事件 webhook（LARK_CONNECTION_MODE=webhook 时使用） */
  app.post("/webhook/lark", async (request, reply) => {
    const body = request.body as unknown;

    if (LarkEncryptedCallbackSchema.safeParse(body).success) {
      ctx.queue.writeAuditLog({
        actor: "lark",
        action: "encrypted_callback_rejected",
        resourceType: "webhook",
        resourceId: "lark",
        details: { reason: "阶段1仅支持未加密 HTTP 回调" },
      });
      return reply.code(400).send({
        error: "encrypted_callback_unsupported",
        message: "阶段1仅支持未加密 HTTP 回调，请在飞书后台关闭回调加密或后续补充解密支持。",
      });
    }

    const verification = LarkUrlVerificationSchema.safeParse(body);
    if (verification.success) {
      if (!isValidLarkToken(ctx, verification.data.token)) {
        return reply.code(401).send({ error: "invalid_lark_token" });
      }
      return { challenge: verification.data.challenge };
    }

    const header = getLarkHeader(body);
    if (!header) return reply.code(200).send({ ok: true });
    if (!isValidLarkToken(ctx, header.token)) {
      return reply.code(401).send({ error: "invalid_lark_token" });
    }

    switch (header.event_type) {
      case "im.message.receive_v1": {
        const error = handleWebhookMessageReceive(ctx, body);
        if (error) return reply.code(400).send(error);
        return reply.code(200).send({ ok: true });
      }

      case "card.action.trigger":
        return handleWebhookCardAction(ctx, body);

      default:
        return reply.code(200).send({ ok: true });
    }
  });

  /** 本地调试 API：模拟 HR 发消息 */
  app.post<{ Body: { message: string; hrUserId?: string; candidate?: Candidate } }>(
    "/api/recruit",
    async (request) => {
      const { message, hrUserId = "dev-hr", candidate } = request.body;
      const result = await handleHrMessage(ctx, hrUserId, message, candidate);
      return result;
    },
  );

  /** 审批回调 API */
  app.post<{ Body: { sessionId: string; action: string; hrUserId?: string } }>(
    "/api/approve",
    async (request) => {
      const { sessionId, action, hrUserId = "dev-hr" } = request.body;
      const parsed = ApprovalActionSchema.safeParse(action);
      if (!parsed.success) return { error: `未知操作: ${action}` };
      return handleApprovalAction(ctx, sessionId, parsed.data, { hrUserId });
    },
  );

  /** 候选人回复初筛 API（阶段5 mock 入口） */
  app.post<{
    Body: {
      jobRequirement: JobRequirement;
      candidateReply: string;
      candidate: Candidate;
      hrUserId?: string;
    };
  }>("/api/screen", async (request) => {
    const { jobRequirement, candidateReply, candidate, hrUserId = "dev-hr" } =
      request.body;
    return handleCandidateScreening(ctx, {
      jobRequirement,
      candidateReply,
      candidate,
      hrUserId,
    });
  });

  /** 任务列表 */
  app.get("/api/tasks", async (request) => {
    const query = request.query as { status?: string; limit?: string };
    const tasks = ctx.queue.listTasks({
      status: query.status as "pending" | undefined,
      limit: query.limit ? parseInt(query.limit, 10) : 50,
    });
    return { tasks };
  });

  /** 审计日志 */
  app.get("/api/audit", async () => {
    return { logs: ctx.queue.listAuditLogs() };
  });

  return app;
}

/**
 * 从飞书回调 body 提取并校验 header。
 *
 * @param body - webhook 原始 JSON
 * @returns 校验通过的 header；无法解析时 null
 * @throws 无
 */
function getLarkHeader(body: unknown) {
  const record = toRecord(body);
  if (!record) return null;
  const parsed = LarkEventHeaderSchema.safeParse(record.header);
  return parsed.success ? parsed.data : null;
}

/**
 * 校验飞书回调 token（若配置了 LARK_VERIFICATION_TOKEN）。
 *
 * @param ctx - 应用上下文
 * @param token - 回调中的 token 字段
 * @returns 未配置 verification token 或 token 匹配时为 true
 * @throws 无
 */
function isValidLarkToken(ctx: AppContext, token: string | undefined): boolean {
  if (!ctx.env.LARK_VERIFICATION_TOKEN) return true;
  return token === ctx.env.LARK_VERIFICATION_TOKEN;
}

/**
 * 将 unknown 安全收窄为 plain object。
 *
 * @param value - 任意值
 * @returns 非 null 非数组的对象；否则 null
 * @throws 无
 */
function toRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
