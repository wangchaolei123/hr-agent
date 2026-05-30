# 中文注释规范（详细参考）

## 必须注释的范围

| 必须 | 可不写 |
|------|--------|
| 函数、方法 | 单行 getter/setter（仅透传字段） |
| 类、接口、类型别名 | 测试用例中的 trivial helper |
| 导出常量、枚举 | 自解释的单行 lambda（仍建议写） |
| 公共 API、路由处理器 | |

**新建或修改**上述代码时，注释与代码同一次提交，不得事后补。

## 注释必含项

1. **用途** — 解决什么问题、在什么场景调用
2. **参数** — 名称、类型、含义、约束（可选/默认值）
3. **返回值** — 类型与含义；无返回值写「无」
4. **异常/错误** — 可能抛出的错误或失败条件（无则写「无」）
5. **用法** — 一行调用示例或典型流程（复杂逻辑可多行）

## 语言与格式

按项目语言使用对应文档块，**正文一律简体中文**：

### Python

```python
def calc_overtime_hours(work_minutes: int, standard_minutes: int = 480) -> float:
    """
    计算加班时长（小时）。

    用途：将实际工作分钟数减去标准工时，得到加班部分并换算为小时。

    参数：
        work_minutes: 实际工作分钟数，须 >= 0
        standard_minutes: 标准工时（分钟），默认 480（8 小时）

    返回：
        加班小时数；未加班时返回 0.0

    异常：
        ValueError: work_minutes 或 standard_minutes 为负数

    用法：
        >>> calc_overtime_hours(540)
        1.0
    """
```

### TypeScript / JavaScript

```typescript
/**
 * 根据员工 ID 拉取考勤摘要。
 *
 * 用途：供 HR 仪表盘展示当月出勤概况。
 *
 * @param employeeId - 员工唯一标识，非空字符串
 * @param month - 查询月份，格式 YYYY-MM
 * @returns 考勤摘要；员工不存在时返回 null
 * @throws {ApiError} 网络或鉴权失败
 *
 * @example
 * const summary = await fetchAttendanceSummary('E001', '2026-05');
 */
async function fetchAttendanceSummary(
  employeeId: string,
  month: string,
): Promise<AttendanceSummary | null> {
```

### Java / Kotlin / C# / Go

使用各语言标准文档注释（Javadoc、KDoc、XML doc、`//` 块），字段名用中文说明：

```go
// ParseLeaveRequest 解析请假申请 JSON 并校验必填字段。
//
// 用途：HTTP 层入参统一校验，通过后交给业务层。
// 参数：raw - 请求体原始字节
// 返回：解析后的 LeaveRequest；校验失败返回 error
// 用法：req, err := ParseLeaveRequest(body)
func ParseLeaveRequest(raw []byte) (*LeaveRequest, error) {
```

## 禁止写法

- 只重复函数名：`// 获取用户` 对应 `getUser()`
- 英文注释代替中文说明
- 参数/返回值与类型签名完全重复且无业务含义
- 大段注释描述「如何改代码」而非「做什么、怎么用」

## 类与模块

类/模块顶部用 2–4 句中文说明职责、主要对外入口、依赖关系：

```python
"""
员工考勤汇总服务。

用途：聚合打卡、请假、加班记录，生成月度报表。
对外入口：AttendanceService.summarize_month()
依赖：LeaveRepository、ClockRecordRepository
"""
```
