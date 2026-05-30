import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MockBrowserExecutor } from "./mock-browser-executor.js";

describe("MockBrowserExecutor", () => {
  it("sends greeting successfully", async () => {
    const executor = new MockBrowserExecutor({ snapshotDir: "./data/test-snapshots" });
    const result = await executor.sendGreeting({
      platform: "mock",
      candidate: {
        name: "张三",
        platform: "mock",
        platformUserId: "u-001",
        skills: ["Java"],
      },
      greeting: {
        message: "您好，看到您的 Java 经验...",
        matchReasons: ["3年 Java"],
        riskFlags: [],
        needsHumanReview: false,
      },
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["熟悉 Java"],
      },
    });
    assert.equal(result.success, true);
    assert.ok(result.snapshotPath);
    assert.equal(executor.getSentGreetings().length, 1);
  });

  it("rejects resume request without consent", async () => {
    const executor = new MockBrowserExecutor();
    const result = await executor.requestResumeWithConsent({
      platform: "mock",
      candidate: { name: "李四", platform: "mock", skills: [] },
      consentConfirmed: false,
    });
    assert.equal(result.success, false);
    assert.match(result.error ?? "", /未明确同意/);
  });

  it("reads injected messages", async () => {
    const executor = new MockBrowserExecutor();
    executor.injectReply("u-002", "我对这个岗位感兴趣");
    const result = await executor.readMessages({
      platform: "mock",
      candidate: { platformUserId: "u-002", platform: "mock", skills: [] },
    });
    assert.equal(result.success, true);
    assert.deepEqual(result.data?.messages, ["我对这个岗位感兴趣"]);
  });
});
