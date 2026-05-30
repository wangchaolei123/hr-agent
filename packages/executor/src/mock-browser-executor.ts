import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  BrowserExecutor,
  CaptureSnapshotInput,
  ReadMessagesInput,
  RequestResumeInput,
  SendGreetingInput,
} from "./types.js";

/** MockBrowserExecutor 构造选项 */
export interface MockBrowserExecutorOptions {
  /** 快照 JSON 写入目录，默认 ./data/snapshots */
  snapshotDir?: string;
  /** 模拟失败概率 0–1，默认 0 */
  failureRate?: number;
}

/**
 * Mock 浏览器执行器。
 *
 * 用途：MVP 全链路验证 — 模拟发送招呼、读消息、请求简历与截图，不写真实平台。
 * 对外入口：sendGreeting / readMessages / requestResumeWithConsent / captureSnapshot。
 */
export class MockBrowserExecutor implements BrowserExecutor {
  private snapshotDir: string;
  private failureRate: number;
  private sentGreetings: SendGreetingInput[] = [];
  private messages: Map<string, string[]> = new Map();

  /**
   * @param options.snapshotDir - 快照目录
   * @param options.failureRate - 随机失败概率，用于测试失败路径
   */
  constructor(options: MockBrowserExecutorOptions = {}) {
    this.snapshotDir = options.snapshotDir ?? "./data/snapshots";
    this.failureRate = options.failureRate ?? 0;
    mkdirSync(this.snapshotDir, { recursive: true });
  }

  /**
   * 获取已发送的招呼记录（测试断言用）。
   *
   * @returns 发送历史副本
   * @throws 无
   */
  getSentGreetings(): SendGreetingInput[] {
    return [...this.sentGreetings];
  }

  /**
   * 注入模拟候选人回复（测试用）。
   *
   * @param candidateId - 候选人 id 或 platformUserId
   * @param message - 回复文本
   * @returns 无
   * @throws 无
   */
  injectReply(candidateId: string, message: string): void {
    const existing = this.messages.get(candidateId) ?? [];
    existing.push(message);
    this.messages.set(candidateId, existing);
  }

  /** 按 failureRate 判定是否模拟失败 */
  private shouldFail(): boolean {
    return Math.random() < this.failureRate;
  }

  /**
   * 将执行数据写入 JSON 快照文件。
   *
   * @param label - 文件名前缀
   * @param data - 可序列化对象
   * @returns 快照文件绝对/相对路径
   * @throws 无
   */
  private writeSnapshot(label: string, data: unknown): string {
    const filename = `${label}-${randomUUID().slice(0, 8)}.json`;
    const filepath = join(this.snapshotDir, filename);
    writeFileSync(filepath, JSON.stringify(data, null, 2), "utf-8");
    return filepath;
  }

  /**
   * 模拟向候选人发送招呼语。
   *
   * @param input - 平台、候选人、话术与岗位
   * @returns success=true 时含 snapshotPath 与 platformMessageId
   * @throws 无
   */
  async sendGreeting(input: SendGreetingInput) {
    if (this.shouldFail()) {
      return {
        success: false,
        error: "Mock 执行失败：模拟网络错误",
      };
    }

    this.sentGreetings.push(input);
    const snapshotPath = this.writeSnapshot("greeting", {
      platform: input.platform,
      candidate: input.candidate,
      message: input.greeting.message,
      sentAt: new Date().toISOString(),
    });

    return {
      success: true,
      message: `[Mock] 已向 ${input.candidate.name ?? input.candidate.platformUserId ?? "候选人"} 发送招呼`,
      data: { platformMessageId: randomUUID() },
      snapshotPath,
    };
  }

  /**
   * 模拟读取候选人与 HR 的消息列表。
   *
   * @param input - 平台与候选人标识
   * @returns messages 数组；可通过 injectReply 预置
   * @throws 无
   */
  async readMessages(input: ReadMessagesInput) {
    const key =
      input.candidate.id ??
      input.candidate.platformUserId ??
      "unknown";
    const messages = this.messages.get(key) ?? [];

    return {
      success: true,
      data: { messages },
      snapshotPath: this.writeSnapshot("messages", { key, messages }),
    };
  }

  /**
   * 模拟请求候选人简历（须 consentConfirmed=true）。
   *
   * 用途：同意制简历收集 — 未获明确同意时拒绝执行。
   *
   * @param input.consentConfirmed - 必须为 true 才执行
   * @returns 成功或错误原因
   * @throws 无
   */
  async requestResumeWithConsent(input: RequestResumeInput) {
    if (!input.consentConfirmed) {
      return {
        success: false,
        error: "候选人未明确同意，禁止请求简历",
      };
    }

    if (this.shouldFail()) {
      return {
        success: false,
        error: "Mock 执行失败：简历请求超时",
      };
    }

    return {
      success: true,
      message: `[Mock] 已向 ${input.candidate.name ?? "候选人"} 请求简历（已获同意）`,
      data: { resumeRequestId: randomUUID() },
      snapshotPath: this.writeSnapshot("resume-request", {
        candidate: input.candidate,
        requestedAt: new Date().toISOString(),
      }),
    };
  }

  /**
   * 模拟捕获页面/会话快照。
   *
   * @param input - 平台、可选候选人与标签
   * @returns 含 snapshotPath 的成功结果
   * @throws 无
   */
  async captureSnapshot(input: CaptureSnapshotInput) {
    const snapshotPath = this.writeSnapshot(
      input.label ?? "snapshot",
      {
        platform: input.platform,
        candidate: input.candidate,
        capturedAt: new Date().toISOString(),
      },
    );

    return {
      success: true,
      snapshotPath,
      data: { capturedAt: new Date().toISOString() },
    };
  }
}
