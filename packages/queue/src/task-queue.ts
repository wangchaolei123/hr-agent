import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type {
  AuditLog,
  JobRequirement,
  Candidate,
  GreetingOutput,
  RateLimitResult,
  TaskRecord,
  TaskStatus,
  TaskType,
  Platform,
} from "@hr-agent/shared";
import {
  TaskRecordSchema,
  AuditLogSchema,
  TaskStatusSchema,
} from "@hr-agent/shared";

/** TaskQueue 构造选项 */
export interface TaskQueueOptions {
  dbPath: string;
  rateLimitPerMinute?: number;
}

interface TaskRow {
  id: string;
  type: string;
  status: string;
  platform: string;
  job_requirement: string;
  candidate: string | null;
  greeting: string | null;
  payload: string | null;
  result: string | null;
  snapshot_path: string | null;
  approved_by: string | null;
  approved_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface AuditRow {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  resource_type: string;
  resource_id: string;
  details: string | null;
  rate_limit_result: string | null;
}

interface RateLimitRow {
  window_start: string;
  count: number;
}

/**
 * 将 SQLite tasks 表行映射为 TaskRecord 并做 zod 校验。
 *
 * @param row - 数据库原始行
 * @returns 校验通过的 TaskRecord
 * @throws Zod 解析失败时抛出
 */
function rowToTask(row: TaskRow): TaskRecord {
  return TaskRecordSchema.parse({
    id: row.id,
    type: row.type,
    status: row.status,
    platform: row.platform,
    jobRequirement: JSON.parse(row.job_requirement),
    candidate: row.candidate ? JSON.parse(row.candidate) : undefined,
    greeting: row.greeting ? JSON.parse(row.greeting) : undefined,
    payload: row.payload ? JSON.parse(row.payload) : undefined,
    result: row.result ? JSON.parse(row.result) : undefined,
    snapshotPath: row.snapshot_path ?? undefined,
    approvedBy: row.approved_by ?? undefined,
    approvedAt: row.approved_at ?? undefined,
    failureReason: row.failure_reason ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

/**
 * SQLite 任务队列与限流器。
 *
 * 用途：MVP 不接 Redis，用 SQLite 实现任务 CRUD、分钟级限流与审计日志。
 * 对外入口：createTask / updateStatus / consumeRateLimit / writeAuditLog。
 */
export class TaskQueue {
  private db: Database.Database;
  private rateLimitPerMinute: number;

  /**
   * 打开 SQLite 数据库并初始化表结构。
   *
   * @param options.dbPath - 数据库文件路径
   * @param options.rateLimitPerMinute - 每分钟最大执行任务数，默认 10
   */
  constructor(options: TaskQueueOptions) {
    this.db = new Database(options.dbPath);
    this.rateLimitPerMinute = options.rateLimitPerMinute ?? 10;
    this.initSchema();
  }

  /** 创建 tasks、audit_logs、rate_limit_windows 表及索引 */
  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        platform TEXT NOT NULL DEFAULT 'mock',
        job_requirement TEXT NOT NULL,
        candidate TEXT,
        greeting TEXT,
        payload TEXT,
        result TEXT,
        snapshot_path TEXT,
        approved_by TEXT,
        approved_at TEXT,
        failure_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        details TEXT,
        rate_limit_result TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp);

      CREATE TABLE IF NOT EXISTS rate_limit_windows (
        window_start TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  /**
   * 创建新任务，初始状态为 pending。
   *
   * @param input.type - 任务类型（send_greeting 等）
   * @param input.platform - 招聘平台，默认 mock
   * @param input.jobRequirement - 关联岗位
   * @param input.candidate - 可选候选人
   * @param input.greeting - 可选招呼话术
   * @param input.payload - 可选扩展载荷
   * @returns 新建的任务记录
   * @throws 无
   */
  createTask(input: {
    type: TaskType;
    platform?: Platform;
    jobRequirement: JobRequirement;
    candidate?: Candidate;
    greeting?: GreetingOutput;
    payload?: Record<string, unknown>;
  }): TaskRecord {
    const now = new Date().toISOString();
    const id = randomUUID();
    const stmt = this.db.prepare(`
      INSERT INTO tasks (id, type, status, platform, job_requirement, candidate, greeting, payload, created_at, updated_at)
      VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.type,
      input.platform ?? "mock",
      JSON.stringify(input.jobRequirement),
      input.candidate ? JSON.stringify(input.candidate) : null,
      input.greeting ? JSON.stringify(input.greeting) : null,
      input.payload ? JSON.stringify(input.payload) : null,
      now,
      now,
    );
    return this.getTask(id)!;
  }

  /**
   * 按 ID 查询任务。
   *
   * @param id - 任务 UUID
   * @returns 任务记录；不存在时 null
   * @throws 无
   */
  getTask(id: string): TaskRecord | null {
    const row = this.db
      .prepare("SELECT * FROM tasks WHERE id = ?")
      .get(id) as TaskRow | undefined;
    return row ? rowToTask(row) : null;
  }

  /**
   * 更新任务状态及可选扩展字段。
   *
   * @param id - 任务 UUID
   * @param status - 新状态，经 TaskStatusSchema 校验
   * @param extra - 可选：审批人、失败原因、结果、快照路径
   * @returns 更新后的任务；不存在时 null
   * @throws Zod 状态非法时抛出
   */
  updateStatus(
    id: string,
    status: TaskStatus,
    extra?: {
      approvedBy?: string;
      failureReason?: string;
      result?: Record<string, unknown>;
      snapshotPath?: string;
    },
  ): TaskRecord | null {
    const now = new Date().toISOString();
    const task = this.getTask(id);
    if (!task) return null;

    TaskStatusSchema.parse(status);

    const stmt = this.db.prepare(`
      UPDATE tasks SET
        status = ?,
        updated_at = ?,
        approved_by = COALESCE(?, approved_by),
        approved_at = CASE WHEN ? = 'approved' THEN ? ELSE approved_at END,
        failure_reason = COALESCE(?, failure_reason),
        result = COALESCE(?, result),
        snapshot_path = COALESCE(?, snapshot_path)
      WHERE id = ?
    `);
    stmt.run(
      status,
      now,
      extra?.approvedBy ?? null,
      status,
      status === "approved" ? now : null,
      extra?.failureReason ?? null,
      extra?.result ? JSON.stringify(extra.result) : null,
      extra?.snapshotPath ?? null,
      id,
    );
    return this.getTask(id);
  }

  /**
   * 列出任务，按创建时间倒序。
   *
   * @param filter.status - 可选，按状态筛选
   * @param filter.limit - 可选，最大条数
   * @returns 任务数组
   * @throws 无
   */
  listTasks(filter?: { status?: TaskStatus; limit?: number }): TaskRecord[] {
    let sql = "SELECT * FROM tasks";
    const params: unknown[] = [];
    if (filter?.status) {
      sql += " WHERE status = ?";
      params.push(filter.status);
    }
    sql += " ORDER BY created_at DESC";
    if (filter?.limit) {
      sql += " LIMIT ?";
      params.push(filter.limit);
    }
    const rows = this.db.prepare(sql).all(...params) as TaskRow[];
    return rows.map(rowToTask);
  }

  /**
   * 检查当前分钟窗口是否还有限流配额（不消耗计数）。
   *
   * @returns 限流结果：allowed、remaining、resetAt、reason
   * @throws 无
   */
  checkRateLimit(): RateLimitResult {
    const now = new Date();
    const windowStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      now.getHours(),
      now.getMinutes(),
    ).toISOString();

    const resetAt = new Date(
      new Date(windowStart).getTime() + 60_000,
    ).toISOString();

    const row = this.db
      .prepare("SELECT count FROM rate_limit_windows WHERE window_start = ?")
      .get(windowStart) as RateLimitRow | undefined;

    const count = row?.count ?? 0;
    const remaining = Math.max(0, this.rateLimitPerMinute - count);

    if (count >= this.rateLimitPerMinute) {
      return {
        allowed: false,
        remaining: 0,
        resetAt,
        reason: `已达每分钟上限 ${this.rateLimitPerMinute} 次`,
      };
    }
    return { allowed: true, remaining, resetAt };
  }

  /**
   * 消耗一次限流配额并返回最新限流状态。
   *
   * 用途：TaskRunner 执行任务前调用；已达上限时不递增计数。
   *
   * @returns 限流结果
   * @throws 无
   */
  consumeRateLimit(): RateLimitResult {
    const check = this.checkRateLimit();
    if (!check.allowed) return check;

    const now = new Date();
    const windowStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      now.getHours(),
      now.getMinutes(),
    ).toISOString();

    this.db
      .prepare(
        `INSERT INTO rate_limit_windows (window_start, count) VALUES (?, 1)
         ON CONFLICT(window_start) DO UPDATE SET count = count + 1`,
      )
      .run(windowStart);

    return {
      ...check,
      remaining: Math.max(0, check.remaining - 1),
    };
  }

  /**
   * 写入一条审计日志。
   *
   * @param input - 不含 id/timestamp 的审计字段
   * @returns 完整 AuditLog（含生成的 id 与时间戳）
   * @throws Zod 校验失败时抛出
   */
  writeAuditLog(input: Omit<AuditLog, "id" | "timestamp">): AuditLog {
    const log = AuditLogSchema.parse({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      ...input,
    });
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, timestamp, actor, action, resource_type, resource_id, details, rate_limit_result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        log.id,
        log.timestamp,
        log.actor,
        log.action,
        log.resourceType,
        log.resourceId,
        log.details ? JSON.stringify(log.details) : null,
        log.rateLimitResult ? JSON.stringify(log.rateLimitResult) : null,
      );
    return log;
  }

  /**
   * 查询审计日志，按时间倒序。
   *
   * @param limit - 最大条数，默认 100
   * @returns 审计日志数组
   * @throws 无
   */
  listAuditLogs(limit = 100): AuditLog[] {
    const rows = this.db
      .prepare("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?")
      .all(limit) as AuditRow[];
    return rows.map((row) =>
      AuditLogSchema.parse({
        id: row.id,
        timestamp: row.timestamp,
        actor: row.actor,
        action: row.action,
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        details: row.details ? JSON.parse(row.details) : undefined,
        rateLimitResult: row.rate_limit_result
          ? JSON.parse(row.rate_limit_result)
          : undefined,
      }),
    );
  }

  /** 关闭 SQLite 连接，进程退出前调用 */
  close(): void {
    this.db.close();
  }
}
