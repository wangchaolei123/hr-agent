import { z } from "zod";

/**
 * @hr-agent/shared 核心 Zod schema 与类型定义。
 *
 * 用途：岗位、候选人、话术、任务、审计、飞书回调等跨包共享的数据契约。
 * 对外入口：各 *Schema 导出、canAccessField；合规护栏见 greeting-compliance.ts。
 */

/** 任务生命周期状态：pending → approved → running → done/failed/cancelled */
export const TaskStatusSchema = z.enum([
  "pending",
  "approved",
  "running",
  "done",
  "failed",
  "cancelled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/** 任务类型 */
export const TaskTypeSchema = z.enum([
  "send_greeting",
  "read_messages",
  "request_resume",
  "capture_snapshot",
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

/** 招聘平台 */
export const PlatformSchema = z.enum(["boss", "zhilian", "mock"]);
export type Platform = z.infer<typeof PlatformSchema>;

/** 岗位需求（L2 解析结果） */
export const JobRequirementSchema = z.object({
  title: z.string().min(1),
  skills: z.array(z.string()).default([]),
  experienceYears: z.number().min(0).optional(),
  education: z.string().optional(),
  location: z.string().optional(),
  businessDirection: z.string().optional(),
  salaryRange: z.string().optional(),
  description: z.string().optional(),
  screeningCriteria: z.array(z.string()).default([]),
  rawInput: z.string().optional(),
});
export type JobRequirement = z.infer<typeof JobRequirementSchema>;

/** 候选人信息 */
export const CandidateSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  platform: PlatformSchema.default("mock"),
  platformUserId: z.string().optional(),
  skills: z.array(z.string()).default([]),
  experienceYears: z.number().min(0).optional(),
  education: z.string().optional(),
  location: z.string().optional(),
  expectedSalary: z.string().optional(),
  currentCompany: z.string().optional(),
  summary: z.string().optional(),
});
export type Candidate = z.infer<typeof CandidateSchema>;

/** 话术输出（招聘侧结构化输出） */
export const GreetingOutputSchema = z.object({
  message: z.string().min(1),
  matchReasons: z.array(z.string()).default([]),
  riskFlags: z.array(z.string()).default([]),
  needsHumanReview: z.boolean(),
});
export type GreetingOutput = z.infer<typeof GreetingOutputSchema>;

/** 初筛结果 */
export const ScreeningResultSchema = z.object({
  intent: z.enum(["interested", "neutral", "declined", "unclear"]),
  skillMatch: z.number().min(0).max(100),
  salaryMatch: z.boolean().optional(),
  locationMatch: z.boolean().optional(),
  summary: z.string(),
  needsHumanReview: z.boolean(),
  riskFlags: z.array(z.string()).default([]),
});
export type ScreeningResult = z.infer<typeof ScreeningResultSchema>;

/** 审批动作 */
export const ApprovalActionSchema = z.enum(["confirm", "modify", "cancel"]);
export type ApprovalAction = z.infer<typeof ApprovalActionSchema>;

/** 初筛卡片动作（请求简历 / 跳过候选人） */
export const ScreeningActionSchema = z.enum(["request_resume", "skip_candidate"]);
export type ScreeningAction = z.infer<typeof ScreeningActionSchema>;

/** 初筛会话（内存暂存，供卡片回调关联） */
export const ScreeningSessionSchema = z.object({
  id: z.string(),
  jobRequirement: JobRequirementSchema,
  candidate: CandidateSchema,
  screening: ScreeningResultSchema,
  hrUserId: z.string(),
  createdAt: z.string(),
});
export type ScreeningSession = z.infer<typeof ScreeningSessionSchema>;

/** 飞书 URL 验证回调 */
export const LarkUrlVerificationSchema = z
  .object({
    type: z.literal("url_verification"),
    token: z.string().optional(),
    challenge: z.string().min(1),
  })
  .passthrough();
export type LarkUrlVerification = z.infer<typeof LarkUrlVerificationSchema>;

/** 飞书加密回调（阶段1 暂不支持解密） */
export const LarkEncryptedCallbackSchema = z
  .object({
    encrypt: z.string().min(1),
  })
  .passthrough();
export type LarkEncryptedCallback = z.infer<typeof LarkEncryptedCallbackSchema>;

export const LarkEventHeaderSchema = z
  .object({
    event_type: z.string().min(1),
    token: z.string().optional(),
  })
  .passthrough();
export type LarkEventHeader = z.infer<typeof LarkEventHeaderSchema>;

export const LarkTextMessageContentSchema = z.object({
  text: z.string().min(1),
});
export type LarkTextMessageContent = z.infer<typeof LarkTextMessageContentSchema>;

/** 飞书接收文本消息事件 im.message.receive_v1 */
export const LarkMessageReceiveCallbackSchema = z
  .object({
    header: LarkEventHeaderSchema.extend({
      event_type: z.literal("im.message.receive_v1"),
    }),
    event: z
      .object({
        sender: z
          .object({
            sender_id: z
              .object({
                open_id: z.string().optional(),
                user_id: z.string().optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough()
          .optional(),
        message: z
          .object({
            message_type: z.literal("text"),
            content: z.string().min(1),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();
export type LarkMessageReceiveCallback = z.infer<
  typeof LarkMessageReceiveCallbackSchema
>;

/** 飞书卡片按钮 value */
export const LarkApprovalActionValueSchema = z.object({
  sessionId: z.string().min(1),
  action: ApprovalActionSchema,
});
export type LarkApprovalActionValue = z.infer<
  typeof LarkApprovalActionValueSchema
>;

/** 飞书初筛卡片按钮 value */
export const LarkScreeningActionValueSchema = z.object({
  sessionId: z.string().min(1),
  action: ScreeningActionSchema,
});
export type LarkScreeningActionValue = z.infer<
  typeof LarkScreeningActionValueSchema
>;

/** 飞书卡片回调 card.action.trigger */
export const LarkCardActionCallbackSchema = z
  .object({
    header: LarkEventHeaderSchema.extend({
      event_type: z.literal("card.action.trigger"),
    }),
    event: z
      .object({
        action: z
          .object({
            value: z.unknown(),
          })
          .passthrough(),
        operator: z.unknown().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type LarkCardActionCallback = z.infer<typeof LarkCardActionCallbackSchema>;

/** 审批请求 */
export const ApprovalRequestSchema = z.object({
  id: z.string(),
  jobRequirement: JobRequirementSchema,
  greeting: GreetingOutputSchema,
  candidate: CandidateSchema.optional(),
  hrUserId: z.string(),
  createdAt: z.string(),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

/** 限流结果 */
export const RateLimitResultSchema = z.object({
  allowed: z.boolean(),
  remaining: z.number(),
  resetAt: z.string(),
  reason: z.string().optional(),
});
export type RateLimitResult = z.infer<typeof RateLimitResultSchema>;

/** 审计日志 */
export const AuditLogSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  actor: z.string(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string(),
  details: z.record(z.unknown()).optional(),
  rateLimitResult: RateLimitResultSchema.optional(),
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

/** 任务记录 */
export const TaskRecordSchema = z.object({
  id: z.string(),
  type: TaskTypeSchema,
  status: TaskStatusSchema,
  platform: PlatformSchema,
  jobRequirement: JobRequirementSchema,
  candidate: CandidateSchema.optional(),
  greeting: GreetingOutputSchema.optional(),
  payload: z.record(z.unknown()).optional(),
  result: z.record(z.unknown()).optional(),
  snapshotPath: z.string().optional(),
  approvedBy: z.string().optional(),
  approvedAt: z.string().optional(),
  failureReason: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

/** 执行器结果 */
export const ExecutorResultSchema = z.object({
  success: z.boolean(),
  message: z.string().optional(),
  data: z.record(z.unknown()).optional(),
  snapshotPath: z.string().optional(),
  error: z.string().optional(),
});
export type ExecutorResult = z.infer<typeof ExecutorResultSchema>;

/** 字段级权限 */
export const SensitiveFieldSchema = z.enum([
  "phone",
  "email",
  "resume",
  "chat_history",
  "salary",
]);
export type SensitiveField = z.infer<typeof SensitiveFieldSchema>;

export const FieldPermissionSchema = z.object({
  field: SensitiveFieldSchema,
  role: z.enum(["hr", "agent", "system"]),
  canRead: z.boolean(),
  canWrite: z.boolean(),
  canDelete: z.boolean(),
});
export type FieldPermission = z.infer<typeof FieldPermissionSchema>;

/** 默认字段权限矩阵 */
export const DEFAULT_FIELD_PERMISSIONS: FieldPermission[] = [
  { field: "phone", role: "hr", canRead: true, canWrite: false, canDelete: true },
  { field: "phone", role: "agent", canRead: false, canWrite: false, canDelete: false },
  { field: "email", role: "hr", canRead: true, canWrite: false, canDelete: true },
  { field: "email", role: "agent", canRead: false, canWrite: false, canDelete: false },
  { field: "resume", role: "hr", canRead: true, canWrite: false, canDelete: true },
  { field: "resume", role: "agent", canRead: false, canWrite: false, canDelete: false },
  { field: "chat_history", role: "hr", canRead: true, canWrite: false, canDelete: true },
  { field: "chat_history", role: "agent", canRead: true, canWrite: true, canDelete: false },
  { field: "salary", role: "hr", canRead: true, canWrite: false, canDelete: true },
  { field: "salary", role: "agent", canRead: false, canWrite: false, canDelete: false },
];

/**
 * 判断指定角色对敏感字段是否有读/写/删权限。
 *
 * 用途：简历、联系方式、聊天记录等字段的合规访问控制。
 *
 * @param permissions - 权限矩阵，通常使用 DEFAULT_FIELD_PERMISSIONS
 * @param field - 敏感字段名
 * @param role - 访问者角色 hr | agent | system
 * @param action - read | write | delete
 * @returns 允许时为 true
 * @throws 无
 *
 * @example
 * canAccessField(DEFAULT_FIELD_PERMISSIONS, "resume", "hr", "read"); // true
 */
export function canAccessField(
  permissions: FieldPermission[],
  field: SensitiveField,
  role: "hr" | "agent" | "system",
  action: "read" | "write" | "delete",
): boolean {
  const perm = permissions.find((p) => p.field === field && p.role === role);
  if (!perm) return false;
  switch (action) {
    case "read":
      return perm.canRead;
    case "write":
      return perm.canWrite;
    case "delete":
      return perm.canDelete;
  }
}

export {
  enforceGreetingCompliance,
  GREETING_MESSAGE_REVIEW_PATTERNS,
  GREETING_SENSITIVE_PATTERNS,
  GREETING_EXAGGERATION_PATTERNS,
  GREETING_FABRICATION_PATTERNS,
  GREETING_RISK_FLAG,
  matchesAnyPattern,
} from "./greeting-compliance.js";

export {
  enforceScreeningCompliance,
  SCREENING_RISK_FLAG,
  SCREENING_LOW_SKILL_MATCH_THRESHOLD,
} from "./screening-compliance.js";
