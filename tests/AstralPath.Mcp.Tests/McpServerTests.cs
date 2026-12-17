using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Xunit;

namespace AstralPath.Mcp.Tests;

internal sealed class McpHarness : IDisposable
{
    public string Dir { get; }
    public McpPaths Paths { get; }
    public McpServer Server { get; }

    public McpHarness(McpSnapshot? snapshot = null, bool withState = true)
    {
        Dir = Path.Combine(Path.GetTempPath(), "astralpath-mcp-tests", Guid.NewGuid().ToString("N"));
        Paths = McpPaths.InDirectory(Dir);
        if (withState) WriteState(snapshot ?? SampleSnapshot());
        Server = new McpServer(new McpToolHandler(Paths));
    }

    public static McpSnapshot SampleSnapshot(bool teacherShared = false) => new()
    {
        StudentId = "stu-mcp-1",
        DisplayName = "小星",
        GraphVersion = 2,
        GeneratedAt = "2026-12-17T10:00:00Z",
        Kps = new List<McpKp>
        {
            new() { KpId = "kp-add", Name = "加法", Score = 0.85, RecentAcc = 0.9, Sev = 0.1, SelfConf = 4, Attempts = 5, Successes = 4 },
            new() { KpId = "kp-frac", Name = "分数", Score = 0.20, RecentAcc = 0.3, Sev = 0.8, SelfConf = 2, Attempts = 4, Successes = 1 },
        },
        Edges = new List<McpEdge>
        {
            new() { FromKp = "kp-add", ToKp = "kp-frac", Weight = 1.0, EdgeType = "prerequisite", Freq = 2, DownstreamCount = 3 },
        },
        Consent = new McpConsentFlags { TeacherShared = teacherShared },
    };

    public void WriteState(McpSnapshot snap) => File.WriteAllText(Paths.StateFile, McpJson.Serialize(snap));

    public McpSnapshot ReadState()
        => JsonSerializer.Deserialize<McpSnapshot>(File.ReadAllText(Paths.StateFile), McpJson.Options)!;

    public string StateHash() => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(Paths.StateFile)));

    public string IssueToken() => new McpConsentStore(Paths.ConsentFile).Issue();

    public async Task<string> SendAsync(string method, object? parameters = null, int id = 1)
    {
        var payload = parameters is null
            ? new Dictionary<string, object?> { ["jsonrpc"] = "2.0", ["id"] = id, ["method"] = method }
            : new Dictionary<string, object?> { ["jsonrpc"] = "2.0", ["id"] = id, ["method"] = method, ["params"] = parameters };
        var line = JsonSerializer.Serialize(payload);
        var resp = await Server.HandleLineAsync(line);
        Assert.NotNull(resp);
        return resp!;
    }

    public async Task<(bool IsError, string Text)> CallToolAsync(string name, Dictionary<string, object?>? args = null)
    {
        var resp = await SendAsync("tools/call", new Dictionary<string, object?> { ["name"] = name, ["arguments"] = args ?? new Dictionary<string, object?>() });
        using var doc = JsonDocument.Parse(resp);
        var result = doc.RootElement.GetProperty("result");
        var isError = result.GetProperty("isError").GetBoolean();
        var text = result.GetProperty("content")[0].GetProperty("text").GetString() ?? "";
        return (isError, text);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(Dir)) Directory.Delete(Dir, recursive: true);
        }
        catch (IOException ex)
        {
            _ = ex.Message; // 临时目录清理失败不影响断言结果
        }
    }
}

public sealed class McpProtocolTests
{
    [Fact]
    public async Task Initialize_ReturnsProtocolVersion_AndServerInfo()
    {
        using var h = new McpHarness();
        var resp = await h.SendAsync("initialize", new Dictionary<string, object?> { ["protocolVersion"] = "2025-06-18" });
        using var doc = JsonDocument.Parse(resp);
        var result = doc.RootElement.GetProperty("result");
        Assert.Equal("2025-06-18", result.GetProperty("protocolVersion").GetString());
        Assert.Equal(McpServer.ServerName, result.GetProperty("serverInfo").GetProperty("name").GetString());
        Assert.True(result.GetProperty("capabilities").GetProperty("tools").TryGetProperty("listChanged", out _));
    }

