import * as lark from "@larksuiteoapi/node-sdk";
import type { Env } from "../config.js";
import type { ApprovalRequest, ScreeningResult } from "@hr-agent/shared";

/** 飞书发消息的统一入参，供真实 SDK 与测试 mock 共用 */
export interface LarkSendMessageInput {
  receiveId: string;
  receiveIdType: string;
  msgType: "text" | "interactive";
  content: string;
}

/** 飞书消息发送抽象，测试时可注入 mock 实现 */
export interface LarkMessageSender {
  sendMessage(input: LarkSendMessageInput): Promise<void>;
}

/**
 * 飞书 Lark SDK 封装客户端。
 *
 * 用途：向 HR 发送文本通知、招聘审批卡片、初筛结果卡片。
 * 未配置凭证或未注入 sender 时降级为控制台 Mock 输出。
 * 依赖：@larksuiteoapi/node-sdk。
 */
export class LarkClient {
  private client?: lark.Client;
  private enabled: boolean;
  private sender?: LarkMessageSender;

  /**
   * 初始化飞书客户端。
   *
   * @param env - 应用环境，含 LARK_APP_ID / LARK_APP_SECRET
   * @param sender - 可选，测试用消息发送 mock；传入时跳过真实 SDK
   */
  constructor(env: Env, sender?: LarkMessageSender) {
    this.enabled = Boolean(env.LARK_APP_ID && env.LARK_APP_SECRET);
    this.sender = sender;
    if (this.enabled && !sender) {
      this.client = new lark.Client({
        appId: env.LARK_APP_ID ?? "",
        appSecret: env.LARK_APP_SECRET ?? "",
        appType: lark.AppType.SelfBuild,
        domain: lark.Domain.Feishu,
      });
    }
  }

  /**
   * 是否已配置飞书应用凭证。
   *
   * @returns 有 APP_ID 与 APP_SECRET 时为 true
   * @throws 无
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 发送纯文本消息给指定用户。
   *
   * 用途：审批结果通知、取消确认等简短反馈。
   *
   * @param receiveId - 接收者 ID（默认 open_id）
   * @param text - 消息正文
   * @param receiveIdType - ID 类型，默认 "open_id"
   * @returns 无
   * @throws {Error} 飞书 API 调用失败（Mock 模式不抛出）
   *
   * @example
   * await lark.sendTextMessage("ou_xxx", "✅ 审批已通过");
   */
  async sendTextMessage(receiveId: string, text: string, receiveIdType = "open_id"): Promise<void> {
    await this.sendMessage({
      receiveId,
      receiveIdType,
      msgType: "text",
      content: JSON.stringify({ text }),
    });
  }

  /**
   * 发送招聘审批交互卡片（确认/修改/取消）。
   *
   * 用途：HR 发起招聘后展示岗位、筛选标准、招呼草稿与风险提示。
   *
   * @param receiveId - HR 飞书 open_id
   * @param session - 审批会话，含 jobRequirement 与 greeting
   * @returns 无
   * @throws {Error} 飞书 API 调用失败（Mock 模式不抛出）
   */
  async sendApprovalCard(
    receiveId: string,
    session: ApprovalRequest,
  ): Promise<void> {
    const card = buildApprovalCard(session);
    await this.sendMessage({
      receiveId,
      receiveIdType: "open_id",
      msgType: "interactive",
      content: JSON.stringify(card),
    });
  }

  /**
   * 发送候选人初筛结果卡片。
   *
   * 用途：阶段5 — 候选人回复初筛后推送给 HR，支持一键请求简历或跳过。
   *
   * @param receiveId - HR 飞书 open_id
   * @param sessionId - 关联审批会话 ID，写入按钮 value
   * @param screening - 初筛结构化结果
   * @param candidateName - 可选，候选人姓名（展示用）
   * @returns 无
   * @throws {Error} 飞书 API 调用失败（Mock 模式不抛出）
   */
  async sendScreeningCard(
    receiveId: string,
    sessionId: string,
    screening: ScreeningResult,
    candidateName?: string,
  ): Promise<void> {
    const card = buildScreeningCard(sessionId, screening, candidateName);
    await this.sendMessage({
      receiveId,
      receiveIdType: "open_id",
      msgType: "interactive",
      content: JSON.stringify(card),
    });
  }

  /**
   * 底层消息发送：优先走注入的 sender，其次真实 SDK，最后 Mock 日志。
   *
   * @param input - 飞书发消息参数
   * @returns 无
   * @throws {Error} 仅真实 SDK 模式且 API 失败时
   */
  private async sendMessage(input: LarkSendMessageInput): Promise<void> {
    if (this.sender) {
      await this.sender.sendMessage(input);
      return;
    }

    if (!this.enabled || !this.client) {
      console.log(
        `[Lark Mock ${input.msgType}] -> ${input.receiveId}:`,
        input.content,
      );
      return;
    }

    await this.client.im.message.create({
      params: { receive_id_type: input.receiveIdType as "open_id" },
      data: {
        receive_id: input.receiveId,
        msg_type: input.msgType,
        content: input.content,
      },
    });
  }
}

