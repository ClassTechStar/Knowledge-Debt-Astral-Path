namespace AstralPath.Mcp;

public sealed record McpToolDefinition(
    string Name,
    string Description,
    string InputSchema,
    bool ReadOnly,
    bool Idempotent);

/// <summary>
/// 首版 10 个工具，全部复用 AstralPath.Core 的确定性公式，不新增业务逻辑。
/// 永不上 MCP：set_cleared（销账只由 SaleStateMachine 写）、任何写分接口、改公式常数的接口。
/// </summary>
public static class McpToolCatalog
{
    private const string SnapshotProp =
        "\"snapshot\":{\"type\":\"object\",\"description\":\"可选：内联学情快照；缺省读取本机 mcp-state.json\"}";

    public static readonly IReadOnlyList<McpToolDefinition> All = new List<McpToolDefinition>
    {
        new(
            "diagnose",
            "读取学情快照，按 impact-v2 公式返回红边（命中的知识债边）与 impact。只读，不修改任何数据；分数与影响分只能由公式计算。",
            "{\"type\":\"object\",\"properties\":{\"top_n\":{\"type\":\"integer\",\"minimum\":1,\"maximum\":20,\"default\":5}," + SnapshotProp + "},\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "explain_edge",
            "解释某条债边的公式依据：给出 readiness / gap / weight / cross_factor / cascade / volume 各项分值与 impact（impact-v2）。只读。",
            "{\"type\":\"object\",\"properties\":{\"from_kp\":{\"type\":\"string\"},\"to_kp\":{\"type\":\"string\"}," + SnapshotProp + "},\"required\":[\"from_kp\",\"to_kp\"],\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "build_plan",
            "根据红边生成 14 天修复计划并返回 K1–K5 约束校验结果（PlannerBuilder / PlannerConstraintChecker）。变更类：必须带 consent_token；不得指定 cleared——销账只能由 SaleStateMachine 计算；会写入本地快照的 plan 字段。",
            "{\"type\":\"object\",\"properties\":{\"horizon_days\":{\"type\":\"integer\",\"minimum\":1,\"maximum\":30,\"default\":14},\"day_budget_min\":{\"type\":\"integer\",\"minimum\":10,\"maximum\":180,\"default\":40},\"consent_token\":{\"type\":\"string\"}},\"required\":[\"consent_token\"],\"additionalProperties\":false}",
            ReadOnly: false,
            Idempotent: false),

        new(
            "today",
            "返回今日 ≤3 项任务与 1–5 信心量表说明（按 QuestionScheduler 优先级排序）。只读。",
            "{\"type\":\"object\",\"properties\":{" + SnapshotProp + "},\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "record_attempt",
            "记录一次作答（知识点、题号、对错、1–5 信心）。变更类：必须带 consent_token；不得传入分数或 accuracy——分数由公式计算；cleared 只在 ≥3 次作答且连续 2 次达标后由 SaleStateMachine 给出。",
            "{\"type\":\"object\",\"properties\":{\"kp_id\":{\"type\":\"string\"},\"question_id\":{\"type\":\"string\"},\"correct\":{\"type\":\"boolean\"},\"self_conf\":{\"type\":\"integer\",\"minimum\":1,\"maximum\":5},\"latency_ms\":{\"type\":\"integer\",\"minimum\":0},\"occurred_at\":{\"type\":\"string\"},\"consent_token\":{\"type\":\"string\"}},\"required\":[\"kp_id\",\"correct\",\"self_conf\",\"consent_token\"],\"additionalProperties\":false}",
            ReadOnly: false,
            Idempotent: false),

        new(
            "report",
            "返回学习报告与近七日趋势（作答数、正确率、薄弱知识点、销账进度）。只读。",
            "{\"type\":\"object\",\"properties\":{" + SnapshotProp + "},\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "teacher_view",
            "教师只读视图：仅当快照 consent.teacher_shared=true 时可用，撤销即时生效；不含作答明细。只读。",
            "{\"type\":\"object\",\"properties\":{" + SnapshotProp + "},\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "export_state",
            "导出学情快照（与 App「账户 → 导出」同口径，含快照与销账状态）。只读。",
            "{\"type\":\"object\",\"properties\":{" + SnapshotProp + "},\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "handoff",
            "危机词检测与转人工资源：命中危机词返回 R0 资源（全国统一心理援助热线 12356、110/120 等）。只读；危机 R0 优先于任何工具调用。",
            "{\"type\":\"object\",\"properties\":{\"text\":{\"type\":\"string\"}},\"required\":[\"text\"],\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),

        new(
            "capabilities",
            "返回本端能力矩阵（Web/Windows/Android WebView/Android 原生/鸿蒙 × OCR/相机/云调用/本地 MCP/更新/导出）与可用工具清单；明确 set_cleared 不存在。只读。",
            "{\"type\":\"object\",\"properties\":{},\"additionalProperties\":false}",
            ReadOnly: true,
            Idempotent: true),
    };

    public static McpToolDefinition? Find(string name)
        => All.FirstOrDefault(t => string.Equals(t.Name, name, StringComparison.Ordinal));
}
