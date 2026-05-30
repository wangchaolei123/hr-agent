import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildServer, type AppContext } from "./server.js";
import type { Env } from "./config.js";
import { L2Agent, type StructuredChatClient } from "./agent/l2-agent.js";
import { ApprovalStore } from "./sessions/approval-store.js";
import { LarkClient, type LarkMessageSender } from "./lark/client.js";
import { MockOpenClawSidecar } from "./sidecar/openclaw-sidecar.js";
import { TaskRunner } from "./agent/task-runner.js";
import { RequirementDraftStore } from "./sessions/requirement-draft-store.js";
import { ScreeningStore } from "./sessions/screening-store.js";
import { TaskQueue } from "@hr-agent/queue";
import {
  MockBrowserExecutor,
  type MockBrowserExecutorOptions,
} from "@hr-agent/executor";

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
  LARK_CONNECTION_MODE: "webhook",
};

let cleanup: (() => void)[] = [];

afterEach(() => {
  for (const run of cleanup.splice(0)) run();
});

interface TestContextOptions {
  responses?: Record<string, unknown>[];
  rateLimitPerMinute?: number;
  executorOptions?: Omit<MockBrowserExecutorOptions, "snapshotDir">;
}

function createTestContext(options: TestContextOptions = {}) {
  const tmpDir = mkdtempSync(join(tmpdir(), "hr-agent-server-test-"));
  const queue = new TaskQueue({
    dbPath: join(tmpDir, "test.db"),
    rateLimitPerMinute: options.rateLimitPerMinute,
  });
  const sent: Parameters<LarkMessageSender["sendMessage"]>[0][] = [];
  const lark = new LarkClient(baseEnv, {
    async sendMessage(input) {
      sent.push(input);
    },
  });

  const ctx: AppContext = {
    env: baseEnv,
    agent: new L2Agent(new FakeStructuredClient(options.responses ?? [])),
    queue,
    taskRunner: new TaskRunner(
      queue,
      new MockBrowserExecutor({
        snapshotDir: join(tmpDir, "snapshots"),
        ...options.executorOptions,
      }),
    ),
    approvalStore: new ApprovalStore(),
    requirementDraftStore: new RequirementDraftStore(),
    screeningStore: new ScreeningStore(),
    lark,
    sidecar: new MockOpenClawSidecar(false),
  };

  cleanup.push(() => {
    queue.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  return { ctx, sent };
}

function getSentText(
  input: Parameters<LarkMessageSender["sendMessage"]>[0] | undefined,
): string {
  if (!input) return "";
  return (JSON.parse(input.content) as { text?: string }).text ?? "";
}

async function waitFor(assertion: () => void): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < 20; i += 1) {
    try {
      assertion();
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

describe("buildServer Lark webhook", () => {
  it("handles URL verification with token validation", async () => {
    const { ctx } = createTestContext();
    const app = await buildServer(ctx);

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        type: "url_verification",
        token: "secret",
        challenge: "challenge-code",
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { challenge: "challenge-code" });
    await app.close();
  });

  it("rejects invalid Lark tokens", async () => {
    const { ctx } = createTestContext();
    const app = await buildServer(ctx);

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        header: { event_type: "im.message.receive_v1", token: "bad-token" },
        event: {
          message: {
            message_type: "text",
            content: JSON.stringify({ text: "帮我找 Java 开发" }),
          },
        },
      },
    });

    assert.equal(response.statusCode, 401);
    await app.close();
  });

  it("responds quickly to text messages and sends approval cards in background", async () => {
    const { ctx, sent } = createTestContext({
      responses: [
        {
          title: "Java 开发",
          skills: ["Java", "Spring"],
          experienceYears: 3,
          screeningCriteria: ["3年以上 Java 经验"],
        },
        {
          message: "您好，我们有一个 Java 岗位想和您沟通。",
          matchReasons: ["Java 经验"],
          riskFlags: [],
          needsHumanReview: false,
        },
      ],
    });
    const app = await buildServer(ctx);

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        header: { event_type: "im.message.receive_v1", token: "secret" },
        event: {
          sender: { sender_id: { open_id: "ou_hr" } },
          message: {
            message_type: "text",
            content: JSON.stringify({ text: "帮我找 Java 开发，3年以上" }),
          },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { ok: true });

    await waitFor(() => {
      assert.equal(sent.length, 1);
      assert.equal(sent[0]?.receiveId, "ou_hr");
      assert.equal(sent[0]?.msgType, "interactive");
    });
    await app.close();
  });

  it("asks for missing operation role details before sending approval cards", async () => {
    const { ctx, sent } = createTestContext({
      responses: [
        {
          title: "运营助理",
          skills: ["运营"],
          screeningCriteria: ["协助运营执行"],
        },
        {
          title: "运营助理",
          skills: ["活动运营", "数据整理", "用户沟通"],
          experienceYears: 1,
          location: "北京",
          businessDirection: "电商",
          screeningCriteria: ["1年以上运营相关经验", "了解电商业务流程"],
        },
        {
          message: "您好，我们正在招聘电商方向运营助理，想和您进一步沟通。",
          matchReasons: [],
          riskFlags: ["暂无具体候选人"],
          needsHumanReview: true,
        },
      ],
    });
    const app = await buildServer(ctx);

    const first = await app.inject({
      method: "POST",
      url: "/api/recruit",
      payload: { message: "帮我招聘一个运营助理", hrUserId: "ou_hr" },
    });

    assert.equal(first.statusCode, 200);
    assert.equal(first.json().status, "clarification_required");
    assert.deepEqual(first.json().missingFields, [
      "experienceYears",
      "location",
      "businessDirection",
    ]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.msgType, "text");
    assert.match(getSentText(sent[0]), /工作经验要求/);
    assert.match(getSentText(sent[0]), /base 地/);
    assert.match(getSentText(sent[0]), /业务方向/);

    const second = await app.inject({
      method: "POST",
      url: "/api/recruit",
      payload: { message: "1-3年，北京，电商运营方向", hrUserId: "ou_hr" },
    });

    assert.equal(second.statusCode, 200);
    assert.ok(second.json().sessionId);
    assert.equal(sent.length, 3);
    assert.match(getSentText(sent[1]), /汇总岗位需求/);
    assert.match(getSentText(sent[1]), /业务方向：电商/);
    assert.equal(sent[2]?.msgType, "interactive");
    assert.equal(ctx.requirementDraftStore.get("ou_hr"), undefined);
    await app.close();
  });

  it("executes approved tasks from /api/approve when a candidate exists", async () => {
    const { ctx, sent } = createTestContext({
      responses: [
        {
          title: "Java 开发",
          skills: ["Java", "Spring"],
          experienceYears: 3,
          screeningCriteria: ["3年以上 Java 经验"],
        },
        {
          message: "您好，看到您有 3 年 Java 经验，我们有一个 Java 岗位想和您沟通。",
          matchReasons: ["3 年 Java 经验"],
          riskFlags: [],
          needsHumanReview: false,
        },
      ],
    });
    const app = await buildServer(ctx);

    const recruit = await app.inject({
      method: "POST",
      url: "/api/recruit",
      payload: {
        message: "帮我找 Java 开发，3年以上",
        hrUserId: "ou_hr",
        candidate: {
          name: "张三",
          platform: "mock",
          platformUserId: "u-001",
          skills: ["Java"],
          experienceYears: 3,
        },
      },
    });

    const { sessionId } = recruit.json() as { sessionId: string };
    const approve = await app.inject({
      method: "POST",
      url: "/api/approve",
      payload: { sessionId, action: "confirm", hrUserId: "ou_hr" },
    });

    assert.equal(approve.statusCode, 200);
    assert.equal(approve.json().taskStatus, "done");

    const tasks = ctx.queue.listTasks({ status: "done" });
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]?.approvedBy, "ou_hr");
    assert.ok(tasks[0]?.snapshotPath);
    assert.equal(sent.length, 2);
    assert.equal(sent[0]?.msgType, "interactive");
    assert.match(getSentText(sent[1]), /已完成/);
    assert.match(getSentText(sent[1]), /张三/);
    await app.close();
  });

  it("executes approved tasks from card actions in background", async () => {
    const { ctx, sent } = createTestContext();
    const app = await buildServer(ctx);
    const session = ctx.approvalStore.create({
      hrUserId: "ou_hr",
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["3年以上 Java 经验"],
      },
      greeting: {
        message: "您好，我们有一个 Java 岗位想和您沟通。",
        matchReasons: ["Java 经验"],
        riskFlags: [],
        needsHumanReview: false,
      },
      candidate: {
        name: "李四",
        platform: "mock",
        platformUserId: "u-002",
        skills: ["Java"],
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        header: { event_type: "card.action.trigger", token: "secret" },
        event: {
          operator: { open_id: "ou_hr" },
          action: { value: { sessionId: session.id, action: "confirm" } },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().toast.type, "info");

    await waitFor(() => {
      assert.equal(sent.length, 1);
      assert.equal(sent[0]?.msgType, "text");
      assert.equal(ctx.approvalStore.get(session.id), undefined);
      assert.equal(ctx.queue.listTasks({ status: "done" }).length, 1);
      assert.match(getSentText(sent[0]), /已完成/);
    });
    await app.close();
  });

  it("skips mock execution when confirm lacks a candidate", async () => {
    const { ctx, sent } = createTestContext();
    const app = await buildServer(ctx);
    const session = ctx.approvalStore.create({
      hrUserId: "ou_hr",
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["3年以上 Java 经验"],
      },
      greeting: {
        message: "您好，我们有一个 Java 岗位想和您沟通。",
        matchReasons: ["Java 经验"],
        riskFlags: [],
        needsHumanReview: false,
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/approve",
      payload: { sessionId: session.id, action: "confirm", hrUserId: "ou_hr" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().task, "skipped_missing_candidate");
    assert.equal(ctx.queue.listTasks().length, 0);
    assert.equal(ctx.approvalStore.get(session.id), undefined);
    assert.match(getSentText(sent[0]), /缺少候选人信息/);
    await app.close();
  });

  it("reports mock executor failures to HR", async () => {
    const { ctx, sent } = createTestContext({
      executorOptions: { failureRate: 1 },
    });
    const app = await buildServer(ctx);
    const session = ctx.approvalStore.create({
      hrUserId: "ou_hr",
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["3年以上 Java 经验"],
      },
      greeting: {
        message: "您好，我们有一个 Java 岗位想和您沟通。",
        matchReasons: ["Java 经验"],
        riskFlags: [],
        needsHumanReview: false,
      },
      candidate: {
        name: "王五",
        platform: "mock",
        platformUserId: "u-003",
        skills: ["Java"],
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/approve",
      payload: { sessionId: session.id, action: "confirm", hrUserId: "ou_hr" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().taskStatus, "failed");
    const failed = ctx.queue.listTasks({ status: "failed" });
    assert.equal(failed.length, 1);
    assert.match(failed[0]?.failureReason ?? "", /模拟网络错误/);
    assert.match(getSentText(sent[0]), /未完成/);
    assert.match(getSentText(sent[0]), /模拟网络错误/);
    await app.close();
  });

  it("records rate-limited tasks and reports them to HR", async () => {
    const { ctx, sent } = createTestContext({ rateLimitPerMinute: 0 });
    const app = await buildServer(ctx);
    const session = ctx.approvalStore.create({
      hrUserId: "ou_hr",
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["3年以上 Java 经验"],
      },
      greeting: {
        message: "您好，我们有一个 Java 岗位想和您沟通。",
        matchReasons: ["Java 经验"],
        riskFlags: [],
        needsHumanReview: false,
      },
      candidate: {
        name: "赵六",
        platform: "mock",
        platformUserId: "u-004",
        skills: ["Java"],
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/approve",
      payload: { sessionId: session.id, action: "confirm", hrUserId: "ou_hr" },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().taskStatus, "failed");
    assert.equal(ctx.queue.listTasks({ status: "failed" }).length, 1);
    assert.ok(
      ctx.queue
        .listAuditLogs()
        .some((log) => log.action === "task_rate_limited"),
    );
    assert.match(getSentText(sent[0]), /已达每分钟上限/);
    await app.close();
  });

  it("returns a warning toast for unsupported card actions", async () => {
    const { ctx } = createTestContext();
    const app = await buildServer(ctx);

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        header: { event_type: "card.action.trigger", token: "secret" },
        event: {
          action: { value: { sessionId: "session-001", action: "unknown_action" } },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().toast.type, "warning");
    await app.close();
  });

  it("screens candidate reply via /api/screen and sends screening card", async () => {
    const { ctx, sent } = createTestContext({
      responses: [
        {
          intent: "interested",
          skillMatch: 85,
          summary: "候选人有兴趣，技能匹配良好",
          needsHumanReview: false,
          riskFlags: [],
        },
      ],
    });
    const app = await buildServer(ctx);

    const response = await app.inject({
      method: "POST",
      url: "/api/screen",
      payload: {
        jobRequirement: {
          title: "Java 开发",
          skills: ["Java"],
          screeningCriteria: ["3年以上 Java 经验"],
        },
        candidateReply: "我对这个岗位很感兴趣，可以聊聊。",
        candidate: {
          name: "张三",
          platform: "mock",
          platformUserId: "u-screen-001",
          skills: ["Java"],
        },
        hrUserId: "ou_hr",
      },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json() as {
      screeningSessionId: string;
      screening: { intent: string; needsHumanReview: boolean };
    };
    assert.ok(body.screeningSessionId);
    assert.equal(body.screening.intent, "interested");
    assert.equal(body.screening.needsHumanReview, false);
    assert.ok(ctx.screeningStore.get(body.screeningSessionId));
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.msgType, "interactive");
    assert.ok(
      ctx.queue
        .listAuditLogs()
        .some((log) => log.action === "screening_completed"),
    );
    await app.close();
  });

  it("forces needsHumanReview when screening intent is declined", async () => {
    const { ctx } = createTestContext({
      responses: [
        {
          intent: "declined",
          skillMatch: 80,
          summary: "候选人拒绝",
          needsHumanReview: false,
          riskFlags: [],
        },
      ],
    });
    const app = await buildServer(ctx);

    const response = await app.inject({
      method: "POST",
      url: "/api/screen",
      payload: {
        jobRequirement: {
          title: "Java 开发",
          skills: ["Java"],
          screeningCriteria: ["Java"],
        },
        candidateReply: "暂不考虑新机会",
        candidate: { name: "李四", platform: "mock", skills: ["Java"] },
        hrUserId: "ou_hr",
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().screening.needsHumanReview, true);
    await app.close();
  });

  it("creates request_resume task from screening card action with consent audit", async () => {
    const { ctx, sent } = createTestContext();
    const app = await buildServer(ctx);
    const session = ctx.screeningStore.create({
      hrUserId: "ou_hr",
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["Java"],
      },
      candidate: {
        name: "王五",
        platform: "mock",
        platformUserId: "u-screen-002",
        skills: ["Java"],
      },
      screening: {
        intent: "interested",
        skillMatch: 90,
        summary: "匹配良好",
        needsHumanReview: false,
        riskFlags: [],
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        header: { event_type: "card.action.trigger", token: "secret" },
        event: {
          operator: { open_id: "ou_hr" },
          action: { value: { sessionId: session.id, action: "request_resume" } },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().toast.type, "info");

    await waitFor(() => {
      assert.equal(ctx.screeningStore.get(session.id), undefined);
      const tasks = ctx.queue.listTasks({ status: "done" });
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0]?.type, "request_resume");
      assert.equal(tasks[0]?.payload?.consentConfirmed, true);
      assert.equal(tasks[0]?.payload?.consentAssertedBy, "ou_hr");
      assert.ok(
        ctx.queue
          .listAuditLogs()
          .some((log) => log.action === "resume_consent_asserted"),
      );
      assert.match(getSentText(sent[sent.length - 1]), /简历请求/);
    });
    await app.close();
  });

  it("skips candidate from screening card action", async () => {
    const { ctx, sent } = createTestContext();
    const app = await buildServer(ctx);
    const session = ctx.screeningStore.create({
      hrUserId: "ou_hr",
      jobRequirement: {
        title: "Go 开发",
        skills: ["Go"],
        screeningCriteria: ["Go"],
      },
      candidate: { name: "赵六", platform: "mock", skills: ["Go"] },
      screening: {
        intent: "neutral",
        skillMatch: 50,
        summary: "意向一般",
        needsHumanReview: true,
        riskFlags: [],
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/webhook/lark",
      payload: {
        header: { event_type: "card.action.trigger", token: "secret" },
        event: {
          operator: { open_id: "ou_hr" },
          action: { value: { sessionId: session.id, action: "skip_candidate" } },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().toast.type, "info");

    await waitFor(() => {
      assert.equal(ctx.screeningStore.get(session.id), undefined);
      assert.ok(
        ctx.queue
          .listAuditLogs()
          .some((log) => log.action === "candidate_skipped"),
      );
      assert.match(getSentText(sent[sent.length - 1]), /已跳过候选人/);
    });
    await app.close();
  });
});