/**
 * 构建招聘审批飞书卡片 JSON。
 *
 * 用途：展示岗位信息、筛选标准、招呼草稿、匹配理由与风险，附三个操作按钮。
 *
 * @param session - 审批会话
 * @returns 飞书 interactive 卡片对象
 * @throws 无
 */
function buildApprovalCard(session: ApprovalRequest) {
  const { jobRequirement: job, greeting } = session;
  const criteriaText = job.screeningCriteria.map((c) => `• ${c}`).join("\n");
  const matchText = greeting.matchReasons.map((r) => `• ${r}`).join("\n") || "无";
  const riskText = greeting.riskFlags.map((r) => `⚠ ${r}`).join("\n") || "无";

  return {
    config: { wide_screen_mode: true },
    header: {
      title: { tag: "plain_text", content: `📋 招聘审批 — ${job.title}` },
      template: greeting.needsHumanReview ? "orange" : "blue",
    },
    elements: [
      {
        tag: "div",
        text: {
          tag: "lark_md",
          content: [
            `**岗位**：${job.title}`,
            `**技能**：${job.skills.join("、")}`,
            job.experienceYears != null ? `**经验**：${job.experienceYears}年` : "",
            job.location ? `**地点**：${job.location}` : "",
            job.businessDirection ? `**业务方向**：${job.businessDirection}` : "",
            job.salaryRange ? `**薪资**：${job.salaryRange}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      },
      { tag: "hr" },
      {
        tag: "div",
        text: {
          tag: "lark_md",
          content: `**筛选标准**\n${criteriaText}`,
        },
      },
      { tag: "hr" },
      {
        tag: "div",
        text: {
          tag: "lark_md",
          content: `**招呼草稿**\n> ${greeting.message}`,
        },
      },
      {
        tag: "div",
        text: {
          tag: "lark_md",
          content: `**匹配理由**\n${matchText}\n\n**风险提示**\n${riskText}${greeting.needsHumanReview ? "\n\n🔶 **需人工审核**" : ""}`,
        },
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            text: { tag: "plain_text", content: "✅ 确认发送" },
            type: "primary",
            value: { action: "confirm", sessionId: session.id },
          },
          {
            tag: "button",
            text: { tag: "plain_text", content: "✏️ 修改" },
            type: "default",
            value: { action: "modify", sessionId: session.id },
          },
          {
            tag: "button",
            text: { tag: "plain_text", content: "❌ 取消" },
            type: "danger",
            value: { action: "cancel", sessionId: session.id },
          },
        ],
      },
    ],
  };
}

/**
 * 构建候选人初筛结果飞书卡片 JSON。
 *
 * 用途：展示意向、技能匹配度、摘要与风险，附请求简历/跳过按钮。
 *
 * @param sessionId - 关联审批会话，写入按钮 value
 * @param screening - 初筛结果
 * @param candidateName - 可选展示名
 * @returns 飞书 interactive 卡片对象
 * @throws 无
 */
function buildScreeningCard(
  sessionId: string,
  screening: ScreeningResult,
  candidateName?: string,
) {
  const intentMap: Record<string, string> = {
    interested: "🟢 有意向",
    neutral: "🟡 中性",
    declined: "🔴 已拒绝",
    unclear: "⚪ 不明确",
  };

  return {
    config: { wide_screen_mode: true },
    header: {
      title: {
        tag: "plain_text",
        content: `🔍 候选人初筛 — ${candidateName ?? "未知"}`,
      },
      template: screening.needsHumanReview ? "orange" : "green",
    },
    elements: [
      {
        tag: "div",
        text: {
          tag: "lark_md",
          content: [
            `**意向**：${intentMap[screening.intent] ?? screening.intent}`,
            `**技能匹配度**：${screening.skillMatch}%`,
            screening.salaryMatch != null
              ? `**薪资匹配**：${screening.salaryMatch ? "是" : "否"}`
              : "",
            screening.locationMatch != null
              ? `**地点匹配**：${screening.locationMatch ? "是" : "否"}`
              : "",
            `**摘要**：${screening.summary}`,
            screening.riskFlags.length
              ? `**风险**：${screening.riskFlags.join("；")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      },
      {
        tag: "action",
        actions: [
          {
            tag: "button",
            text: { tag: "plain_text", content: "📄 请求简历（需候选人同意）" },
            type: "primary",
            value: { action: "request_resume", sessionId },
          },
          {
            tag: "button",
            text: { tag: "plain_text", content: "⏭ 跳过" },
            type: "default",
            value: { action: "skip_candidate", sessionId },
          },
        ],
      },
    ],
  };
}

export { buildApprovalCard, buildScreeningCard };
