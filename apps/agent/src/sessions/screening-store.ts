import { randomUUID } from "node:crypto";
import type {
  Candidate,
  JobRequirement,
  ScreeningResult,
  ScreeningSession,
} from "@hr-agent/shared";

/**
 * 初筛会话内存存储。
 *
 * 用途：暂存候选人回复初筛结果，供飞书初筛卡片回调按 sessionId 关联岗位与候选人。
 * MVP 使用内存 Map；生产环境可替换为 SQLite/Redis。
 */
export class ScreeningStore {
  private sessions = new Map<string, ScreeningSession>();

  /**
   * 创建初筛会话。
   *
   * 用途：/api/screen 初筛完成后写入，等待 HR 在卡片上选择请求简历或跳过。
   *
   * @param input.jobRequirement - 关联岗位
   * @param input.candidate - 目标候选人（必填，请求简历依赖此字段）
   * @param input.screening - 经合规护栏处理后的初筛结果
   * @param input.hrUserId - 负责 HR 的飞书 open_id 或调试 ID
   * @returns 含新生成 sessionId 的 ScreeningSession
   * @throws 无
   *
   * @example
   * const session = store.create({ jobRequirement, candidate, screening, hrUserId: "ou_hr" });
   */
  create(input: {
    jobRequirement: JobRequirement;
    candidate: Candidate;
    screening: ScreeningResult;
    hrUserId: string;
  }): ScreeningSession {
    const session: ScreeningSession = {
      id: randomUUID(),
      jobRequirement: input.jobRequirement,
      candidate: input.candidate,
      screening: input.screening,
      hrUserId: input.hrUserId,
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  /**
   * 按 sessionId 获取初筛会话。
   *
   * @param id - 初筛会话 UUID
   * @returns 会话对象；不存在时 undefined
   * @throws 无
   */
  get(id: string): ScreeningSession | undefined {
    return this.sessions.get(id);
  }

  /**
   * 删除初筛会话（请求简历或跳过后清理）。
   *
   * @param id - 初筛会话 UUID
   * @returns 是否成功删除
   * @throws 无
   */
  delete(id: string): boolean {
    return this.sessions.delete(id);
  }
}
