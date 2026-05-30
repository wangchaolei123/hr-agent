import {
  LarkApprovalActionValueSchema,
  LarkCardActionCallbackSchema,
  LarkMessageReceiveCallbackSchema,
  LarkScreeningActionValueSchema,
  LarkTextMessageContentSchema,
  enforceScreeningCompliance,
  type ApprovalAction,
  type Candidate,
  type JobRequirement,
  type ScreeningAction,
  type TaskRecord,
} from "@hr-agent/shared";
import type { AppContext } from "../app-context.js";

/**
 * 处理 HR 招聘消息：解析岗位、生成话术、创建审批会话并推送卡片。
 *
 * 用途：飞书 webhook、长连接与 POST /api/recruit 共用逻辑。
 *
 * @param ctx - 应用上下文
 * @param hrUserId - HR 用户标识（飞书 open_id 或 dev-hr）
 * @param message - HR 自然语言岗位描述
 * @param candidate - 可选目标候选人
 * @returns sessionId、解析后的 job 与 greeting
 * @throws {Error} LLM 调用或 schema 校验失败
 */
export async function handleHrMessage(
  ctx: AppContext,
  hrUserId: string,
  message: string,
  candidate?: Candidate,
) {
  ctx.queue.writeAuditLog({
    actor: hrUserId,
    action: "hr_message_received",
    resourceType: "message",
    resourceId: hrUserId,
    details: { message },
  });

  const draft = ctx.requirementDraftStore.get(hrUserId);
  const draftInput = draft
    ? buildRequirementDraftInput([...draft.messages, message])
    : message;
  const parsedJob = await ctx.agent.parseJobRequirement(draftInput);
  const job = inferBusinessDirection(parsedJob, draftInput);
  const clarification = getRequirementClarification(job);

  if (!candidate && clarification.required) {
    const updatedDraft = ctx.requirementDraftStore.append(hrUserId, message);
    const question = buildClarificationQuestion(job, clarification.missingFields);
    await ctx.lark.sendTextMessage(hrUserId, question);
    ctx.queue.writeAuditLog({
      actor: "agent",
      action: "requirement_clarification_requested",
      resourceType: "message",
      resourceId: hrUserId,
      details: {
        draftTurns: updatedDraft.messages.length,
        jobTitle: job.title,
        missingFields: clarification.missingFields,
      },
    });
    return {
      status: "clarification_required",
      missingFields: clarification.missingFields,
      job,
    };
  }

  if (draft) {
    ctx.requirementDraftStore.delete(hrUserId);
    await ctx.lark.sendTextMessage(
      hrUserId,
      buildRequirementSummaryMessage(job),
    );
    ctx.queue.writeAuditLog({
      actor: "agent",
      action: "requirement_clarification_completed",
      resourceType: "message",
      resourceId: hrUserId,
      details: { jobTitle: job.title, turns: draft.messages.length + 1 },
    });
  }

  const greeting = await ctx.agent.generateGreeting(job, candidate);

  const session = ctx.approvalStore.create({
    jobRequirement: job,
    greeting,
    candidate,
    hrUserId,
  });

  await ctx.lark.sendApprovalCard(hrUserId, session);

  ctx.queue.writeAuditLog({
    actor: "agent",
    action: "approval_created",
    resourceType: "session",
    resourceId: session.id,
    details: { jobTitle: job.title, needsHumanReview: greeting.needsHumanReview },
  });

  return { sessionId: session.id, job, greeting };
}

type RequirementClarificationField =
  | "experienceYears"
  | "location"
  | "businessDirection";

/**
 * 合并多轮 HR 岗位需求输入。
 *
 * 用途：岗位需求澄清流程中，把首次笼统需求与后续补充拼给 LLM 重新解析。
 *
 * @param messages - 同一 HR 的多轮需求文本
 * @returns 带轮次标记的合并文本
 * @throws 无
 *
 * @example
 * buildRequirementDraftInput(["招聘运营助理", "1-3年，北京，电商"]);
 */
function buildRequirementDraftInput(messages: string[]): string {
  return messages
    .map((item, index) => `第 ${index + 1} 轮：${item}`)
    .join("\n");
}