    [Fact]
    public async Task ToolsList_HasTenTools_WithAnnotations_AndNeverExposesSetCleared()
    {
        using var h = new McpHarness();
        var resp = await h.SendAsync("tools/list");
        using var doc = JsonDocument.Parse(resp);
        var tools = doc.RootElement.GetProperty("result").GetProperty("tools").EnumerateArray().ToList();
        Assert.Equal(10, tools.Count);

        var names = tools.Select(t => t.GetProperty("name").GetString()!).ToList();
        Assert.Equal(new[]
        {
            "diagnose", "explain_edge", "build_plan", "today", "record_attempt",
            "report", "teacher_view", "export_state", "handoff", "capabilities",
        }, names);
        Assert.DoesNotContain("set_cleared", names);
        Assert.DoesNotContain(names, n => n.Contains("cleared", StringComparison.OrdinalIgnoreCase) && n != "record_attempt");

        foreach (var t in tools)
        {
            var annotations = t.GetProperty("annotations");
            Assert.True(annotations.TryGetProperty("readOnlyHint", out _));
            Assert.False(annotations.GetProperty("destructiveHint").GetBoolean());
            Assert.False(annotations.GetProperty("openWorldHint").GetBoolean());
            var schema = t.GetProperty("inputSchema");
            Assert.Equal("object", schema.GetProperty("type").GetString());
            Assert.False(string.IsNullOrWhiteSpace(t.GetProperty("description").GetString()));
        }

        var readOnly = tools.Where(t => t.GetProperty("annotations").GetProperty("readOnlyHint").GetBoolean())
            .Select(t => t.GetProperty("name").GetString()!).ToList();
        Assert.Equal(8, readOnly.Count);
        Assert.Equal(new[] { "build_plan", "record_attempt" },
            tools.Where(t => !t.GetProperty("annotations").GetProperty("readOnlyHint").GetBoolean())
                .Select(t => t.GetProperty("name").GetString()!).ToArray());
    }

    [Fact]
    public async Task UnknownMethod_ReturnsMethodNotFound_AndInvalidJson_ReturnsParseError()
    {
        using var h = new McpHarness();
        var resp = await h.SendAsync("resources/list");
        using (var doc = JsonDocument.Parse(resp))
            Assert.Equal(-32601, doc.RootElement.GetProperty("error").GetProperty("code").GetInt32());

        var parse = await h.Server.HandleLineAsync("{not json");
        Assert.NotNull(parse);
        using var doc2 = JsonDocument.Parse(parse!);
        Assert.Equal(-32700, doc2.RootElement.GetProperty("error").GetProperty("code").GetInt32());
    }

    [Fact]
    public async Task StdioLoop_HandlesMultipleLines_IncludingNotification()
    {
        using var h = new McpHarness();
        var input = new StringReader(string.Join("\n",
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\"}}",
            "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}",
            "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}"));
        var output = new StringWriter();
        var code = await McpStdioHost.RunAsync(h.Server, input, output);
        Assert.Equal(0, code);
        var lines = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        Assert.Contains("\"serverInfo\"", lines[0]);
        Assert.Contains("\"tools\"", lines[1]);
    }

    [Fact]
    public async Task UnknownTool_ReturnsIsError_AndWritesAudit()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("set_cleared", new Dictionary<string, object?>());
        Assert.True(isError);
        Assert.Contains("未知工具", text);
        var audit = File.ReadAllLines(h.Paths.AuditFile);
        Assert.Single(audit);
        Assert.Contains("\"outcome\":\"error\"", audit[0]);
    }
}

public sealed class McpReadOnlyToolTests
{
    private static readonly string[] ReadOnlyTools =
    {
        "diagnose", "explain_edge", "today", "report", "teacher_view", "export_state", "handoff", "capabilities",
    };

    [Fact]
    public async Task ReadOnlyTools_NeverModifyStateFile()
    {
        using var h = new McpHarness();
        var before = h.StateHash();
        var args = new Dictionary<string, object?>
        {
            ["from_kp"] = "kp-add",
            ["to_kp"] = "kp-frac",
            ["text"] = "今天有点累",
        };
        foreach (var tool in ReadOnlyTools)
        {
            var (_, _) = await h.CallToolAsync(tool, args);
            Assert.Equal(before, h.StateHash());
        }
    }

