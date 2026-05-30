/**
 * 岗位需求澄清草稿。
 *
 * 用途：HR 首次输入过于笼统时，暂存多轮补充内容，直到信息足够生成审批卡片。
 */
export interface RequirementDraft {
  hrUserId: string;
  messages: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * 岗位需求澄清草稿内存存储。
 *
 * 用途：支持「帮我招聘运营助理」→ bot 追问 → HR 补充 → 汇总确认的短期会话。
 * MVP 使用内存 Map；生产环境可替换为 SQLite/Redis 并增加过期策略。
 */
export class RequirementDraftStore {
  private drafts = new Map<string, RequirementDraft>();

  /**
   * 读取指定 HR 的澄清草稿。
   *
   * @param hrUserId - HR 用户标识（飞书 open_id 或 dev-hr）
   * @returns 草稿；不存在时 undefined
   * @throws 无
   *
   * @example
   * const draft = store.get("ou_xxx");
   */
  get(hrUserId: string): RequirementDraft | undefined {
    return this.drafts.get(hrUserId);
  }

  /**
   * 追加一条 HR 消息到澄清草稿。
   *
   * @param hrUserId - HR 用户标识
   * @param message - HR 本轮输入文本
   * @returns 更新后的草稿
   * @throws 无
   *
   * @example
   * store.append("ou_xxx", "1-3年，北京，电商运营");
   */
  append(hrUserId: string, message: string): RequirementDraft {
    const now = new Date().toISOString();
    const existing = this.drafts.get(hrUserId);
    const draft: RequirementDraft = existing
      ? {
          ...existing,
          messages: [...existing.messages, message],
          updatedAt: now,
        }
      : {
          hrUserId,
          messages: [message],
          createdAt: now,
          updatedAt: now,
        };

    this.drafts.set(hrUserId, draft);
    return draft;
  }

  /**
   * 删除指定 HR 的澄清草稿。
   *
   * @param hrUserId - HR 用户标识
   * @returns 是否成功删除
   * @throws 无
   *
   * @example
   * store.delete("ou_xxx");
   */
  delete(hrUserId: string): boolean {
    return this.drafts.delete(hrUserId);
  }
}
