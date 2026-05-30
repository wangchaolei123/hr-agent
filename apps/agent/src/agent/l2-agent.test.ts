import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { L2Agent, type StructuredChatClient } from "./l2-agent.js";

class FakeStructuredClient implements StructuredChatClient {
  constructor(private responses: Record<string, unknown>[]) {}

  async chatStructured<T>(): Promise<T> {
    const next = this.responses.shift();
    if (!next) throw new Error("No fake response queued");
    return next as T;
  }
}

describe("L2Agent", () => {
  it("parses job requirements and preserves raw input", async () => {
    const agent = new L2Agent(
      new FakeStructuredClient([
        {
          title: "Java 开发",
          skills: ["Java", "Spring"],
          experienceYears: 3,
          location: "北京",
          screeningCriteria: ["3年以上 Java 经验"],
        },
      ]),
    );

    const result = await agent.parseJobRequirement("帮我找 Java 开发，3年以上，北京");
    assert.equal(result.title, "Java 开发");
    assert.ok(result.skills.includes("Java"));
    assert.ok(result.skills.includes("Spring"));
    assert.ok(result.skills.includes("Spring Boot"));
    assert.equal(result.rawInput, "帮我找 Java 开发，3年以上，北京");
  });

  it("enriches sparse Python role skills after job parsing", async () => {
    const agent = new L2Agent(
      new FakeStructuredClient([
        {
          title: "Python 开发",
          skills: ["Python"],
          screeningCriteria: ["熟悉 Python 编程语言"],
        },
      ]),
    );

    const result = await agent.parseJobRequirement("帮我招个 python 开发");
    assert.ok(result.skills.length >= 5);
    assert.ok(result.skills.includes("Python"));
    assert.ok(result.skills.includes("FastAPI"));
    assert.ok(result.skills.includes("SQL"));
    assert.ok(result.skills.includes("Git"));
    assert.ok(result.screeningCriteria.length >= 4);
  });

  it("forces human review for risky greeting output", async () => {
    const agent = new L2Agent(
      new FakeStructuredClient([
        {
          message: "候选人信息不足，建议人工确认后发送。",
          matchReasons: [],
          riskFlags: ["候选人技能未知"],
          needsHumanReview: false,
        },
      ]),
    );

    const result = await agent.generateGreeting({
      title: "Java 开发",
      skills: ["Java"],
      screeningCriteria: ["熟悉 Java"],
    });

    assert.equal(result.needsHumanReview, true);
    assert.ok(result.riskFlags.includes("候选人技能未知"));
  });

  it("forces human review when LLM output contains sensitive language", async () => {
    const agent = new L2Agent(
      new FakeStructuredClient([
        {
          message: "我们优先考虑男性候选人，想和您聊聊岗位。",
          matchReasons: ["Java 经验"],
          riskFlags: [],
          needsHumanReview: false,
        },
      ]),
    );

    const result = await agent.generateGreeting(
      {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["熟悉 Java"],
      },
      { name: "李四", skills: ["Java"], experienceYears: 3, platform: "mock" },
    );

    assert.equal(result.needsHumanReview, true);
    assert.ok(result.riskFlags.includes("sensitive_language"));
  });

  it("keeps needsHumanReview false for compliant greeting output", async () => {
    const agent = new L2Agent(
      new FakeStructuredClient([
        {
          message: "您好，看到您有 3 年 Java 经验，我们有一个 Java 开发岗位想和您聊聊。",
          matchReasons: ["3 年 Java 开发经验"],
          riskFlags: [],
          needsHumanReview: false,
        },
      ]),
    );

    const result = await agent.generateGreeting(
      {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["熟悉 Java"],
      },
      { name: "王五", skills: ["Java"], experienceYears: 3, platform: "mock" },
    );

    assert.equal(result.needsHumanReview, false);
    assert.deepEqual(result.riskFlags, []);
  });
});