    [Fact]
    public async Task Diagnose_ReturnsHitDebtsSortedByImpact()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("diagnose", new Dictionary<string, object?> { ["top_n"] = 5 });
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        var root = doc.RootElement;
        Assert.Equal(1, root.GetProperty("hit_count").GetInt32());
        var debt = root.GetProperty("debts")[0];
        Assert.Equal("kp-add", debt.GetProperty("from_kp").GetString());
        Assert.Equal("kp-frac", debt.GetProperty("to_kp").GetString());
        Assert.True(debt.GetProperty("impact").GetDouble() >= 0.08);
        Assert.Equal("加法", debt.GetProperty("from_name").GetString());
    }

    [Fact]
    public async Task Diagnose_AcceptsInlineSnapshot()
    {
        using var h = new McpHarness(withState: false);
        var snap = McpHarness.SampleSnapshot();
        var (isError, text) = await h.CallToolAsync("diagnose", new Dictionary<string, object?>
        {
            ["snapshot"] = new Dictionary<string, object?>
            {
                ["student_id"] = "inline-1",
                ["kps"] = new[]
                {
                    new Dictionary<string, object?> { ["kp_id"] = "a", ["name"] = "甲", ["score"] = 0.9 },
                    new Dictionary<string, object?> { ["kp_id"] = "b", ["name"] = "乙", ["score"] = 0.1 },
                },
                ["edges"] = new[]
                {
                    new Dictionary<string, object?> { ["from_kp"] = "a", ["to_kp"] = "b", ["freq"] = 3, ["downstream_count"] = 2 },
                },
            },
        });
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        Assert.Equal("inline-1", doc.RootElement.GetProperty("student_id").GetString());
        Assert.Equal(1, doc.RootElement.GetProperty("hit_count").GetInt32());
        Assert.False(File.Exists(h.Paths.StateFile));
        _ = snap;
    }

    [Fact]
    public async Task ExplainEdge_FactorsProductEqualsImpact()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("explain_edge", new Dictionary<string, object?>
        {
            ["from_kp"] = "kp-add",
            ["to_kp"] = "kp-frac",
        });
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        var f = doc.RootElement.GetProperty("factors");
        var product = 0.55
                      * f.GetProperty("readiness").GetDouble()
                      * f.GetProperty("gap").GetDouble()
                      * f.GetProperty("weight").GetDouble()
                      * f.GetProperty("cross_factor").GetDouble()
                      * f.GetProperty("cascade").GetDouble()
                      * f.GetProperty("volume").GetDouble();
        var impact = doc.RootElement.GetProperty("impact").GetDouble();
        Assert.InRange(Math.Abs(product - impact), 0, 1e-4);
        Assert.True(doc.RootElement.GetProperty("hit").GetBoolean());
    }

    [Fact]
    public async Task ExplainEdge_UnknownEdge_ReturnsError()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("explain_edge", new Dictionary<string, object?>
        {
            ["from_kp"] = "nope",
            ["to_kp"] = "none",
        });
        Assert.True(isError);
        Assert.Contains("未找到债边", text);
    }

    [Fact]
    public async Task Report_ReturnsSevenDayTrend_AndWeakKps()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("report");
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        Assert.Equal(7, doc.RootElement.GetProperty("trend").GetArrayLength());
        Assert.Equal("kp-frac", doc.RootElement.GetProperty("top_weak_kps")[0].GetProperty("kp_id").GetString());
    }

    [Fact]
    public async Task TeacherView_BlockedWithoutConsent_AllowedWhenShared()
    {
        using var blocked = new McpHarness(McpHarness.SampleSnapshot(teacherShared: false));
        var (isError, text) = await blocked.CallToolAsync("teacher_view");
        Assert.True(isError);
        Assert.Contains("未授权", text);

        using var allowed = new McpHarness(McpHarness.SampleSnapshot(teacherShared: true));
        var (ok, payload) = await allowed.CallToolAsync("teacher_view");
        Assert.False(ok);
        using var doc = JsonDocument.Parse(payload);
        Assert.True(doc.RootElement.GetProperty("available").GetBoolean());
        Assert.Equal(0, doc.RootElement.GetProperty("plan_progress").GetProperty("total").GetInt32());
        Assert.False(doc.RootElement.TryGetProperty("attempts", out _));
    }

    [Fact]
    public async Task ExportState_RoundTripsSnapshot()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("export_state");
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        Assert.Equal("mcp-state-v1", doc.RootElement.GetProperty("schema_version").GetString());
        var state = doc.RootElement.GetProperty("state");
        Assert.Equal("stu-mcp-1", state.GetProperty("student_id").GetString());
        Assert.Equal(2, state.GetProperty("kps").GetArrayLength());
    }

    [Fact]
    public async Task Handoff_DetectsCrisisWords_AndReturnsR0Resources()
    {
        using var h = new McpHarness();
        var (_, crisisText) = await h.CallToolAsync("handoff", new Dictionary<string, object?> { ["text"] = "我真的不想活了" });
        using var crisisDoc = JsonDocument.Parse(crisisText);
        Assert.True(crisisDoc.RootElement.GetProperty("crisis").GetBoolean());
        Assert.Equal("R0", crisisDoc.RootElement.GetProperty("level").GetString());
        Assert.Contains("12356", crisisDoc.RootElement.GetProperty("message").GetString());

        var (_, normalText) = await h.CallToolAsync("handoff", new Dictionary<string, object?> { ["text"] = "今天复习了分数加法" });
        using var normalDoc = JsonDocument.Parse(normalText);
        Assert.False(normalDoc.RootElement.GetProperty("crisis").GetBoolean());
    }

    [Fact]
    public async Task Capabilities_ReportsLocalMcp_AndNoSetCleared()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("capabilities");
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        Assert.True(doc.RootElement.GetProperty("local_mcp").GetBoolean());
        Assert.False(doc.RootElement.GetProperty("set_cleared_available").GetBoolean());
        Assert.True(doc.RootElement.GetProperty("ends").GetProperty("windows").GetProperty("local_mcp").GetBoolean());
        Assert.False(doc.RootElement.GetProperty("ends").GetProperty("web").GetProperty("local_mcp").GetBoolean());
        Assert.Equal(10, doc.RootElement.GetProperty("tools").GetArrayLength());
    }
}

