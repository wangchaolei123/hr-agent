import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LarkClient, type LarkMessageSender } from "./client.js";
import type { Env } from "../config.js";

const env: Env = {
  OPENAI_BASE_URL: "https://api.openai.com/v1",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "test-model",
  AGENT_HOST: "0.0.0.0",
  AGENT_PORT: 3000,
  DATABASE_PATH: ":memory:",
  RATE_LIMIT_PER_MINUTE: 10,
  OPENCLAW_CHINA_ENABLED: false,
  OPENCLAW_CHINA_CHANNEL: "feishu",
  LARK_CONNECTION_MODE: "webhook",
};

describe("LarkClient", () => {
  it("sends approval cards through an injected sender", async () => {
    const sent: Parameters<LarkMessageSender["sendMessage"]>[0][] = [];
    const lark = new LarkClient(env, {
      async sendMessage(input) {
        sent.push(input);
      },
    });

    await lark.sendApprovalCard("ou_hr", {
      id: "session-001",
      hrUserId: "ou_hr",
      createdAt: "2026-05-30T00:00:00.000Z",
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

    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.receiveId, "ou_hr");
    assert.equal(sent[0]?.msgType, "interactive");

    const card = JSON.parse(sent[0]!.content) as {
      elements: Array<{ tag: string; actions?: Array<{ value?: unknown }> }>;
    };
    const actionBlock = card.elements.find((item) => item.tag === "action");
    const actions = actionBlock?.actions ?? [];
    assert.deepEqual(
      actions.map((action) => action.value),
      [
        { action: "confirm", sessionId: "session-001" },
        { action: "modify", sessionId: "session-001" },
        { action: "cancel", sessionId: "session-001" },
      ],
    );
  });
});
