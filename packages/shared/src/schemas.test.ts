import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GreetingOutputSchema,
  JobRequirementSchema,
  LarkApprovalActionValueSchema,
  LarkCardActionCallbackSchema,
  LarkMessageReceiveCallbackSchema,
  LarkScreeningActionValueSchema,
  TaskStatusSchema,
} from "./schemas.js";

describe("JobRequirementSchema", () => {
  it("parses valid job requirement", () => {
    const result = JobRequirementSchema.parse({
      title: "Java 开发",
      skills: ["Java", "Spring"],
      experienceYears: 3,
      businessDirection: "电商",
    });
    assert.equal(result.title, "Java 开发");
    assert.deepEqual(result.skills, ["Java", "Spring"]);
    assert.equal(result.businessDirection, "电商");
  });
});

describe("GreetingOutputSchema", () => {
  it("requires needsHumanReview field", () => {
    const result = GreetingOutputSchema.parse({
      message: "您好，看到您的 Java 经验...",
      matchReasons: ["3年 Java 经验"],
      riskFlags: [],
      needsHumanReview: false,
    });
    assert.equal(result.needsHumanReview, false);
  });
});

describe("TaskStatusSchema", () => {
  it("accepts all valid statuses", () => {
    for (const status of [
      "pending",
      "approved",
      "running",
      "done",
      "failed",
      "cancelled",
    ]) {
      assert.equal(TaskStatusSchema.parse(status), status);
    }
  });
});

describe("Lark schemas", () => {
  it("parses supported approval action values", () => {
    const value = LarkApprovalActionValueSchema.parse({
      sessionId: "session-001",
      action: "confirm",
    });
    assert.equal(value.action, "confirm");
  });

  it("rejects unsupported approval action values", () => {
    assert.throws(() =>
      LarkApprovalActionValueSchema.parse({
        sessionId: "session-001",
        action: "request_resume",
      }),
    );
  });

  it("parses supported screening action values", () => {
    for (const action of ["request_resume", "skip_candidate"] as const) {
      const value = LarkScreeningActionValueSchema.parse({
        sessionId: "screen-001",
        action,
      });
      assert.equal(value.action, action);
    }
  });

  it("rejects unsupported screening action values", () => {
    assert.throws(() =>
      LarkScreeningActionValueSchema.parse({
        sessionId: "screen-001",
        action: "confirm",
      }),
    );
  });

  it("parses Feishu message receive callbacks by header event type", () => {
    const callback = LarkMessageReceiveCallbackSchema.parse({
      header: { event_type: "im.message.receive_v1", token: "token" },
      event: {
        sender: { sender_id: { open_id: "ou_hr" } },
        message: {
          message_type: "text",
          content: JSON.stringify({ text: "帮我找 Java 开发" }),
        },
      },
    });
    assert.equal(callback.header.event_type, "im.message.receive_v1");
  });

  it("parses Feishu card action callbacks by header event type", () => {
    const callback = LarkCardActionCallbackSchema.parse({
      header: { event_type: "card.action.trigger", token: "token" },
      event: {
        operator: { open_id: "ou_hr" },
        action: { value: { sessionId: "session-001", action: "cancel" } },
      },
    });
    assert.equal(callback.header.event_type, "card.action.trigger");
  });
});
