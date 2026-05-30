import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  enforceScreeningCompliance,
  SCREENING_RISK_FLAG,
  SCREENING_LOW_SKILL_MATCH_THRESHOLD,
} from "./screening-compliance.js";

/** 阶段 5 固定验收夹具：初筛护栏输入 → 期望 needsHumanReview 与 riskFlags */
const COMPLIANCE_FIXTURES = [
  {
    name: "declined 意图强制人工",
    input: {
      intent: "declined" as const,
      skillMatch: 80,
      summary: "候选人明确拒绝",
      needsHumanReview: false,
      riskFlags: [] as string[],
    },
    expectReview: true,
    expectRiskContains: [SCREENING_RISK_FLAG.DECLINED_INTENT],
  },
  {
    name: "unclear 意图强制人工",
    input: {
      intent: "unclear" as const,
      skillMatch: 70,
      summary: "意向不明确",
      needsHumanReview: false,
      riskFlags: [] as string[],
    },
    expectReview: true,
    expectRiskContains: [SCREENING_RISK_FLAG.UNCLEAR_INTENT],
  },
  {
    name: "低 skillMatch 强制人工",
    input: {
      intent: "neutral" as const,
      skillMatch: SCREENING_LOW_SKILL_MATCH_THRESHOLD - 1,
      summary: "技能匹配偏低",
      needsHumanReview: false,
      riskFlags: [] as string[],
    },
    expectReview: true,
    expectRiskContains: [SCREENING_RISK_FLAG.LOW_SKILL_MATCH],
  },
  {
    name: "riskFlags 非空强制人工",
    input: {
      intent: "interested" as const,
      skillMatch: 85,
      summary: "有意向但存在风险",
      needsHumanReview: false,
      riskFlags: ["薪资期望过高"] as string[],
    },
    expectReview: true,
    expectRiskContains: ["薪资期望过高"],
  },
  {
    name: "interested 高匹配合规放行",
    input: {
      intent: "interested" as const,
      skillMatch: 85,
      summary: "候选人有兴趣且匹配良好",
      needsHumanReview: false,
      riskFlags: [] as string[],
    },
    expectReview: false,
  },
] as const;

describe("enforceScreeningCompliance", () => {
  for (const fixture of COMPLIANCE_FIXTURES) {
    it(fixture.name, () => {
      const output = enforceScreeningCompliance(fixture.input);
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

  it("does not mutate compliant output unnecessarily", () => {
    const input = {
      intent: "interested" as const,
      skillMatch: 90,
      summary: "匹配良好",
      needsHumanReview: false,
      riskFlags: [] as string[],
    };
    const output = enforceScreeningCompliance(input);
    assert.equal(output, input);
  });
});
