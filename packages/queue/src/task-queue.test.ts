import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TaskQueue } from "./task-queue.js";

describe("TaskQueue", () => {
  let tmpDir: string;
  let queue: TaskQueue;

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "hr-agent-test-"));
    queue = new TaskQueue({ dbPath: join(tmpDir, "test.db"), rateLimitPerMinute: 2 });
  });

  after(() => {
    queue.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates task with pending status", () => {
    const task = queue.createTask({
      type: "send_greeting",
      jobRequirement: {
        title: "Java 开发",
        skills: ["Java"],
        screeningCriteria: ["熟悉 Java"],
      },
    });
    assert.equal(task.status, "pending");
    assert.equal(task.jobRequirement.title, "Java 开发");
  });

  it("transitions task status", () => {
    const task = queue.createTask({
      type: "send_greeting",
      jobRequirement: {
        title: "Go 开发",
        skills: ["Go"],
        screeningCriteria: ["熟悉 Go"],
      },
    });
    const approved = queue.updateStatus(task.id, "approved", { approvedBy: "hr-001" });
    assert.equal(approved?.status, "approved");
    assert.equal(approved?.approvedBy, "hr-001");
    assert.ok(approved?.approvedAt);
  });

  it("enforces rate limit", () => {
    const q = new TaskQueue({ dbPath: join(tmpDir, "rate.db"), rateLimitPerMinute: 1 });
    try {
      const first = q.consumeRateLimit();
      assert.equal(first.allowed, true);
      assert.equal(first.remaining, 0);
      const second = q.consumeRateLimit();
      assert.equal(second.allowed, false);
    } finally {
      q.close();
    }
  });

  it("writes audit log", () => {
    const logs = queue.listAuditLogs();
    const before = logs.length;
    queue.writeAuditLog({
      actor: "system",
      action: "task_created",
      resourceType: "task",
      resourceId: "test-id",
    });
    assert.equal(queue.listAuditLogs().length, before + 1);
  });
});
