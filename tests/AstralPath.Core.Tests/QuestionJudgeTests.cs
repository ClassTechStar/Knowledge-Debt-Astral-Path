using System.Text.Json;
using AstralPath.Core.Quiz;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// 六类题型确定性判题（题库 schema v2）。
/// 与 scripts/question_judge_runner.js 共用 eval/golden/question-judge.json，
/// 保证 C# 与 Web 判题同语义。
/// </summary>
public class QuestionJudgeTests
{
    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "question-judge.json")));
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
    public void Golden_QuestionJudge_Normalize()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("normalize").EnumerateArray())
        {
            var input = c.GetProperty("input").GetString();
            var expect = c.GetProperty("expect").GetString();
            Assert.Equal(expect, QuestionJudge.NormalizeText(input));
        }
    }

    [Fact]
    public void Golden_QuestionJudge_AllKinds()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            var id = c.GetProperty("id").GetString();
            var question = c.GetProperty("question");
            var answer = c.GetProperty("answer");
            var expect = c.GetProperty("expect").GetBoolean();
            Assert.True(QuestionJudge.Judge(question, answer) == expect, $"{id}: 判题结果与金样不一致");
        }
    }

    [Fact]
    public void QuestionJudge_UnknownKind_FailsClosed()
    {
        using var doc = JsonDocument.Parse("{\"id\":\"X\",\"answer_kind\":\"essay\"}");
        using var ans = JsonDocument.Parse("\"anything\"");
        Assert.False(QuestionJudge.Judge(doc.RootElement, ans.RootElement));
    }
}