/**
 * 判断岗位是否需要进入需求澄清。
 *
 * 用途：对运营/助理/业务类笼统岗位，要求补齐经验、base 地、业务方向后再生成审批卡片。
 *
 * @param job - 已解析岗位需求
 * @returns 是否需要澄清以及缺失字段列表
 * @throws 无
 *
 * @example
 * const clarification = getRequirementClarification(job);
 */
function getRequirementClarification(job: JobRequirement): {
  required: boolean;
  missingFields: RequirementClarificationField[];
} {
  if (!isOperationLikeRole(job)) {
    return { required: false, missingFields: [] };
  }

  const missingFields: RequirementClarificationField[] = [];
  if (job.experienceYears == null) missingFields.push("experienceYears");
  if (!job.location) missingFields.push("location");
  if (!job.businessDirection) missingFields.push("businessDirection");
  return { required: missingFields.length > 0, missingFields };
}

/**
 * 判断岗位是否属于运营/助理/业务类，需要更多上下文才能生成有效筛选标准。
 *
 * @param job - 已解析岗位需求
 * @returns 命中运营类关键词时为 true
 * @throws 无
 *
 * @example
 * isOperationLikeRole({ title: "运营助理", skills: [], screeningCriteria: [] });
 */
function isOperationLikeRole(job: JobRequirement): boolean {
  const text = [job.title, job.rawInput, job.description, ...job.skills]
    .filter(Boolean)
    .join(" ");
  return /运营|助理|商务|销售|市场|社群|新媒体|直播/.test(text);
}

/**
 * 从 HR 原始输入中兜底提取业务方向。
 *
 * 用途：当 LLM 未显式填 businessDirection 时，从常见业务关键词补齐，支撑澄清完成判断。
 *
 * @param job - LLM 解析后的岗位需求
 * @param input - 多轮合并后的 HR 原始输入
 * @returns 可能补齐 businessDirection 的岗位需求
 * @throws 无
 *
 * @example
 * inferBusinessDirection(job, "电商运营");
 */
function inferBusinessDirection(
  job: JobRequirement,
  input: string,
): JobRequirement {
  if (job.businessDirection) return job;
  const match = input.match(
    /(电商|本地生活|SaaS|教育|社群|新媒体|直播|内容|游戏|金融|餐饮|零售|跨境|B2B|B2C)/i,
  );
  return match ? { ...job, businessDirection: match[1] } : job;
}

/**
 * 构建岗位需求澄清问题。
 *
 * 用途：HR 首次输入过于笼统时，向 HR 一次性追问缺失的关键字段。
 *
 * @param job - 当前已解析岗位
 * @param missingFields - 缺失字段列表
 * @returns 发送给 HR 的追问文本
 * @throws 无
 *
 * @example
 * buildClarificationQuestion(job, ["experienceYears", "location"]);
 */
function buildClarificationQuestion(
  job: JobRequirement,
  missingFields: RequirementClarificationField[],
): string {
  const fieldText: Record<RequirementClarificationField, string> = {
    experienceYears: "工作经验要求（例如：应届/1-3年/3年以上）",
    location: "base 地（例如：北京/上海/远程）",
    businessDirection: "业务方向（例如：电商/本地生活/SaaS/社群/新媒体）",
  };

  return [
    `收到，我先帮你梳理「${job.title}」招聘需求。为了后面生成更准确的审批卡片，还需要补充：`,
    ...missingFields.map((field) => `- ${fieldText[field]}`),
    "",
    "你可以直接回复一句话，例如：1-3年，北京，电商运营方向。",
  ].join("\n");
}

/**
 * 构建岗位需求补齐后的总结文本。
 *
 * 用途：多轮澄清完成后，在发送审批卡片前先让 HR 看到已汇总的关键字段。
 *
 * @param job - 已补齐的岗位需求
 * @returns 汇总文本
 * @throws 无
 *
 * @example
 * buildRequirementSummaryMessage(job);
 */
