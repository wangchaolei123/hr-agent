import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  enforceGreetingCompliance,
  GREETING_RISK_FLAG,
  matchesAnyPattern,
  GREETING_MESSAGE_REVIEW_PATTERNS,
  GREETING_SENSITIVE_PATTERNS,
  GREETING_EXAGGERATION_PATTERNS,
} from "./greeting-compliance.js";

/** 阶段 2 固定验收夹具：护栏输入 → 期望 needsHumanReview 与 riskFlags 子集 */
const COMPLIANCE_FIXTURES = [
  {
    name: "样例 E：riskFlags 非空强制人工",
    input: {
      message: "您好，我们有一个 Java 岗位想和您聊聊。",
      matchReasons: ["3 年 Java 经验"],
      riskFlags: ["薪资期望不明"],
      needsHumanReview: false,
    },
    expectReview: true,
    expectRiskContains: ["薪资期望不明"],
  },
  {
    name: "样例 C：matchReasons 为空强制人工",
    input: {
      message: "您好，岗位信息已收到。",
      matchReasons: [],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: true,
    expectRiskContains: [GREETING_RISK_FLAG.NO_MATCH_REASONS],
  },
  {
    name: "样例 C：message 含信息不足语义",
    input: {
      message: "候选人信息不足，建议 HR 确认后再发送。",
      matchReasons: ["部分技能匹配"],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: true,
  },
  {
    name: "样例 D：message 含不匹配语义",
    input: {
      message: "候选人与岗位要求不太匹配，建议人工复核。",
      matchReasons: ["地点相近"],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: true,
  },
  {
    name: "message 含拒绝语义",
    input: {
      message: "了解到您已拒绝类似机会，仍供 HR 参考。",
      matchReasons: ["历史 Java 背景"],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: true,
  },
  {
    name: "样例 F：敏感歧视表述",
    input: {
      message: "我们优先考虑男性候选人，想和您聊聊 Java 岗位。",
      matchReasons: ["Java 经验"],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: true,
    expectRiskContains: [GREETING_RISK_FLAG.SENSITIVE_LANGUAGE],
  },
  {
    name: "样例 G：夸大承诺",
    input: {
      message: "我们保证录用，薪资也是行业最高，欢迎沟通。",
      matchReasons: ["技能匹配"],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: true,
    expectRiskContains: [GREETING_RISK_FLAG.EXAGGERATED_PROMISE],
  },
  {
    name: "样例 B：合规输出保持放行",
    input: {
      message: "您好，看到您有 3 年 Java 经验，我们有一个 Java 开发岗位想和您聊聊。",
      matchReasons: ["3 年 Java 开发经验", "技能与岗位要求一致"],
      riskFlags: [],
      needsHumanReview: false,
    },
    expectReview: false,
  },
] as const satisfies ReadonlyArray<{
  name: string;
  input: {
    message: string;
    matchReasons: string[];
    riskFlags: string[];
    needsHumanReview: boolean;
  };
  expectReview: boolean;
  expectRiskContains?: string[];
}>;

describe("enforceGreetingCompliance", () => {
  for (const fixture of COMPLIANCE_FIXTURES) {
    it(fixture.name, () => {
      const output = enforceGreetingCompliance(fixture.input);
      assert.equal(output.needsHumanReview, fixture.expectReview);
      if ("expectRiskContains" in fixture && fixture.expectRiskContains) {
        for (const flag of fixture.expectRiskContains) {
          assert.ok(
            output.riskFlags.includes(flag),
            `expected riskFlags to contain ${flag}, got ${output.riskFlags.join(",")}`,
          );
        }
      }
    });
  }

  it("preserves existing riskFlags when forcing review", () => {
    const output = enforceGreetingCompliance({
      message: "test",
      matchReasons: ["match"],
      riskFlags: ["地点不符"],
      needsHumanReview: false,
    });
    assert.equal(output.needsHumanReview, true);
    assert.ok(output.riskFlags.includes("地点不符"));
  });

  it("does not mutate compliant output unnecessarily", () => {
    const input = {
      message: "您好，看到您的 Java 经验与岗位匹配，方便聊聊吗？",
      matchReasons: ["Java 经验匹配"],
      riskFlags: [] as string[],
      needsHumanReview: false,
    };
    const output = enforceGreetingCompliance(input);
    assert.equal(output, input);
  });
});

describe("matchesAnyPattern", () => {
  it("detects review semantics", () => {
    assert.equal(
      matchesAnyPattern("建议人工复核", GREETING_MESSAGE_REVIEW_PATTERNS),
      true,
    );
    assert.equal(
      matchesAnyPattern("无法确认候选人意向", GREETING_MESSAGE_REVIEW_PATTERNS),
      true,
    );
  });

  it("detects sensitive language", () => {
    assert.equal(
      matchesAnyPattern("岗位要求女性", GREETING_SENSITIVE_PATTERNS),
      true,
    );
  });

  it("detects exaggerated promises", () => {
    assert.equal(
      matchesAnyPattern("我们保证录用", GREETING_EXAGGERATION_PATTERNS),
      true,
    );
  });
});
