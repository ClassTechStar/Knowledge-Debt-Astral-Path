using System.Text.Json;
using AstralPath.Core.Quiz;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// 严格 JSON 出题协议（审计 §10）。与 scripts/question_gen_runner.js 共用
/// eval/golden/question-gen.json，保证 C# 与 Web 解析/错误码同语义。
/// </summary>
public class QuestionGenProtocolTests
{
    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "question-gen.json")));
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

    [Fact]
    public void Golden_QuestionGen_AllCases()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            var id = c.GetProperty("id").GetString();
            var kind = c.GetProperty("kind").GetString();
            var input = c.GetProperty("input").GetString();
            var expectOk = c.GetProperty("ok").GetBoolean();
            var r = QuestionGenProtocol.Parse(input, kind);
            if (!expectOk)
            {
                Assert.False(r.Ok, $"{id}: 期望解析失败");
                Assert.Equal(c.GetProperty("errorCode").GetString(), r.Error?.Code);
                Assert.False(string.IsNullOrWhiteSpace(r.Error?.Message));
                Assert.NotNull(r.Error?.Hint);
                continue;
            }
            Assert.True(r.Ok, $"{id}: 期望解析成功，实际 {r.Error?.Code}");
            var q = r.Question!;
            var e = c.GetProperty("expect");
            Assert.Equal(e.GetProperty("answer_kind").GetString(), q.AnswerKind);
            if (e.TryGetProperty("correct_index", out var ci)) Assert.Equal(ci.GetInt32(), q.CorrectIndex);
            if (e.TryGetProperty("options_len", out var ol)) Assert.Equal(ol.GetInt32(), q.Options!.Count);
            if (e.TryGetProperty("correct", out var cor))
            {
                if (cor.ValueKind == JsonValueKind.True || cor.ValueKind == JsonValueKind.False)
                    Assert.Equal(cor.GetBoolean(), q.TrueFalse);
                else
                    Assert.Equal(cor.EnumerateArray().Select(x => x.GetInt32()).ToList(), q.Correct!);
            }
            if (e.TryGetProperty("answers", out var ans))
                Assert.Equal(ans.EnumerateArray().Select(x => x.GetString()!).ToList(), q.Answers!);
            if (e.TryGetProperty("pairs", out var pairs))
                Assert.Equal(pairs.EnumerateArray().Select(p => (p[0].GetString()!, p[1].GetString()!)).ToList(), q.Pairs!);
            if (e.TryGetProperty("items", out var items))
                Assert.Equal(items.EnumerateArray().Select(x => x.GetString()!).ToList(), q.Items!);
        }
    }

    [Fact]
    public void Prompt_ContainsPerKindConstraintAndStrictJson()
    {
        var field = new Dictionary<string, string>
        {
            ["choice"] = "answer",
            ["multiple_choice"] = "answer",
            ["true_false"] = "answer",
            ["fill_blank"] = "answer",
            ["matching"] = "pairs",
            ["ordering"] = "items"
        };
        foreach (var k in QuestionGenProtocol.Kinds)
        {
            var p = QuestionGenProtocol.Prompt(k);
            Assert.Contains("严格输出单个 JSON 对象", p);
            Assert.Contains(field[k], p);
        }
        Assert.Contains("pairs", QuestionGenProtocol.Prompt("matching"));
        Assert.Contains("|", QuestionGenProtocol.Prompt("ordering"));
        Assert.Contains("answer 必须是 0..3", QuestionGenProtocol.Prompt("choice"));
    }
}
