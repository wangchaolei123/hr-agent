import type { FeishuConfig, FeishuSendResult } from "@openclaw-china/feishu-china";

/**
 * openclaw-china sidecar 通知载荷。
 *
 * 用途：阶段4 向飞书/企微/钉钉/QQ 推送审批或任务状态通知。
 */
export interface SidecarNotification {
  channel: "feishu" | "wecom" | "dingtalk" | "qq";
  recipientId: string;
  title: string;
  content: string;
  actions?: Array<{ label: string; action: string; payload?: Record<string, unknown> }>;
}

/** openclaw-china sidecar 对外接口 */
export interface OpenClawSidecar {
  isEnabled(): boolean;
  sendNotification(notification: SidecarNotification): Promise<void>;
}

/**
 * openclaw-china sidecar Mock 实现。
 *
 * 用途：未启用 sidecar 时的占位实现；仅打印日志，永不抛错，便于测试与降级。
 * 不嵌入 L2 进程，真实通道由 FeishuChinaSidecar 等实现负责。
 */
export class MockOpenClawSidecar implements OpenClawSidecar {
  private enabled: boolean;

  /**
   * @param enabled - 是否声明启用；Mock 实现仅用于日志展示，始终不发真实消息
   */
  constructor(enabled = false) {
    this.enabled = enabled;
  }

  /**
   * 是否声明启用 openclaw-china sidecar。
   *
   * @returns 构造时传入的 enabled 值
   * @throws 无
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 打印通知日志（不发真实消息）。
   *
   * 用途：禁用 sidecar 或测试环境下的占位行为。
   *
   * @param notification - 通道、接收者、标题、正文与可选操作按钮
   * @returns 无
   * @throws 无
   *
   * @example
   * await sidecar.sendNotification({
   *   channel: "feishu",
   *   recipientId: "ou_xxx",
   *   title: "招聘审批",
   *   content: "有新的招呼待确认",
   * });
   */
  async sendNotification(notification: SidecarNotification): Promise<void> {
    console.log(
      `[OpenClaw Sidecar Mock] ${notification.channel} -> ${notification.recipientId}: ${notification.title}`,
    );
  }
}

/**
 * 飞书渠道 sidecar 配置（阶段4 首个落地渠道）。
 *
 * 用途：FeishuChinaSidecar 凭此构造 @openclaw-china/feishu-china 调用所需的飞书应用配置。
 */
export interface FeishuChinaConfig {
  /** 飞书应用 App ID */
  appId: string;
  /** 飞书应用 App Secret */
  appSecret: string;
  /** 接收者 ID 类型，默认 open_id */
  receiveIdType?: "open_id" | "chat_id";
  /** 是否将 Markdown 以卡片形式发送，默认 false */
  sendMarkdownAsCard?: boolean;
}

/** 飞书主动发送入参（对齐 @openclaw-china/feishu-china 的 sendMessageFeishu） */
export interface FeishuSendParams {
  cfg: FeishuConfig;
  to: string;
  text: string;
  receiveIdType?: "open_id" | "chat_id";
}

/** 飞书主动发送函数抽象，测试时可注入 mock，避免加载真实插件模块 */
export type FeishuMessageSender = (
  params: FeishuSendParams,
) => Promise<FeishuSendResult>;

/**
 * 默认飞书发送实现：懒加载 @openclaw-china/feishu-china 的 sendMessageFeishu。
 *
 * 用途：仅在真实发送时才动态 import 插件模块（约 268KB），禁用/测试路径零开销。
 *
 * @param params - 飞书发送入参（cfg/to/text/receiveIdType）
 * @returns 飞书返回的 messageId 与 chatId
 * @throws {Error} 插件加载或飞书 API 调用失败
 */
const defaultFeishuSender: FeishuMessageSender = async (params) => {
  const mod = await import("@openclaw-china/feishu-china");
  return mod.sendMessageFeishu(params);
};

/**
 * 将 sidecar 配置转换为 @openclaw-china/feishu-china 所需的完整 FeishuConfig。
 *
 * 用途：补齐插件 schema 的默认字段，避免运行时缺字段。
 *
 * @param config - sidecar 飞书配置（仅需 appId/appSecret）
 * @returns 字段完整的 FeishuConfig 对象
 * @throws 无
 */
function toFeishuConfig(config: FeishuChinaConfig): FeishuConfig {
  return {
    enabled: true,
    appId: config.appId,
    appSecret: config.appSecret,
    connectionMode: "websocket",
    dmPolicy: "open",
    groupPolicy: "open",
    requireMention: false,
    sendMarkdownAsCard: config.sendMarkdownAsCard ?? false,
    historyLimit: 20,
    textChunkLimit: 4000,
    replyFinalOnly: true,
  };
}

/**
 * 将通知载荷渲染为飞书纯文本（主动消息不支持按钮，操作项降级为文本提示）。
 *
 * @param notification - sidecar 通知载荷
 * @returns 拼接后的文本正文
 * @throws 无
 */
function renderNotificationText(notification: SidecarNotification): string {
  const lines = [notification.title, "", notification.content];
  if (notification.actions && notification.actions.length > 0) {
    lines.push("", "可在飞书机器人对话内回复以下操作：");
    for (const action of notification.actions) {
      lines.push(`• ${action.label}`);
    }
  }
  return lines.filter((line) => line !== undefined).join("\n");
}

/**
 * openclaw-china 飞书渠道 sidecar 真实实现。
 *
 * 用途：阶段4 将 HR 审批/任务状态通知通过 @openclaw-china/feishu-china 主动推送到飞书。
 * 依赖：@openclaw-china/feishu-china 的 sendMessageFeishu（moltbot 为可选 peerDep，无需宿主）。
 */
export class FeishuChinaSidecar implements OpenClawSidecar {
  private cfg: FeishuConfig;
  private receiveIdType: "open_id" | "chat_id";
  private sender: FeishuMessageSender;

  /**
   * 创建飞书 sidecar。
   *
   * @param config - 飞书应用配置（appId/appSecret 等）
   * @param sender - 可选，主动发送实现；测试时注入 mock，默认走真实插件
   */
  constructor(
    config: FeishuChinaConfig,
    sender: FeishuMessageSender = defaultFeishuSender,
  ) {
    this.cfg = toFeishuConfig(config);
    this.receiveIdType = config.receiveIdType ?? "open_id";
    this.sender = sender;
  }

  /**
   * 是否具备发送条件（已配置 appId 与 appSecret）。
   *
   * @returns appId 与 appSecret 均非空时为 true
   * @throws 无
   */
  isEnabled(): boolean {
    return Boolean(this.cfg.appId && this.cfg.appSecret);
  }

  /**
   * 通过飞书渠道主动发送通知。
   *
   * 用途：HR 审批确认、任务执行成功/失败时推送文本通知。
   *
   * @param notification - 通知载荷；recipientId 为飞书 open_id 或 chat_id
   * @returns 无
   * @throws {Error} 飞书 API 调用失败（由调用方决定是否吞并）
   *
   * @example
   * await sidecar.sendNotification({
   *   channel: "feishu",
   *   recipientId: "ou_xxx",
   *   title: "✅ 招聘审批已确认",
   *   content: "已创建发送任务",
   * });
   */
  async sendNotification(notification: SidecarNotification): Promise<void> {
    await this.sender({
      cfg: this.cfg,
      to: notification.recipientId,
      text: renderNotificationText(notification),
      receiveIdType: this.receiveIdType,
    });
  }
}
