import type { ScreeningResult } from "./schemas.js";

/** 技能匹配度过低时强制人工复核的阈值（0–100） */
export const SCREENING_LOW_SKILL_MATCH_THRESHOLD = 40;

/** 初筛合规 riskFlag 常量 */
export const SCREENING_RISK_FLAG = {
  DECLINED_INTENT: "declined_intent",
  UNCLEAR_INTENT: "unclear_intent",
  LOW_SKILL_MATCH: "low_skill_match",
} as const;

/**
 * 向 riskFlags 追加标识（去重）。
 *
 * @param flags - 现有 riskFlags
 * @param flag - 待追加标识
 * @returns 去重后的新数组
 */
function appendRiskFlag(flags: string[], flag: string): string[] {
  return flags.includes(flag) ? flags : [...flags, flag];
}

/**
 * 初筛结果合规护栏：保守默认不确定即转人工。
 *
 * 用途：screenCandidateReply 之后二次校验，防止自动推进不合规候选人。
 *
 * @param result - LLM 返回的 ScreeningResult
 * @returns 可能已修正 needsHumanReview 与 riskFlags 的输出副本
 *
 * @example
 * const safe = enforceScreeningCompliance(rawScreening);
 */
export function enforceScreeningCompliance(
  result: ScreeningResult,
): ScreeningResult {
  let {
    intent,
    skillMatch,
    salaryMatch,
    locationMatch,
    summary,
    needsHumanReview,
    riskFlags,
  } = result;
  let forceReview = needsHumanReview;

  if (intent === "declined") {
    forceReview = true;
    riskFlags = appendRiskFlag(riskFlags, SCREENING_RISK_FLAG.DECLINED_INTENT);
  }

  if (intent === "unclear") {
    forceReview = true;
    riskFlags = appendRiskFlag(riskFlags, SCREENING_RISK_FLAG.UNCLEAR_INTENT);
  }

  if (skillMatch < SCREENING_LOW_SKILL_MATCH_THRESHOLD) {
    forceReview = true;
    riskFlags = appendRiskFlag(riskFlags, SCREENING_RISK_FLAG.LOW_SKILL_MATCH);
  }

  if (result.riskFlags.length > 0) {
    forceReview = true;
  }

  if (
    forceReview !== needsHumanReview ||
    riskFlags.length !== result.riskFlags.length
  ) {
    return {
      intent,
      skillMatch,
      salaryMatch,
      locationMatch,
      summary,
      needsHumanReview: forceReview,
      riskFlags,
    };
  }

  return result;
}
