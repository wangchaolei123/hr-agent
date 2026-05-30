import type {
  Candidate,
  ExecutorResult,
  GreetingOutput,
  JobRequirement,
  Platform,
} from "@hr-agent/shared";

/** 发送招呼任务的入参 */
export interface SendGreetingInput {
  platform: Platform;
  candidate: Candidate;
  greeting: GreetingOutput;
  jobRequirement: JobRequirement;
}

/** 读取候选人消息的入参 */
export interface ReadMessagesInput {
  platform: Platform;
  candidate: Candidate;
}

/** 请求简历的入参（须候选人明确同意） */
export interface RequestResumeInput {
  platform: Platform;
  candidate: Candidate;
  consentConfirmed: boolean;
}

/** 页面/状态截图的入参 */
export interface CaptureSnapshotInput {
  platform: Platform;
  candidate?: Candidate;
  label?: string;
}

/**
 * 浏览器执行器接口。
 *
 * 用途：抽象 BOSS/智联等平台操作；MVP 由 MockBrowserExecutor 实现，
 * 后续可替换为 Playwright/OpenClaw 等真实实现。
 */
export interface BrowserExecutor {
  /** @see MockBrowserExecutor.sendGreeting */
  sendGreeting(input: SendGreetingInput): Promise<ExecutorResult>;
  /** @see MockBrowserExecutor.readMessages */
  readMessages(input: ReadMessagesInput): Promise<ExecutorResult>;
  /** @see MockBrowserExecutor.requestResumeWithConsent */
  requestResumeWithConsent(input: RequestResumeInput): Promise<ExecutorResult>;
  /** @see MockBrowserExecutor.captureSnapshot */
  captureSnapshot(input: CaptureSnapshotInput): Promise<ExecutorResult>;
}