public sealed class McpMutatingToolTests
{
    [Fact]
    public async Task BuildPlan_WithoutConsent_IsDenied_AndStateUnchanged()
    {
        using var h = new McpHarness();
        var before = h.StateHash();
        var (isError, text) = await h.CallToolAsync("build_plan");
        Assert.True(isError);
        Assert.Contains("consent_token", text);
        Assert.Equal(before, h.StateHash());
        Assert.Contains("\"consent\":\"missing\"", File.ReadAllLines(h.Paths.AuditFile).Last());
    }

    [Fact]
    public async Task RecordAttempt_WithoutConsent_IsDenied_AndStateUnchanged()
    {
        using var h = new McpHarness();
        var before = h.StateHash();
        var (isError, text) = await h.CallToolAsync("record_attempt", new Dictionary<string, object?>
        {
            ["kp_id"] = "kp-frac",
            ["correct"] = true,
            ["self_conf"] = 4,
        });
        Assert.True(isError);
        Assert.Contains("consent_token", text);
        Assert.Equal(before, h.StateHash());
    }

    [Fact]
    public async Task RevokedConsent_IsDeniedImmediately()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        var store = new McpConsentStore(h.Paths.ConsentFile);
        Assert.True(store.Revoke(token));
        var (isError, text) = await h.CallToolAsync("build_plan", new Dictionary<string, object?> { ["consent_token"] = token });
        Assert.True(isError);
        Assert.Contains("吊销", text);
    }

    [Fact]
    public async Task BuildPlan_WithConsent_PersistsPlan_AndReportsConstraintCheck()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        var (isError, text) = await h.CallToolAsync("build_plan", new Dictionary<string, object?>
        {
            ["consent_token"] = token,
            ["horizon_days"] = 14,
            ["day_budget_min"] = 40,
        });
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        Assert.True(doc.RootElement.GetProperty("constraints_checked").GetBoolean());
        Assert.Equal(0, doc.RootElement.GetProperty("violations").GetArrayLength());
        Assert.True(doc.RootElement.GetProperty("day_count").GetInt32() >= 1);
        var state = h.ReadState();
        Assert.NotNull(state.Plan);
        Assert.True(state.Plan!.Days.Count >= 1);
        Assert.All(state.Plan.Days.SelectMany(d => d.Items), i => Assert.Equal("pending", i.Status));
    }

    [Fact]
    public async Task Today_ReturnsAtMostThreeTasks_FromPlan()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        await h.CallToolAsync("build_plan", new Dictionary<string, object?> { ["consent_token"] = token });
        var (isError, text) = await h.CallToolAsync("today");
        Assert.False(isError);
        using var doc = JsonDocument.Parse(text);
        var tasks = doc.RootElement.GetProperty("tasks");
        Assert.InRange(tasks.GetArrayLength(), 1, 3);
        Assert.Contains("信心", doc.RootElement.GetProperty("confidence_scale").GetString());
    }

    [Fact]
    public async Task Today_WithoutPlan_ReturnsError()
    {
        using var h = new McpHarness();
        var (isError, text) = await h.CallToolAsync("today");
        Assert.True(isError);
        Assert.Contains("尚未生成计划", text);
    }

    [Fact]
    public async Task RecordAttempt_ClearedOnlyAfterTwoMeetsAndAtLeastThreeAttempts()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        async Task<JsonElement> Record()
        {
            var (isError, text) = await h.CallToolAsync("record_attempt", new Dictionary<string, object?>
            {
                ["kp_id"] = "kp-frac",
                ["correct"] = true,
                ["self_conf"] = 5,
                ["consent_token"] = token,
            });
            Assert.False(isError);
            return JsonDocument.Parse(text).RootElement.Clone();
        }

        var r1 = await Record();
        Assert.False(r1.GetProperty("cleared").GetBoolean());
        Assert.Equal("repairing", r1.GetProperty("sale_state").GetProperty("status").GetString());

        var r2 = await Record();
        Assert.False(r2.GetProperty("cleared").GetBoolean());
        Assert.Equal(2, r2.GetProperty("sale_state").GetProperty("attempts").GetInt32());
        Assert.Equal(2, r2.GetProperty("sale_state").GetProperty("streak").GetInt32());

        var r3 = await Record();
        Assert.True(r3.GetProperty("cleared").GetBoolean());
        Assert.Equal("cleared", r3.GetProperty("sale_state").GetProperty("status").GetString());
        Assert.True(h.ReadState().Attempts.Count == 3);
    }

    [Fact]
    public async Task RecordAttempt_RejectsCallerSuppliedScore()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        var (isError, text) = await h.CallToolAsync("record_attempt", new Dictionary<string, object?>
        {
            ["kp_id"] = "kp-frac",
            ["correct"] = true,
            ["self_conf"] = 4,
            ["score"] = 100,
            ["consent_token"] = token,
        });
        Assert.True(isError);
        Assert.Contains("不得", text);
    }

    [Fact]
    public async Task RecordAttempt_InvalidSelfConf_IsRejected()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        var (isError, text) = await h.CallToolAsync("record_attempt", new Dictionary<string, object?>
        {
            ["kp_id"] = "kp-frac",
            ["correct"] = false,
            ["self_conf"] = 9,
            ["consent_token"] = token,
        });
        Assert.True(isError);
        Assert.Contains("1–5", text);
    }

    [Fact]
    public async Task AuditLog_AppendsOneLinePerCall_WithConsentOutcome()
    {
        using var h = new McpHarness();
        var token = h.IssueToken();
        await h.CallToolAsync("diagnose");
        await h.CallToolAsync("build_plan", new Dictionary<string, object?> { ["consent_token"] = "wrong-token" });
        await h.CallToolAsync("build_plan", new Dictionary<string, object?> { ["consent_token"] = token });
        var lines = File.ReadAllLines(h.Paths.AuditFile);
        Assert.Equal(3, lines.Length);
        Assert.Contains("\"consent\":\"not_required\"", lines[0]);
        Assert.Contains("\"consent\":\"invalid\"", lines[1]);
        Assert.Contains("\"consent\":\"ok\"", lines[2]);
        Assert.All(lines, l => Assert.Contains("\"ts\":", l));
    }
}
