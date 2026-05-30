import { randomUUID } from "node:crypto";
import type {
  ApprovalRequest,
  JobRequirement,
  GreetingOutput,
  Candidate,
} from "@hr-agent/shared";

/**
 * HR 审批会话内存存储。
 *
 * 用途：暂存待确认的岗位+话术草稿，供飞书卡片回调关联 sessionId。
 * MVP 使用内存 Map；生产环境可替换为 SQLite/Redis。
 */
export class ApprovalStore {
  private sessions = new Map<string, ApprovalRequest>();

  /**
   * 创建新的审批会话。
   *
   * 用途：HR 发起招聘请求、生成招呼草稿后，等待卡片确认/修改/取消。
   *
   * @param input.jobRequirement - 已解析岗位
   * @param input.greeting - 生成的招呼话术
   * @param input.candidate - 可选目标候选人
   * @param input.hrUserId - 发起 HR 的飞书 open_id 或调试 ID
   * @returns 含新生成 sessionId 的 ApprovalRequest
   * @throws 无
   *
   * @example
   * const session = store.create({ jobRequirement, greeting, hrUserId: "ou_xxx" });
   */
  create(input: {
    jobRequirement: JobRequirement;
    greeting: GreetingOutput;
    candidate?: Candidate;
    hrUserId: string;
  }): ApprovalRequest {
    const session: ApprovalRequest = {
      id: randomUUID(),
      jobRequirement: input.jobRequirement,
      greeting: input.greeting,
      candidate: input.candidate,
      hrUserId: input.hrUserId,
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  /**
   * 按 sessionId 获取审批会话。
   *
   * @param id - 审批会话 UUID
   * @returns 会话对象；不存在时 undefined
   * @throws 无
   */
  get(id: string): ApprovalRequest | undefined {
    return this.sessions.get(id);
  }

  /**
   * 更新会话中的招呼话术（HR 点击「修改」重新生成后）。
   *
   * @param id - 审批会话 UUID
   * @param greeting - 新的话术结构化输出
   * @returns 更新后的会话；不存在时 undefined
   * @throws 无
   */
  updateGreeting(id: string, greeting: GreetingOutput): ApprovalRequest | undefined {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    session.greeting = greeting;
    this.sessions.set(id, session);
    return session;
  }

  /**
   * 删除审批会话（确认或取消后清理）。
   *
   * @param id - 审批会话 UUID
   * @returns 是否成功删除
   * @throws 无
   */
  delete(id: string): boolean {
    return this.sessions.delete(id);
  }
}
