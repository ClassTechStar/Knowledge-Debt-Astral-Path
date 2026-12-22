using System.Text.Json;
using AstralPath.Core.Quiz;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// Bloom 认知层标注与选题序列（题库 schema v3）。
/// 与 scripts/bloom_runner.js 共用 eval/golden/bloom.json，保证 C# 与 Web 选题同语义。
/// </summary>
public class BloomLevelTests
{
    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "bloom.json")));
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

    private static IEnumerable<JsonElement> Cases(JsonDocument doc, string api)
        => doc.RootElement.GetProperty("cases").EnumerateArray()
            .Where(c => c.GetProperty("api").GetString() == api);

    private static BloomQuestion ReadQuestion(JsonElement q)
    {
        var id = q.TryGetProperty("id", out var i) ? i.GetString() ?? "" : "";
        var kind = q.TryGetProperty("answer_kind", out var k) && k.ValueKind == JsonValueKind.String
            ? k.GetString()!
            : "choice";
        var difficulty = q.TryGetProperty("difficulty", out var d) && d.ValueKind == JsonValueKind.Number
            ? d.GetInt32()
            : 0;
        int? level = null;
        if (q.TryGetProperty("bloom_level", out var b))
        {
            if (b.ValueKind == JsonValueKind.Number) level = b.GetInt32();
            else if (b.ValueKind == JsonValueKind.String && int.TryParse(b.GetString(), out var parsed)) level = parsed;
        }

        return new BloomQuestion(id, kind, difficulty, level);
    }

    private static int[] ReadLevels(JsonElement e)
        => e.ValueKind == JsonValueKind.Array
            ? e.EnumerateArray().Select(x => x.GetInt32()).ToArray()
            : Array.Empty<int>();

    /// <summary>定序随机源：依次吐出给定序列，耗尽后恒 0（与 JS 侧同约定）。</summary>
    private static Func<double> Seq(double[] values)
    {
        var i = 0;
        return () => i < values.Length ? values[i++] : 0;
    }

    private static BloomOptions ReadOptions(JsonElement o)
    {
        bool Flag(string name) => o.ValueKind == JsonValueKind.Object
            && o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;
        int? level = o.ValueKind == JsonValueKind.Object
            && o.TryGetProperty("level", out var l) && l.ValueKind == JsonValueKind.Number
            ? l.GetInt32()
            : null;
        var history = o.ValueKind == JsonValueKind.Object && o.TryGetProperty("history", out var h)
            ? ReadLevels(h)
            : Array.Empty<int>();
        var rng = o.ValueKind == JsonValueKind.Object && o.TryGetProperty("rng", out var r)
            && r.ValueKind == JsonValueKind.Array
            ? r.EnumerateArray().Select(x => x.GetDouble()).ToArray()
            : Array.Empty<double>();
        return new BloomOptions
        {
            Calibrate = Flag("calibrate"),
            Stuck = Flag("stuck"),
            TooEasy = Flag("tooEasy"),
            TooHard = Flag("tooHard"),
            Level = level,
            History = history,
            Rng = Seq(rng),
        };
    }

    [Fact]
    public void Golden_Bloom_LevelOf()
    {
        using var doc = Load();
        foreach (var c in Cases(doc, "levelOf"))
        {
            var id = c.GetProperty("id").GetString();
            var question = ReadQuestion(c.GetProperty("question"));
            var expect = c.GetProperty("expect").GetInt32();
            var got = BloomLevel.LevelOf(question);
            Assert.True(got == expect, $"{id}: levelOf 期望 {expect}，实际 {got}");
        }
    }

    [Fact]
    public void Golden_Bloom_NextLevel()
    {
        using var doc = Load();
        foreach (var c in Cases(doc, "nextLevel"))
        {
            var id = c.GetProperty("id").GetString();
            var history = ReadLevels(c.GetProperty("history"));
            var options = ReadOptions(c.GetProperty("opts"));
            var expect = c.GetProperty("expect").GetInt32();
            var got = BloomLevel.NextLevel(history, options);
            Assert.True(got == expect, $"{id}: nextLevel 期望 {expect}，实际 {got}");
        }
    }

    [Fact]
    public void Golden_Bloom_FilterByLevel()
    {
        using var doc = Load();
        foreach (var c in Cases(doc, "filterByLevel"))
        {
            var id = c.GetProperty("id").GetString();
            var questions = c.GetProperty("questions").EnumerateArray().Select(ReadQuestion).ToList();
            var level = c.GetProperty("level").GetInt32();
            var expect = c.GetProperty("expect").EnumerateArray().Select(x => x.GetString()!).ToList();
            var got = BloomLevel.FilterByLevel(questions, level).Select(q => q.Id).ToList();
            Assert.True(expect.SequenceEqual(got), $"{id}: filterByLevel 期望 [{string.Join(",", expect)}]，实际 [{string.Join(",", got)}]");
        }
    }

    [Fact]
    public void Golden_Bloom_PickFor()
    {
        using var doc = Load();
        foreach (var c in Cases(doc, "pickFor"))
        {
            var id = c.GetProperty("id").GetString();
            var questions = c.GetProperty("questions").EnumerateArray().Select(ReadQuestion).ToList();
            var options = ReadOptions(c.GetProperty("opts"));
            var picked = BloomLevel.PickFor(questions, options);
            var expect = c.GetProperty("expect").ValueKind == JsonValueKind.Null
                ? null
                : c.GetProperty("expect").GetString();
            Assert.True(expect == picked?.Id, $"{id}: pickFor 期望 {expect ?? "null"}，实际 {picked?.Id ?? "null"}");
        }
    }

    [Fact]
    public void Golden_Bloom_SequenceOk()
    {
        using var doc = Load();
        foreach (var c in Cases(doc, "sequenceOk"))
        {
            var id = c.GetProperty("id").GetString();
            var history = ReadLevels(c.GetProperty("history"));
            var level = c.GetProperty("level").GetInt32();
            var expect = c.GetProperty("expect").GetBoolean();
            var got = BloomLevel.SequenceOk(history, level);
            Assert.True(got == expect, $"{id}: sequenceOk 期望 {expect}，实际 {got}");
        }
    }

    [Fact]
    public void BloomLevel_LevelNames_AreTheFourTaxonomySteps()
    {
        Assert.Equal("Remember", BloomLevel.Levels[1]);
        Assert.Equal("Understand", BloomLevel.Levels[2]);
        Assert.Equal("Apply", BloomLevel.Levels[3]);
        Assert.Equal("Analyze", BloomLevel.Levels[4]);
        Assert.Equal(4, BloomLevel.Levels.Count);
    }

    [Fact]
    public void BloomLevel_Unannotated_FallsBackToConservativeLevel()
    {
        // 未标注 + choice + 无难度 → 理解层（宁可低不高）
        Assert.Equal(2, BloomLevel.LevelOf(new BloomQuestion("X", "choice", 0, null)));
        // 未标注 + choice + 难度 3 → 应用层
        Assert.Equal(3, BloomLevel.LevelOf(new BloomQuestion("X", "choice", 3, null)));
        // 标注越界 → 走回退，不认越界值
        Assert.Equal(2, BloomLevel.LevelOf(new BloomQuestion("X", "choice", 2, 5)));
    }

    [Fact]
    public void BloomLevel_NextLevel_NeverSkipsAndNeverExceedsFour()
    {
        Assert.Equal(1, BloomLevel.NextLevel(Array.Empty<int>()));
        Assert.Equal(3, BloomLevel.NextLevel(new[] { 1, 2 }));
        Assert.Equal(4, BloomLevel.NextLevel(new[] { 1, 2, 3, 4 }));
        Assert.Equal(4, BloomLevel.NextLevel(new[] { 1, 2, 3, 4 }, new BloomOptions { TooEasy = true }));
        // Apply 卡住：留在 Apply 不升级
        Assert.Equal(3, BloomLevel.NextLevel(new[] { 1, 2, 3 }, new BloomOptions { Stuck = true }));
        // 首次进入节点：Remember 探针后以 Understand 起步
        Assert.Equal(2, BloomLevel.NextLevel(Array.Empty<int>(), new BloomOptions { Calibrate = true }));
    }

    [Fact]
    public void BloomLevel_PickFor_EmptyOrUnreachablePool_ReturnsNull()
    {
        Assert.Null(BloomLevel.PickFor(Array.Empty<BloomQuestion>()));
        var onlyAnalyze = new[] { new BloomQuestion("A", "ordering", 2, 4) };
        // 目标层 1 且没有不高于 1 的题 → 无题可出
        Assert.Null(BloomLevel.PickFor(onlyAnalyze, new BloomOptions { Level = 1 }));
    }

    [Fact]
    public void BloomLevel_PickFor_FallsBackToHighestLevelNotAboveTarget()
    {
        var pool = new[]
        {
            new BloomQuestion("L2", "choice", 2, 2),
            new BloomQuestion("L3", "choice", 3, 3),
        };
        var picked = BloomLevel.PickFor(pool, new BloomOptions { Level = 4, Rng = Seq(new[] { 0.0 }) });
        Assert.Equal("L3", picked?.Id);
    }

    [Fact]
    public void BloomLevel_SequenceOk_RejectsSkipAndApplyOverreach()
    {
        Assert.False(BloomLevel.SequenceOk(new[] { 1, 2 }, 4));      // 跳级
        Assert.False(BloomLevel.SequenceOk(new[] { 1, 2, 3 }, 4));  // Apply 越级
        Assert.False(BloomLevel.SequenceOk(new[] { 1, 2 }, 5));      // 超过 Analyze
        Assert.True(BloomLevel.SequenceOk(new[] { 1, 2, 3, 3 }, 4)); // 已在 Apply 换过情境
    }
}