function buildRequirementSummaryMessage(job: JobRequirement): string {
  return [
    "我先按你的补充汇总岗位需求，下面会生成审批卡片供你确认：",
    `岗位：${job.title}`,
    job.experienceYears != null ? `经验：${job.experienceYears}年` : "",
    job.location ? `base：${job.location}` : "",
    job.businessDirection ? `业务方向：${job.businessDirection}` : "",
    job.skills.length ? `技能/能力：${job.skills.join("、")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * 处理 HR 审批动作（确认/修改/取消）。
 *
 * 用途：飞书卡片回调与 POST /api/approve 共用逻辑。
 * 阶段3：确认后若存在候选人，则创建 send_greeting 任务、审批并立即执行 Mock 外发。
 *
 * @param ctx - 应用上下文
 * @param sessionId - 审批会话 ID
 * @param action - confirm | modify | cancel
 * @param event - 含 hrUserId 或飞书 operator 信息
 * @returns 动作结果或 error 字段
 * @throws 无（LLM 失败由 modify 分支向上抛出）
 */
export async function handleApprovalAction(
  ctx: AppContext,
  sessionId: string,
  action: ApprovalAction,
  event: Record<string, unknown>,
) {
  const session = ctx.approvalStore.get(sessionId);
  if (!session) return { error: "会话不存在" };

  const hrUserId =
    (event.hrUserId as string) ??
    ((event.operator as Record<string, string>)?.open_id) ??
    session.hrUserId;

  switch (action) {
    case "confirm": {
      ctx.queue.writeAuditLog({
        actor: hrUserId,
        action: "approval_confirmed",
        resourceType: "session",
        resourceId: session.id,
        details: {
          jobTitle: session.jobRequirement.title,
          approvedBy: hrUserId,
        },
      });

      if (!session.candidate) {
        ctx.approvalStore.delete(sessionId);
        ctx.queue.writeAuditLog({
          actor: "agent",
          action: "task_skipped_missing_candidate",
          resourceType: "session",
          resourceId: session.id,
          details: { jobTitle: session.jobRequirement.title },
        });

        const missingMsg = `✅ 已确认「${session.jobRequirement.title}」招聘审批，但缺少候选人信息。阶段3 不执行 mock 外发；请带候选人信息后再创建发送任务。`;
        await ctx.lark.sendTextMessage(hrUserId, missingMsg);
        await notifyViaSidecar(ctx, hrUserId, session.id, "session", {
          title: `招聘审批已确认 — ${session.jobRequirement.title}`,
          content: "缺少候选人信息，未创建发送任务，请补充候选人后重试。",
        });

        return { sessionId, action: "confirmed", task: "skipped_missing_candidate" };
      }

      const task = ctx.queue.createTask({
        type: "send_greeting",
        platform: session.candidate.platform ?? "mock",
        jobRequirement: session.jobRequirement,
        candidate: session.candidate,
        greeting: session.greeting,
      });
      ctx.queue.writeAuditLog({
        actor: "agent",
        action: "task_created",
        resourceType: "task",
        resourceId: task.id,
        details: {
          sessionId,
          jobTitle: session.jobRequirement.title,
          candidateName: session.candidate.name,
        },
      });

      ctx.queue.updateStatus(task.id, "approved", { approvedBy: hrUserId });
      ctx.approvalStore.delete(sessionId);

      const executed = await ctx.taskRunner.executeApprovedTask(task.id);
      const execMessage = buildTaskExecutionMessage(
        session.jobRequirement.title,
        executed,
      );
      await ctx.lark.sendTextMessage(hrUserId, execMessage);
      await notifyViaSidecar(ctx, hrUserId, task.id, "task", {
        title:
          executed?.status === "done"
            ? `✅ 招聘任务已完成 — ${session.jobRequirement.title}`
            : `⚠️ 招聘任务未完成 — ${session.jobRequirement.title}`,
        content: execMessage,
      });

      return {
        sessionId,
        action: "confirmed",
        taskId: task.id,
        taskStatus: executed?.status ?? "unknown",
      };
    }

    case "modify": {
      const newGreeting = await ctx.agent.generateGreeting(
        session.jobRequirement,
        session.candidate,
      );
      ctx.approvalStore.updateGreeting(sessionId, newGreeting);
      const updated = ctx.approvalStore.get(sessionId)!;
      await ctx.lark.sendApprovalCard(hrUserId, updated);
      ctx.queue.writeAuditLog({
        actor: hrUserId,
        action: "approval_modified",
        resourceType: "session",
        resourceId: sessionId,
        details: { jobTitle: session.jobRequirement.title },
      });
      return { sessionId, greeting: newGreeting, action: "regenerated" };
    }

    case "cancel": {
      ctx.approvalStore.delete(sessionId);
      ctx.queue.writeAuditLog({
        actor: hrUserId,
        action: "approval_cancelled",
        resourceType: "session",
        resourceId: sessionId,
      });
      await ctx.lark.sendTextMessage(hrUserId, "❌ 已取消本次招聘审批");
      return { sessionId, action: "cancelled" };
    }
  }
}

/**
 * 处理候选人回复初筛并推送初筛结果卡片。
 *
 * 用途：POST /api/screen 入口；mock 输入候选人回复，不接真实招聘平台。
 *
 * @param ctx - 应用上下文
 * @param input.jobRequirement - 关联岗位
 * @param input.candidateReply - 候选人回复原文
 * @param input.candidate - 目标候选人（必填）
 * @param input.hrUserId - 负责 HR 标识
 * @returns screeningSessionId 与初筛结果
 * @throws {Error} LLM 调用或 schema 校验失败
 *
 * @example
 * await handleCandidateScreening(ctx, { jobRequirement, candidateReply, candidate, hrUserId: "ou_hr" });
 */
export async function handleCandidateScreening(
  ctx: AppContext,
  input: {
    jobRequirement: JobRequirement;
    candidateReply: string;
    candidate: Candidate;
    hrUserId: string;
  },
) {
  ctx.queue.writeAuditLog({
    actor: input.hrUserId,
    action: "candidate_reply_received",
    resourceType: "message",
    resourceId: input.candidate.id ?? input.candidate.name ?? "unknown",
    details: {
      jobTitle: input.jobRequirement.title,
      replyLength: input.candidateReply.length,
    },
  });

  const raw = await ctx.agent.screenCandidateReply(
    input.jobRequirement,
    input.candidateReply,
    input.candidate,
  );
  const screening = enforceScreeningCompliance(raw);

  const session = ctx.screeningStore.create({
    jobRequirement: input.jobRequirement,
    candidate: input.candidate,
    screening,
    hrUserId: input.hrUserId,
  });

  await ctx.lark.sendScreeningCard(
    input.hrUserId,
    session.id,
    screening,
    input.candidate.name,
  );

  ctx.queue.writeAuditLog({
    actor: "agent",
    action: "screening_completed",
    resourceType: "screening",
    resourceId: session.id,
    details: {
      jobTitle: input.jobRequirement.title,
      intent: screening.intent,
      skillMatch: screening.skillMatch,
      needsHumanReview: screening.needsHumanReview,
    },
  });

  return { screeningSessionId: session.id, screening };
}

/**
 * 处理初筛卡片动作（请求简历 / 跳过候选人）。
 *
 * 用途：飞书初筛卡片回调；HR 点「请求简历」即视为 HR 声明已获候选人同意（hr_asserts）。
 *
 * @param ctx - 应用上下文
 * @param sessionId - 初筛会话 ID
 * @param action - request_resume | skip_candidate
 * @param event - 含 hrUserId 或飞书 operator 信息
 * @returns 动作结果或 error 字段
 * @throws 无
 */
export async function handleScreeningAction(
  ctx: AppContext,
  sessionId: string,
  action: ScreeningAction,
  event: Record<string, unknown>,
) {
  const session = ctx.screeningStore.get(sessionId);
  if (!session) return { error: "初筛会话不存在" };

  const hrUserId =
    (event.hrUserId as string) ??
    ((event.operator as Record<string, string>)?.open_id) ??
    session.hrUserId;

  switch (action) {
    case "request_resume": {
      ctx.queue.writeAuditLog({
        actor: hrUserId,
        action: "resume_consent_asserted",
        resourceType: "screening",
        resourceId: session.id,
        details: {
          jobTitle: session.jobRequirement.title,
          candidateName: session.candidate.name,
          consentModel: "hr_asserts",
        },
      });

      const task = ctx.queue.createTask({
        type: "request_resume",
        platform: session.candidate.platform ?? "mock",
        jobRequirement: session.jobRequirement,
        candidate: session.candidate,
        payload: {
          consentConfirmed: true,
          consentAssertedBy: hrUserId,
          consentModel: "hr_asserts",
          screeningSessionId: session.id,
        },
      });

      ctx.queue.writeAuditLog({
        actor: "agent",
        action: "task_created",
        resourceType: "task",
        resourceId: task.id,
        details: {
          screeningSessionId: session.id,
          type: "request_resume",
          candidateName: session.candidate.name,
        },
      });

      ctx.queue.updateStatus(task.id, "approved", { approvedBy: hrUserId });
      ctx.screeningStore.delete(sessionId);

      const executed = await ctx.taskRunner.executeApprovedTask(task.id);
      const message = buildResumeRequestMessage(
        session.jobRequirement.title,
        executed,
      );
      await ctx.lark.sendTextMessage(hrUserId, message);
      await notifyViaSidecar(ctx, hrUserId, task.id, "task", {
        title:
          executed?.status === "done"
            ? `✅ 简历请求已完成 — ${session.jobRequirement.title}`
            : `⚠️ 简历请求未完成 — ${session.jobRequirement.title}`,
        content: message,
      });

      return {
        sessionId,
        action: "request_resume",
        taskId: task.id,
        taskStatus: executed?.status ?? "unknown",
      };
    }

    case "skip_candidate": {
      ctx.screeningStore.delete(sessionId);
      ctx.queue.writeAuditLog({
        actor: hrUserId,
        action: "candidate_skipped",
        resourceType: "screening",
        resourceId: session.id,
        details: {
          jobTitle: session.jobRequirement.title,
          candidateName: session.candidate.name,
        },
      });
      await ctx.lark.sendTextMessage(
        hrUserId,
        `⏭ 已跳过候选人「${session.candidate.name ?? "未知"}」（${session.jobRequirement.title}）。`,
      );
      return { sessionId, action: "skipped" };
    }
  }
}

/**
 * 构建简历请求任务执行结果通知文本。
 *
 * @param jobTitle - 岗位名称
 * @param task - 执行后的任务记录
 * @returns 发给 HR 的文本消息
 * @throws 无
 */
function buildResumeRequestMessage(
  jobTitle: string,
  task: TaskRecord | null,
): string {
  if (!task) {
    return `⚠️「${jobTitle}」简历请求任务状态未知，请到 /api/tasks 查看。`;
  }

  const candidateLabel =
    task.candidate?.name ?? task.candidate?.platformUserId ?? "候选人";

  if (task.status === "done") {
    return [
      `✅ 已向候选人发送简历请求（mock）。`,
      `岗位：${jobTitle}`,
      `候选人：${candidateLabel}`,
      `任务 ID：${task.id}`,
      task.snapshotPath ? `快照：${task.snapshotPath}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `⚠️「${jobTitle}」简历请求未完成。`,
    `候选人：${candidateLabel}`,
    `任务 ID：${task.id}`,
    `状态：${task.status}`,
    task.failureReason ? `原因：${task.failureReason}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * 解析飞书卡片按钮 value 并分发到审批或初筛处理器。
 *
 * @param ctx - 应用上下文
 * @param actionValue - 卡片按钮 value 原始对象
 * @param operatorId - 操作者 open_id
 * @returns 无法识别时为 null（由调用方返回 warning toast）
 */
function dispatchCardAction(
  ctx: AppContext,
  actionValue: unknown,
  operatorId: string | undefined,
): boolean {
  const approval = LarkApprovalActionValueSchema.safeParse(actionValue);
  if (approval.success) {
    runInBackground(ctx, "lark_approval_action", async () => {
      await handleApprovalAction(
        ctx,
        approval.data.sessionId,
        approval.data.action,
        { hrUserId: operatorId },
      );
    });
    return true;
  }

  const screening = LarkScreeningActionValueSchema.safeParse(actionValue);
  if (screening.success) {
    runInBackground(ctx, "lark_screening_action", async () => {
      await handleScreeningAction(
        ctx,
        screening.data.sessionId,
        screening.data.action,
        { hrUserId: operatorId },
      );
    });
    return true;
  }

  return false;
}

/**
 * 通过 openclaw-china sidecar 推送通知（失败不阻塞主流程，记审计日志）。
 *
 * 用途：HR 审批确认、任务完成/失败时，把状态额外推送到所配置的国内 IM 渠道。
 * sidecar 未启用时静默跳过；发送异常被吞并并写 sidecar_notify_failed 审计。
 *
 * @param ctx - 应用上下文
 * @param recipientId - 接收者标识（飞书 open_id）
 * @param resourceId - 关联资源 ID（session 或 task）
 * @param resourceType - 审计资源类型
 * @param payload - 通知标题与正文
 * @returns 无
 * @throws 无（内部 catch）
 */
async function notifyViaSidecar(
  ctx: AppContext,
  recipientId: string,
  resourceId: string,
  resourceType: "session" | "task" | "screening",
  payload: { title: string; content: string },
): Promise<void> {
  if (!ctx.sidecar.isEnabled()) return;

  try {
    await ctx.sidecar.sendNotification({
      channel: ctx.env.OPENCLAW_CHINA_CHANNEL,
      recipientId,
      title: payload.title,
      content: payload.content,
    });
    ctx.queue.writeAuditLog({
      actor: "agent",
      action: "sidecar_notified",
      resourceType,
      resourceId,
      details: { channel: ctx.env.OPENCLAW_CHINA_CHANNEL },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.queue.writeAuditLog({
      actor: "system",
      action: "sidecar_notify_failed",
      resourceType,
      resourceId,
      details: { channel: ctx.env.OPENCLAW_CHINA_CHANNEL, message },
    });
  }
}

/**
 * 构建阶段3任务执行结果通知文本。
 *
 * 用途：HR 确认审批后，Mock 执行层完成或失败时发送简洁文本反馈。
 *
 * @param jobTitle - 审批关联岗位名称
 * @param task - 执行后的任务记录；异常缺失时表示任务状态不可确认
 * @returns 发给 HR 的文本消息
 * @throws 无
 *
 * @example
 * const text = buildTaskExecutionMessage("Java 开发", task);
 */
function buildTaskExecutionMessage(
  jobTitle: string,
  task: TaskRecord | null,
): string {
  if (!task) {
    return `⚠️「${jobTitle}」mock 外发任务状态未知，请到 /api/tasks 查看。`;
  }

  const candidateLabel =
    task.candidate?.name ?? task.candidate?.platformUserId ?? "候选人";

  if (task.status === "done") {
    return [
      `✅ 已完成「${jobTitle}」mock 外发。`,
      `候选人：${candidateLabel}`,
      `任务 ID：${task.id}`,
      task.snapshotPath ? `快照：${task.snapshotPath}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `⚠️「${jobTitle}」mock 外发未完成。`,
    `候选人：${candidateLabel}`,
    `任务 ID：${task.id}`,
    `状态：${task.status}`,
    task.failureReason ? `原因：${task.failureReason}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}


/**
 * 处理 HTTP webhook 的 im.message.receive_v1 事件。
 *
 * @param ctx - 应用上下文
 * @param body - 飞书 POST 原始 JSON
 * @returns 错误信息；成功时 null
 * @throws 无
 */
export function handleWebhookMessageReceive(
  ctx: AppContext,
  body: unknown,
): { error: string } | null {
  const parsed = LarkMessageReceiveCallbackSchema.safeParse(body);
  if (!parsed.success) {
    return { error: "invalid_lark_message_event" };
  }

  const content = parseLarkTextContent(parsed.data.event.message.content);
  if (!content) {
    return { error: "invalid_lark_text_content" };
  }

  const senderId = getMessageSenderIdFromCallback(parsed.data);
  runInBackground(ctx, "lark_message_received", async () => {
    await handleHrMessage(ctx, senderId, content.text);
  });
  return null;
}

/**
 * 处理 HTTP webhook 的 card.action.trigger 回调。
 *
 * @param ctx - 应用上下文
 * @param body - 飞书 POST 原始 JSON
 * @returns 飞书卡片 toast 响应体
 * @throws 无
 */
export function handleWebhookCardAction(
  ctx: AppContext,
  body: unknown,
): Record<string, unknown> {
  const parsed = LarkCardActionCallbackSchema.safeParse(body);
  if (!parsed.success) {
    return { toast: { type: "warning", content: "卡片回调格式无效" } };
  }

  const operatorId = getOperatorId(parsed.data.event.operator);
  if (dispatchCardAction(ctx, parsed.data.event.action.value, operatorId)) {
    return { toast: { type: "info", content: "已收到，正在处理" } };
  }

  return { toast: { type: "warning", content: "未知或不支持的卡片操作" } };
}

/**
 * 处理长连接 im.message.receive_v1 事件。
 *
 * 用途：WSClient EventDispatcher 注册的 handler；payload 为事件体而非 HTTP 整包。
 *
 * @param ctx - 应用上下文
 * @param data - SDK 推送的事件 data
 * @returns 无
 * @throws 无（解析失败时静默忽略）
 */
export async function handleWsMessageReceive(
  ctx: AppContext,
  data: unknown,
): Promise<void> {
  const record = toRecord(data);
  if (!record) return;

  const message = toRecord(record.message);
  if (!message || message.message_type !== "text") return;

  const contentRaw = message.content;
  if (typeof contentRaw !== "string") return;

  const content = parseLarkTextContent(contentRaw);
  if (!content) return;

  const senderId = getMessageSenderIdFromWs(record);
  await handleHrMessage(ctx, senderId, content.text);
}

/**
 * 处理长连接 card.action.trigger 回调。
 *
 * 用途：WSClient EventDispatcher 注册的 handler；需同步返回 toast。
 *
 * @param ctx - 应用上下文
 * @param data - SDK 推送的回调 data
 * @returns 飞书卡片 toast 响应体
 * @throws 无
 */
export function handleWsCardAction(
  ctx: AppContext,
  data: unknown,
): Record<string, unknown> {
  const record = toRecord(data);
  if (!record) {
    return { toast: { type: "warning", content: "卡片回调格式无效" } };
  }

  const action = toRecord(record.action);
  const operatorId = getOperatorId(record.operator);
  if (dispatchCardAction(ctx, action?.value, operatorId)) {
    return { toast: { type: "info", content: "已收到，正在处理" } };
  }

  return { toast: { type: "warning", content: "未知或不支持的卡片操作" } };
}

/**
 * 解析飞书文本消息的 content JSON 字符串。
 *
 * @param content - 形如 {"text":"..."} 的 JSON 字符串
 * @returns 含 text 字段的对象；解析或校验失败时 null
 * @throws 无
 */
export function parseLarkTextContent(content: string) {
  try {
    const parsed = JSON.parse(content) as unknown;
    const result = LarkTextMessageContentSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * 从 HTTP im.message.receive_v1 回调提取发送者 ID。
 *
 * @param callback - 已校验的飞书消息回调对象
 * @returns open_id 或 user_id；均缺失时 "unknown"
 * @throws 无
 */
function getMessageSenderIdFromCallback(callback: {
  event: { sender?: { sender_id?: { open_id?: string; user_id?: string } } };
}): string {
  return (
    callback.event.sender?.sender_id?.open_id ??
    callback.event.sender?.sender_id?.user_id ??
    "unknown"
  );
}

/**
 * 从长连接 im.message.receive_v1 事件体提取发送者 ID。
 *
 * @param data - SDK 事件 data，含 sender.sender_id
 * @returns open_id 或 user_id；均缺失时 "unknown"
 * @throws 无
 */
function getMessageSenderIdFromWs(data: Record<string, unknown>): string {
  const sender = toRecord(data.sender);
  const senderId = toRecord(sender?.sender_id);
  const openId = senderId?.open_id;
  if (typeof openId === "string") return openId;
  const userId = senderId?.user_id;
  return typeof userId === "string" ? userId : "unknown";
}

/**
 * 从卡片回调 operator 字段提取操作者 open_id。
 *
 * @param operator - 飞书 card.action.trigger 中的 operator
 * @returns 操作者 ID；无法识别时 undefined
 * @throws 无
 */
function getOperatorId(operator: unknown): string | undefined {
  const record = toRecord(operator);
  if (!record) return undefined;

  const openId = record.open_id;
  if (typeof openId === "string") return openId;

  const operatorId = toRecord(record.operator_id);
  const operatorOpenId = operatorId?.open_id;
  if (typeof operatorOpenId === "string") return operatorOpenId;

  const userId = record.user_id;
  return typeof userId === "string" ? userId : undefined;
}

/**
 * 在后台异步执行任务，失败时写审计日志而不阻塞 webhook/长连接响应。
 *
 * @param ctx - 应用上下文
 * @param label - 任务标签，用于日志与 audit resourceId
 * @param work - 异步工作函数
 * @returns 无
 * @throws 无（内部 catch 并记审计）
 */
export function runInBackground(
  ctx: AppContext,
  label: string,
  work: () => Promise<void>,
): void {
  void Promise.resolve()
    .then(work)
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[${label}]`, err);
      ctx.queue.writeAuditLog({
        actor: "system",
        action: "background_task_failed",
        resourceType: "webhook",
        resourceId: label,
        details: { message },
      });
    });
}

/**
 * 将 unknown 安全收窄为 plain object。
 *
 * @param value - 任意值
 * @returns 非 null 非数组的对象；否则 null
 * @throws 无
 */
function toRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
