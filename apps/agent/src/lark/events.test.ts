import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AppContext } from "../app-context.js";
import type { Env } from "../config.js";
import { L2Agent, type StructuredChatClient } from "../agent/l2-agent.js";
import { ApprovalStore } from "../sessions/approval-store.js";
import { RequirementDraftStore } from "../sessions/requirement-draft-store.js";
import { ScreeningStore } from "../sessions/screening-store.js";
import { LarkClient } from "./client.js";
import {
  handleApprovalAction,
  handleWsCardAction,
  handleWsMessageReceive,
} from "./events.js";
import {
  MockOpenClawSidecar,
  type OpenClawSidecar,
  type SidecarNotification,
} from "../sidecar/openclaw-sidecar.js";
import { TaskRunner } from "../agent/task-runner.js";
import { TaskQueue } from "@hr-agent/queue";
import { MockBrowserExecutor } from "@hr-agent/executor";

class FakeStructuredClient implements StructuredChatClient {
  constructor(private responses: Record<string, unknown>[]) {}

  async chatStructured<T>(): Promise<T> {
    const next = this.responses.shift();
    if (!next) throw new Error("No fake response queued");
    return next as T;
  }
}

const baseEnv: Env = {
  OPENAI_BASE_URL: "https://api.openai.com/v1",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "test-model",
  LARK_VERIFICATION_TOKEN: "secret",
  AGENT_HOST: "0.0.0.0",
  AGENT_PORT: 3000,
  DATABASE_PATH: ":memory:",
  RATE_LIMIT_PER_MINUTE: 10,
  OPENCLAW_CHINA_ENABLED: false,
  OPENCLAW_CHINA_CHANNEL: "feishu",
  LARK_CONNECTION_MODE: "websocket",
};

/** 记录 sidecar 通知的测试替身，可配置启用与是否抛错 */
class RecordingSidecar implements OpenClawSidecar {
  notifications: SidecarNotification[] = [];

  constructor(
    private enabled: boolean,
    private failError?: Error,
  ) {}

  isEnabled(): boolean {
    return this.enabled;
  }

  async sendNotification(notification: SidecarNotification): Promise<void> {
    if (this.failError) throw this.failError;
    this.notifications.push(notification);
  }
}

