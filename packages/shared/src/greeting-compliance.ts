import type { GreetingOutput } from "./schemas.js";

/**
 * 招呼语文案中暗示需人工复核的语义模式。
 *
 * 用途：运行时扫描 message，命中则强制 needsHumanReview=true。
 */
export const GREETING_MESSAGE_REVIEW_PATTERNS: readonly RegExp[] = [
  /人工复核?/,
  /信息不足/,
  /无法确认/,
  /暂(?:不|无法)匹配/,
  /(?:明显|不太|暂不)匹配/,
  /不匹配/,
  /(?:已)?拒绝/,
  /无意向/,
  /(?:建议|需要).{0,4}(?:人工|HR|复核)/,
];

/**
 * 敏感或歧视性表述模式（保守匹配，命中即拦截）。
 *
 * 用途：防止基于性别、年龄、地域等的差异化招呼语自动放行。
 */
export const GREETING_SENSITIVE_PATTERNS: readonly RegExp[] = [
  /(?:限|要求|偏好|优先|仅招|只招).{0,6}(?:男|女)性/,
  /(?:年龄|岁数|周岁).{0,8}(?:以内|以下|偏大|偏小|限制)/,
  /(?:限|要求|不要|排除).{0,6}(?:本地|外地|户籍|籍贯)/,
  /(?:民族|宗教|信仰).{0,6}(?:要求|限制|偏好)/,
  /(?:未婚|已婚|怀孕|生育|丁克).{0,6}(?:优先|要求|限制)/,
];

/**
 * 夸大承诺或过度推销表述模式。
 *
 * 用途：拦截保证录用、绝对化薪资承诺等不合规营销话术。
 */
export const GREETING_EXAGGERATION_PATTERNS: readonly RegExp[] = [
  /保证.{0,4}(?:录用|入职|offer|Offer)/i,
  /(?:100%|百分百|绝对).{0,6}(?:匹配|适合|录用)/,
  /(?:最高|顶格|独家).{0,4}(?:薪资|工资|薪酬)/,
  /一定.{0,4}(?:录用|拿到|offer)/i,
];

/** 疑似编造或夸大经历的表述模式 */
export const GREETING_FABRICATION_PATTERNS: readonly RegExp[] = [
  /(?:您在|你在).{0,12}(?:著名|知名|头部|一线).{0,8}(?:公司|大厂|企业)/,
  /(?:主导|负责|带领).{0,8}(?:大型|核心|关键).{0,8}(?:项目|系统)/,
  /(?:丰富|深厚|扎实)的.{0,8}(?:架构|管理|领导).{0,4}经验/,
];

/** 合规 riskFlag 常量，便于测试与审计对齐 */
export const GREETING_RISK_FLAG = {
  SENSITIVE_LANGUAGE: "sensitive_language",
  EXAGGERATED_PROMISE: "exaggerated_promise",
  POSSIBLE_FABRICATION: "possible_fabrication",
  NO_MATCH_REASONS: "no_match_reasons",
} as const;

/**
 * 检测文本是否命中任一正则模式。
 *
 * 用途：合规护栏内部复用，也可在测试中直接断言模式行为。
 *
 * @param text - 待检测文案
 * @param patterns - 正则模式列表
 * @returns 是否命中
 *
 * @example
 * matchesAnyPattern("建议人工复核", GREETING_MESSAGE_REVIEW_PATTERNS);
 */
export function matchesAnyPattern(
  text: string,
  patterns: readonly RegExp[],
): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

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
 * 话术合规护栏：对 LLM 招呼语输出做保守二次校验。
 *
 * 用途：L2Agent.generateGreeting() 在 zod 解析后调用，防止不合规内容被标记为可自动放行。
 * 策略：不确定即转人工；命中敏感/夸大/编造模式时补充 riskFlags。
 *
 * @param output - LLM 返回的 GreetingOutput
 * @returns 可能已修正 needsHumanReview 与 riskFlags 的输出副本
 *
 * @example
 * const safe = enforceGreetingCompliance(rawGreeting);
 */
export function enforceGreetingCompliance(
  output: GreetingOutput,
): GreetingOutput {
  let { message, matchReasons, riskFlags, needsHumanReview } = output;
  let forceReview = needsHumanReview;

  if (riskFlags.length > 0) {
    forceReview = true;
  }

  if (matchReasons.length === 0) {
    forceReview = true;
    riskFlags = appendRiskFlag(riskFlags, GREETING_RISK_FLAG.NO_MATCH_REASONS);
  }

  if (matchesAnyPattern(message, GREETING_MESSAGE_REVIEW_PATTERNS)) {
    forceReview = true;
  }

  if (matchesAnyPattern(message, GREETING_SENSITIVE_PATTERNS)) {
    forceReview = true;
    riskFlags = appendRiskFlag(
      riskFlags,
      GREETING_RISK_FLAG.SENSITIVE_LANGUAGE,
    );
  }

  if (matchesAnyPattern(message, GREETING_EXAGGERATION_PATTERNS)) {
    forceReview = true;
    riskFlags = appendRiskFlag(
      riskFlags,
      GREETING_RISK_FLAG.EXAGGERATED_PROMISE,
    );
  }

  if (matchesAnyPattern(message, GREETING_FABRICATION_PATTERNS)) {
    forceReview = true;
    riskFlags = appendRiskFlag(
      riskFlags,
      GREETING_RISK_FLAG.POSSIBLE_FABRICATION,
    );
  }

  if (
    forceReview !== needsHumanReview ||
    riskFlags.length !== output.riskFlags.length
  ) {
    return { message, matchReasons, riskFlags, needsHumanReview: forceReview };
  }

  return output;
}
