import type { TaskQueue } from "@hr-agent/queue";
import type { BrowserExecutor } from "@hr-agent/executor";
import type { ExecutorResult, TaskRecord } from "@hr-agent/shared";

/**
 * 已审批任务的执行调度器。
 *
 * 用途：HR 确认后，经限流检查调用浏览器执行器执行并回写状态与审计。
 * 依赖：TaskQueue（SQLite）、BrowserExecutor（MVP 为 MockBrowserExecutor，可替换）。
 */
export class TaskRunner {
  /**
   * @param queue - SQLite 任务队列，负责状态流转与审计
   * @param executor - 浏览器执行器接口实现（MVP 为 Mock，可替换为真实执行器）
   */
  constructor(
    private queue: TaskQueue,
    private executor: BrowserExecutor,
  ) {}

  /**
   * 执行已审批（approved）状态的任务。
   *
   * 用途：审批通过后触发外发招呼、读消息、请求简历或截图等操作。
   *
   * @param taskId - 任务 UUID，须处于 approved 状态
   * @returns 执行完毕后的 TaskRecord；任务不存在或非 approved 时返回 null
   * @throws 无（内部异常会写入 failed 状态与审计日志）
   *
   * @example
   * queue.updateStatus(id, "approved", { approvedBy: "hr-001" });
   * const result = await runner.executeApprovedTask(id);
   */
  async executeApprovedTask(taskId: string): Promise<TaskRecord | null> {
    const task = this.queue.getTask(taskId);
    if (!task || task.status !== "approved") return null;

    const rateLimit = this.queue.consumeRateLimit();
    this.queue.writeAuditLog({
      actor: "system",
      action: "rate_limit_check",
      resourceType: "task",
      resourceId: taskId,
      rateLimitResult: rateLimit,
    });

    if (!rateLimit.allowed) {
      this.queue.updateStatus(taskId, "failed", {
        failureReason: rateLimit.reason ?? "限流拒绝",
      });
      this.queue.writeAuditLog({
        actor: "system",
        action: "task_rate_limited",
        resourceType: "task",
        resourceId: taskId,
        details: { reason: rateLimit.reason },
        rateLimitResult: rateLimit,
      });
      return this.queue.getTask(taskId);
    }

    this.queue.updateStatus(taskId, "running");
    this.queue.writeAuditLog({
      actor: "system",
      action: "task_started",
      resourceType: "task",
      resourceId: taskId,
    });

    try {
      let result: ExecutorResult;
      switch (task.type) {
        case "send_greeting":
          if (!task.greeting || !task.candidate) {
            throw new Error("缺少 greeting 或 candidate");
          }
          result = await this.executor.sendGreeting({
            platform: task.platform,
            candidate: task.candidate,
            greeting: task.greeting,
            jobRequirement: task.jobRequirement,
          });
          break;
        case "read_messages":
          if (!task.candidate) throw new Error("缺少 candidate");
          result = await this.executor.readMessages({
            platform: task.platform,
            candidate: task.candidate,
          });
          break;
        case "request_resume":
          if (!task.candidate) throw new Error("缺少 candidate");
          result = await this.executor.requestResumeWithConsent({
            platform: task.platform,
            candidate: task.candidate,
            consentConfirmed: Boolean(task.payload?.consentConfirmed),
          });
          break;
        case "capture_snapshot":
          result = await this.executor.captureSnapshot({
            platform: task.platform,
            candidate: task.candidate,
            label: (task.payload?.label as string) ?? "snapshot",
          });
          break;
        default:
          throw new Error(`未知任务类型: ${task.type}`);
      }

      if (!result.success) {
        this.queue.updateStatus(taskId, "failed", {
          failureReason: result.error ?? "执行失败",
        });
        this.queue.writeAuditLog({
          actor: "executor",
          action: "task_failed",
          resourceType: "task",
          resourceId: taskId,
          details: { error: result.error },
        });
      } else {
        this.queue.updateStatus(taskId, "done", {
          result: result.data,
          snapshotPath: result.snapshotPath,
        });
        this.queue.writeAuditLog({
          actor: "executor",
          action: "task_completed",
          resourceType: "task",
          resourceId: taskId,
          details: { message: result.message, snapshotPath: result.snapshotPath },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.queue.updateStatus(taskId, "failed", { failureReason: message });
      this.queue.writeAuditLog({
        actor: "executor",
        action: "task_error",
        resourceType: "task",
        resourceId: taskId,
        details: { error: message },
      });
    }

    return this.queue.getTask(taskId);
  }
}
