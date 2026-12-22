using System.Text.Json;
using AstralPath.Core.Diagnosis;
using AstralPath.Core.Formula;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// 错因链诊断与恢复路径。
/// 与 scripts/root_cause_runner.js 共用 eval/golden/root-cause.json，
/// 保证 C# 与 Web 侧错因链语义一致。
/// </summary>
public class RootCauseTests
{
    private const double Tol = 1e-6;

    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "root-cause.json")));
    }

    private static string FindGoldenDir()
    {
        var dir = AppContext.BaseDirectory;
        for (var i = 0; i < 8 && !string.IsNullOrEmpty(dir); i++)
        {
            var full = Path.Combine(dir, "eval", "golden");
            if (Directory.Exists(full)) return Path.GetFullPath(full);
            dir = Path.GetDirectoryName(dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar))!;
        }
        throw new DirectoryNotFoundException("eval/golden not found");
    }

    private static List<(string From, string To)> ReadEdges(JsonElement edges)
    {
        var list = new List<(string, string)>();
        foreach (var e in edges.EnumerateArray())
            list.Add((e.GetProperty("from").GetString()!, e.GetProperty("to").GetString()!));
        return list;
    }

    private static Dictionary<string, double> ReadMastery(JsonElement mastery)
    {
        var map = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var p in mastery.EnumerateObject())
            map[p.Name] = p.Value.GetDouble();
        return map;
    }

    private static void AssertSteps(string id, string label, JsonElement want, IReadOnlyList<RecoveryStep> got)
    {
        Assert.Equal(want.GetArrayLength(), got.Count);
        for (var i = 0; i < got.Count; i++)
        {
            var w = want[i];
            var g = got[i];
            Assert.Equal(w.GetProperty("kpId").GetString(), g.KpId);
            Assert.Equal(w.GetProperty("status").GetString(), g.Status);
            Assert.Equal(w.GetProperty("questions").GetInt32(), g.Questions);
            Assert.True(
                Math.Abs(w.GetProperty("mastery").GetDouble() - g.Mastery) <= Tol,
                $"{id}{label}[{i}].mastery 与金样不一致");
        }
    }

    [Fact]
    public void Golden_RootCause_AllCases()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            var id = c.GetProperty("id").GetString()!;
            var kpId = c.GetProperty("kpId").GetString()!;
            var edges = ReadEdges(c.GetProperty("edges"));
            var mastery = ReadMastery(c.GetProperty("mastery"));
            var depth = c.TryGetProperty("depth", out var d) ? d.GetInt32() : RootCauseDiagnoser.DefaultDepth;
            var result = RootCauseDiagnoser.RootCause(kpId, edges, mastery, depth);

            if (c.TryGetProperty("expect", out var expect))
            {
                Assert.Equal(expect.GetProperty("status").GetString(), result.Status);
                var wantRoot = expect.GetProperty("rootCause");
                Assert.Equal(wantRoot.GetProperty("kpId").GetString(), result.RootCause.KpId);
                Assert.Equal(wantRoot.GetProperty("status").GetString(), result.RootCause.Status);
                Assert.True(
                    Math.Abs(wantRoot.GetProperty("mastery").GetDouble() - result.RootCause.Mastery) <= Tol,
                    $"{id}: rootCause.mastery 与金样不一致");
                var wantChain = expect.GetProperty("chain");
                Assert.Equal(wantChain.GetArrayLength(), result.Chain.Count);
                for (var i = 0; i < result.Chain.Count; i++)
                {
                    var w = wantChain[i];
                    var g = result.Chain[i];
                    Assert.Equal(w.GetProperty("kpId").GetString(), g.KpId);
                    Assert.Equal(w.GetProperty("status").GetString(), g.Status);
                    Assert.Equal(w.GetProperty("depth").GetInt32(), g.Depth);
                    Assert.True(
                        Math.Abs(w.GetProperty("mastery").GetDouble() - g.Mastery) <= Tol,
                        $"{id}: chain[{i}].mastery 与金样不一致");
                }
            }

            if (c.TryGetProperty("expectNarrate", out var narr))
                Assert.Equal(narr.GetString(), RootCauseDiagnoser.Narrate(result));

            if (c.TryGetProperty("expectPlan", out var plan))
            {
                var maxSteps = RecoveryPathPlanner.MaxSteps;
                var todayCount = 0;
                Func<string, int?>? questionsOf = null;
                if (c.TryGetProperty("planOpts", out var po) && po.ValueKind == JsonValueKind.Object)
                {
                    if (po.TryGetProperty("maxSteps", out var ms)) maxSteps = ms.GetInt32();
                    if (po.TryGetProperty("todayCount", out var tc)) todayCount = tc.GetInt32();
                    if (po.TryGetProperty("questionsOf", out var qo) && qo.ValueKind == JsonValueKind.Object)
                    {
                        var map = new Dictionary<string, int>(StringComparer.Ordinal);
                        foreach (var p in qo.EnumerateObject()) map[p.Name] = p.Value.GetInt32();
                        questionsOf = k => map.TryGetValue(k, out var v) ? v : (int?)null;
                    }
                }
                var got = RecoveryPathPlanner.RecoveryPath(result, maxSteps, todayCount, questionsOf);
                Assert.Equal(plan.GetProperty("originalKpId").GetString(), got.OriginalKpId);
                Assert.Equal(plan.GetProperty("todaySlots").GetInt32(), got.TodaySlots);
                AssertSteps(id, ".todaySteps", plan.GetProperty("todaySteps"), got.TodaySteps);
                AssertSteps(id, ".steps", plan.GetProperty("steps"), got.Steps);
            }
        }
    }

    [Fact]
    public void RootCause_Status_ThresholdBoundaries()
    {
        Assert.Equal("missing", RootCauseDiagnoser.StatusOf(0.39));
        Assert.Equal("weak", RootCauseDiagnoser.StatusOf(0.4));
        Assert.Equal("weak", RootCauseDiagnoser.StatusOf(0.69));
        Assert.Equal("strong", RootCauseDiagnoser.StatusOf(0.7));
        Assert.Equal("strong", RootCauseDiagnoser.StatusOf(0.71));
    }

    [Fact]
    public void RootCause_Cycle_Terminates()
    {
        var edges = new List<(string, string)> { ("A", "B"), ("B", "A") };
        var mastery = new Dictionary<string, double> { ["A"] = 0.6, ["B"] = 0.3 };
        var result = RootCauseDiagnoser.RootCause("A", edges, mastery, 3);
        Assert.Equal(2, result.Chain.Count);
        Assert.Equal("B", result.RootCause.KpId);
        Assert.Equal("missing", result.Status);
    }

    [Fact]
    public void RootCause_MissingMastery_CountsAsGap()
    {
        var edges = new List<(string, string)> { ("M1", "M2") };
        var mastery = new Dictionary<string, double> { ["M2"] = 0.7 };
        var result = RootCauseDiagnoser.RootCause("M2", edges, mastery);
        Assert.Equal("M1", result.RootCause.KpId);
        Assert.Equal(0.0, result.RootCause.Mastery);
        Assert.Equal("missing", result.RootCause.Status);
    }

    [Fact]
    public void RecoveryPath_StepsNeverExceedCap()
    {
        var edges = new List<(string, string)>
        {
            ("A1", "O"),
            ("A2", "O"),
            ("A3", "O"),
            ("B1", "A1"),
            ("B2", "A1"),
            ("B3", "A2"),
            ("B4", "A2"),
            ("B5", "A3"),
            ("B6", "A3"),
        };
        var mastery = new Dictionary<string, double>
        {
            ["O"] = 0.45,
            ["A1"] = 0.1,
            ["A2"] = 0.3,
            ["A3"] = 0.5,
            ["B1"] = 0.2,
            ["B2"] = 0.4,
            ["B3"] = 0.6,
            ["B4"] = 0.7,
            ["B5"] = 0.8,
            ["B6"] = 0.9,
        };
        var result = RootCauseDiagnoser.RootCause("O", edges, mastery, 2);
        Assert.Equal(10, result.Chain.Count);
        var plan = RecoveryPathPlanner.RecoveryPath(result);
        Assert.Equal(RecoveryPathPlanner.MaxSteps, plan.Steps.Count);
        Assert.Equal("O", plan.Steps[^1].KpId);
    }

    [Fact]
    public void RecoveryPath_PrerequisitesComeEarlier()
    {
        var edges = new List<(string, string)> { ("C1", "C2"), ("C2", "C3") };
        var mastery = new Dictionary<string, double> { ["C1"] = 0.2, ["C2"] = 0.9, ["C3"] = 0.5 };
        var result = RootCauseDiagnoser.RootCause("C3", edges, mastery);
        var plan = RecoveryPathPlanner.RecoveryPath(result);
        var positions = plan.Steps.Select((s, i) => (s.KpId, i)).ToDictionary(x => x.KpId, x => x.i);
        foreach (var step in plan.Steps)
        {
            if (!result.Prereqs.TryGetValue(step.KpId, out var pres)) continue;
            foreach (var p in pres)
            {
                if (!positions.TryGetValue(p, out var at)) continue;
                Assert.True(at < positions[step.KpId], $"{step.KpId} 的先修 {p} 排得更晚");
            }
        }
    }

    [Fact]
    public void RecoveryPath_TodaySlotsRespectDailyCap()
    {
        var edges = new List<(string, string)> { ("C1", "C2"), ("C2", "C3") };
        var mastery = new Dictionary<string, double> { ["C1"] = 0.2, ["C2"] = 0.9, ["C3"] = 0.5 };
        var result = RootCauseDiagnoser.RootCause("C3", edges, mastery);

        var full = RecoveryPathPlanner.RecoveryPath(result, 5, 3);
        Assert.Equal(0, full.TodaySlots);
        Assert.Empty(full.TodaySteps);
        Assert.Equal(3, full.Steps.Count);

        var roomy = RecoveryPathPlanner.RecoveryPath(result, 5, 2);
        Assert.Equal(1, roomy.TodaySlots);
        Assert.Single(roomy.TodaySteps);
    }

    [Fact]
    public void Narrate_UsesTenPointScale_AndNoBannedWords()
    {
        var edges = new List<(string, string)> { ("F1", "F2"), ("F2", "F3") };
        var mastery = new Dictionary<string, double> { ["F1"] = 0.5, ["F2"] = 0.2, ["F3"] = 0.9 };
        var result = RootCauseDiagnoser.RootCause("F3", edges, mastery);
        var text = RootCauseDiagnoser.Narrate(result);
        Assert.Equal("这道题需要 F3；你更可能在 F2 上有缺口（F2 掌握度 2/10），而 F2 依赖 F1（5/10）。", text);
        foreach (var banned in FormulaWeights.BannedWords)
            Assert.DoesNotContain(banned, text);
    }
}