function createTestContext(
  responses: Record<string, unknown>[] = [],
  sidecar: OpenClawSidecar = new MockOpenClawSidecar(false),
) {
  const tmpDir = mkdtempSync(join(tmpdir(), "hr-agent-events-test-"));
  const queue = new TaskQueue({ dbPath: join(tmpDir, "test.db") });
  const sent: { msgType: string }[] = [];
  const lark = new LarkClient(baseEnv, {
    async sendMessage(input) {
      sent.push({ msgType: input.msgType });
    },
  });

  const ctx: AppContext = {
    env: baseEnv,
    agent: new L2Agent(new FakeStructuredClient(responses)),
    queue,
    taskRunner: new TaskRunner(
      queue,
      new MockBrowserExecutor({ snapshotDir: join(tmpDir, "snapshots") }),
    ),
    approvalStore: new ApprovalStore(),
    requirementDraftStore: new RequirementDraftStore(),
    screeningStore: new ScreeningStore(),
    lark,
    sidecar,
  };

  return {
    ctx,
    sent,
    cleanup: () => {
      queue.close();
      rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

/** 构造一个带候选人的审批会话，便于触发 confirm → 任务 → sidecar 链路 */
function createSessionWithCandidate(ctx: AppContext) {
  return ctx.approvalStore.create({
    jobRequirement: {
      title: "Java 开发",
      skills: ["Java"],
      location: "北京",
      experienceYears: 3,
      screeningCriteria: ["Java"],
    },
    greeting: {
      message: "您好",
      matchReasons: ["匹配"],
      riskFlags: [],
      needsHumanReview: false,
    },
    candidate: { platform: "mock", name: "张三", skills: ["Java"] },
    hrUserId: "ou_hr",
  });
}

describe("Lark WS event handlers", () => {
  it("handles im.message.receive_v1 payload", async () => {
    const { ctx, sent, cleanup } = createTestContext([
      {
        title: "Java 开发",
        location: "北京",
        experienceYears: 3,
        screeningCriteria: ["Java"],
      },
      {
        message: "您好",
        matchReasons: ["匹配"],
        riskFlags: [],
        needsHumanReview: false,
      },
    ]);

    try {
      await handleWsMessageReceive(ctx, {
        sender: { sender_id: { open_id: "ou_hr" } },
        message: {
          message_type: "text",
          content: JSON.stringify({ text: "找 Java 开发" }),
        },
      });
      const logs = ctx.queue.listAuditLogs();
      assert.ok(logs.some((log) => log.action === "approval_created"));
      assert.equal(sent.length, 1);
      assert.equal(sent[0]?.msgType, "interactive");
    } finally {
      cleanup();
    }
  });

  it("returns toast for card.action.trigger payload", async () => {
    const { ctx, cleanup } = createTestContext();
    try {
      const session = ctx.approvalStore.create({
        jobRequirement: {
          title: "Java",
          skills: ["Java"],
          location: "北京",
          experienceYears: 3,
          screeningCriteria: ["Java"],
        },
        greeting: {
          message: "您好",
          matchReasons: [],
          riskFlags: [],
          needsHumanReview: false,
        },
        hrUserId: "ou_hr",
      });

      const result = handleWsCardAction(ctx, {
        operator: { open_id: "ou_hr" },
        action: { value: { sessionId: session.id, action: "confirm" } },
      });

      assert.equal(
        (result.toast as { content: string }).content,
        "已收到，正在处理",
      );

      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.ok(
        ctx.queue
          .listAuditLogs()
          .some((log) => log.action === "approval_confirmed"),
      );
    } finally {
      cleanup();
    }
  });

  it("returns toast for screening card action request_resume", async () => {
    const { ctx, cleanup } = createTestContext();
    try {
      const session = ctx.screeningStore.create({
        hrUserId: "ou_hr",
        jobRequirement: {
          title: "Python 开发",
          skills: ["Python"],
          screeningCriteria: ["Python"],
        },
        candidate: {
          name: "测试候选人",
          platform: "mock",
          platformUserId: "u-ws-screen",
          skills: ["Python"],
        },
        screening: {
          intent: "interested",
          skillMatch: 88,
          summary: "匹配良好",
          needsHumanReview: false,
          riskFlags: [],
        },
      });

      const result = handleWsCardAction(ctx, {
        operator: { open_id: "ou_hr" },
        action: { value: { sessionId: session.id, action: "request_resume" } },
      });

      assert.equal(
        (result.toast as { content: string }).content,
        "已收到，正在处理",
      );

      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(ctx.screeningStore.get(session.id), undefined);
      assert.ok(
        ctx.queue
          .listAuditLogs()
          .some((log) => log.action === "resume_consent_asserted"),
      );
      assert.equal(ctx.queue.listTasks({ status: "done" }).length, 1);
    } finally {
      cleanup();
    }
  });
});

describe("sidecar 通知接入", () => {
  it("confirm 有候选人时推送任务状态通知并记审计", async () => {
    const sidecar = new RecordingSidecar(true);
    const { ctx, cleanup } = createTestContext([], sidecar);
    try {
      const session = createSessionWithCandidate(ctx);
      await handleApprovalAction(ctx, session.id, "confirm", {
        hrUserId: "ou_hr",
      });

      assert.equal(sidecar.notifications.length, 1);
      assert.equal(sidecar.notifications[0]?.channel, "feishu");
      assert.equal(sidecar.notifications[0]?.recipientId, "ou_hr");
      assert.match(sidecar.notifications[0]?.title ?? "", /Java 开发/);
      assert.ok(
        ctx.queue
          .listAuditLogs()
          .some((log) => log.action === "sidecar_notified"),
      );
    } finally {
      cleanup();
    }
  });

  it("confirm 缺候选人时也推送通知", async () => {
    const sidecar = new RecordingSidecar(true);
    const { ctx, cleanup } = createTestContext([], sidecar);
    try {
      const session = ctx.approvalStore.create({
        jobRequirement: {
          title: "Go 开发",
          skills: ["Go"],
          screeningCriteria: ["Go"],
        },
        greeting: {
          message: "您好",
          matchReasons: ["匹配"],
          riskFlags: [],
          needsHumanReview: false,
        },
        hrUserId: "ou_hr",
      });

      await handleApprovalAction(ctx, session.id, "confirm", {
        hrUserId: "ou_hr",
      });

      assert.equal(sidecar.notifications.length, 1);
      assert.match(sidecar.notifications[0]?.content ?? "", /缺少候选人信息/);
    } finally {
      cleanup();
    }
  });

  it("disabled sidecar 不推送通知", async () => {
    const sidecar = new RecordingSidecar(false);
    const { ctx, cleanup } = createTestContext([], sidecar);
    try {
      const session = createSessionWithCandidate(ctx);
      await handleApprovalAction(ctx, session.id, "confirm", {
        hrUserId: "ou_hr",
      });
      assert.equal(sidecar.notifications.length, 0);
    } finally {
      cleanup();
    }
  });

  it("sidecar 抛错不阻塞主流程并记 sidecar_notify_failed", async () => {
    const sidecar = new RecordingSidecar(true, new Error("飞书发送失败"));
    const { ctx, sent, cleanup } = createTestContext([], sidecar);
    try {
      const session = createSessionWithCandidate(ctx);
      const result = await handleApprovalAction(ctx, session.id, "confirm", {
        hrUserId: "ou_hr",
      });

      assert.equal(result?.action, "confirmed");
      assert.ok(sent.length > 0);
      assert.ok(
        ctx.queue
          .listAuditLogs()
          .some((log) => log.action === "sidecar_notify_failed"),
      );
    } finally {
      cleanup();
    }
  });
});
