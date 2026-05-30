import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TaskQueue } from "@hr-agent/queue";
import type {
  BrowserExecutor,
  SendGreetingInput,
} from "@hr-agent/executor";
import type { ExecutorResult, JobRequirement } from "@hr-agent/shared";
import { TaskRunner } from "./task-runner.js";

/** 自定义 BrowserExecutor 假实现，证明 TaskRunner 已与具体 Mock 解耦 */
class FakeExecutor implements BrowserExecutor {
  sentGreetings: SendGreetingInput[] = [];

  async sendGreeting(input: SendGreetingInput): Promise<ExecutorResult> {
    this.sentGreetings.push(input);
    return {
      success: true,
      message: "fake sent",
      data: { platformMessageId: "fake-1" },
    };
  }

  async readMessages(): Promise<ExecutorResult> {
    return { success: true, data: { messages: [] } };
  }

  async requestResumeWithConsent(): Promise<ExecutorResult> {
    return { success: true };
  }

  async captureSnapshot(): Promise<ExecutorResult> {
    return { success: true };
  }
}

const job: JobRequirement = {
  title: "Java 开发",
  skills: ["Java"],
  screeningCriteria: ["Java"],
};

describe("TaskRunner 执行器解耦", () => {
  it("可注入任意 BrowserExecutor 实现并跑通 approved 任务", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "hr-agent-runner-test-"));
    const queue = new TaskQueue({ dbPath: join(tmpDir, "test.db") });
    const executor = new FakeExecutor();
    const runner = new TaskRunner(queue, executor);

    try {
      const task = queue.createTask({
        type: "send_greeting",
        platform: "mock",
        jobRequirement: job,
        candidate: { platform: "mock", name: "张三", skills: ["Java"] },
        greeting: {
          message: "您好",
          matchReasons: ["匹配"],
          riskFlags: [],
          needsHumanReview: false,
        },
      });
      queue.updateStatus(task.id, "approved", { approvedBy: "ou_hr" });

      const executed = await runner.executeApprovedTask(task.id);

      assert.equal(executed?.status, "done");
      assert.equal(executor.sentGreetings.length, 1);
      assert.equal(executor.sentGreetings[0]?.candidate.name, "张三");
    } finally {
      queue.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
