using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace AstralPath.Mcp;

/// <summary>
/// 学情快照：本地 MCP 服务器唯一的数据输入。字段与 App「账户 → 导出」同口径，
/// 只含本机学习数据，不触网。所有工具复用 AstralPath.Core 的确定性公式，
/// 不新增业务逻辑，也不接受调用方传入分数或 cleared。
/// </summary>
public sealed class McpSnapshot
{
    public string StudentId { get; set; } = "local";
    public string? DisplayName { get; set; }
    public int GraphVersion { get; set; } = 2;
    public string? GeneratedAt { get; set; }

    /// <summary>知识点掌握：score 为 0–1 的 impact-v2 口径掌握度。</summary>
    public List<McpKp> Kps { get; set; } = new();

    /// <summary>知识债边（先修 / 迁移缺口）。</summary>
    public List<McpEdge> Edges { get; set; } = new();

    public McpPlan? Plan { get; set; }
    public List<McpAttempt> Attempts { get; set; } = new();

    /// <summary>销账状态（按 kp 存；只能由 SaleStateMachine 推进）。</summary>
    public Dictionary<string, McpSaleState> SaleStates { get; set; } = new();

    public McpConsentFlags Consent { get; set; } = new();
}

public sealed class McpKp
{
    public string KpId { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>0–1 掌握度（impact-v2 口径）。</summary>
    public double Score { get; set; }
    public double RecentAcc { get; set; }
    public double Sev { get; set; }
    public double SelfConf { get; set; }
    public int Attempts { get; set; }
    public int Successes { get; set; }
}

public sealed class McpEdge
{
    public string FromKp { get; set; } = "";
    public string ToKp { get; set; } = "";
    public string? FromName { get; set; }
    public string? ToName { get; set; }
    public double Weight { get; set; } = 1.0;
    /// <summary>prerequisite | transfer_gap</summary>
    public string EdgeType { get; set; } = "prerequisite";
    public int Freq { get; set; }
    public int DownstreamCount { get; set; }
    public double? ScoreFrom { get; set; }
    public double? ScoreTo { get; set; }
    public string Status { get; set; } = "open";
}

public sealed class McpPlan
{
    public int DayBudgetMin { get; set; } = 40;
    public int HorizonDays { get; set; } = 14;
    public int CurrentDay { get; set; } = 1;
    public string? GeneratedAt { get; set; }
    public List<McpPlanDay> Days { get; set; } = new();
}

public sealed class McpPlanDay
{
    public int Day { get; set; }
    public List<McpPlanItem> Items { get; set; } = new();
}

public sealed class McpPlanItem
{
    public string Id { get; set; } = "";
    public string KpId { get; set; } = "";
    public string KpName { get; set; } = "";
    public string Type { get; set; } = "drill";
    public int Difficulty { get; set; } = 2;
    public int EstMin { get; set; } = 10;
    public string Why { get; set; } = "";
    public List<string> DebtRef { get; set; } = new();
    public string? FromKpName { get; set; }
    public string Status { get; set; } = "pending";
}

public sealed class McpAttempt
{
    public string Id { get; set; } = "";
    public string KpId { get; set; } = "";
    public string? QuestionId { get; set; }
    public bool Correct { get; set; }
    public double Accuracy { get; set; }
    public int SelfConf { get; set; }
    public int? LatencyMs { get; set; }
    public string OccurredAt { get; set; } = "";
}

public sealed class McpSaleState
{
    public string Status { get; set; } = "open";
    public int Streak { get; set; }
    public int Attempts { get; set; }
    public int WeightedScorePct { get; set; }
}

public sealed class McpConsentFlags
{
    /// <summary>学生是否授权教师只读查看（撤销即时生效）。</summary>
    public bool TeacherShared { get; set; }
}

public static class McpJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        PropertyNameCaseInsensitive = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
    };

    /// <summary>MCP 协议报文（JSON-RPC）用：字段名保持协议原样（camelCase），不做 snake_case 转换。</summary>
    public static readonly JsonSerializerOptions ProtocolOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
    };

    public static string Serialize(object value) => JsonSerializer.Serialize(value, Options);
}

/// <summary>本地 MCP 服务器的文件边界：快照 / 同意令牌 / 审计日志，全部在本机数据目录内。</summary>
public sealed class McpPaths
{
    public string StateFile { get; init; } = "";
    public string ConsentFile { get; init; } = "";
    public string AuditFile { get; init; } = "";

    public static McpPaths InDirectory(string dir)
    {
        Directory.CreateDirectory(dir);
        return new McpPaths
        {
            StateFile = Path.Combine(dir, "mcp-state.json"),
            ConsentFile = Path.Combine(dir, "mcp-consent.json"),
            AuditFile = Path.Combine(dir, "mcp-audit.jsonl"),
        };
    }

    public static McpPaths Default()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_MCP_DIR");
        var dir = string.IsNullOrWhiteSpace(env)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AstralPath.Monolith", "mcp")
            : env!;
        return InDirectory(dir);
    }
}
