using System.Text;
using System.Text.Json;
using AstralPath.Core.Coach;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// 五级提示阶梯。
/// 与 scripts/hint_ladder_runner.js 共用 eval/golden/hint-ladder.json 金样，
/// 保证 C# 与 Web 生成的五级提示、泄漏判定、停滞计数与升级级数完全同语义。
/// </summary>
public class HintLadderTests
{
    private const string SampleQuestion =
        """
        {
          "id": "Q001",
          "kp_id": "N01",
          "stem": "会计的基本职能包括？",
          "answer_kind": "choice",
          "options": ["核算与监督", "只有核算", "只有监督", "只有预测"],
          "correct_index": 0,
          "why": "会计的基本职能是核算和监督"
        }
        """;

    // 题干里就藏着答案的题：用来逼 1–4 级走守卫兜底分支
    private const string LeakyQuestion =
        """
        {
          "id": "Q107",
          "kp_id": "N06",
          "stem": "借贷记账法的记账规则是“有借必有贷，____必相等”。",
          "answer_kind": "fill_blank",
          "answers": ["借贷"],
          "why": "借贷记账法口诀：有借必有贷，借贷必相等"
        }
        """;

    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "hint-ladder.json")));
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

    private static LadderState ReadState(JsonElement e)
        => new LadderState(e.GetProperty("stall").GetInt32(), e.GetProperty("level").GetInt32());

    [Fact]
    public void Golden_HintLadder_Build()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            if (c.GetProperty("type").GetString() != "build") continue;
            var id = c.GetProperty("id").GetString();
            var question = c.GetProperty("question");
            var kpTitle = c.TryGetProperty("opts", out var opts)
                && opts.TryGetProperty("kpTitle", out var t)
                ? t.GetString()
                : null;
            var got = HintLadder.Build(question, kpTitle);
            var expect = c.GetProperty("expect").EnumerateArray().ToList();
            Assert.Equal(expect.Count, got.Count);
            for (var i = 0; i < expect.Count; i++)
            {
                var e = expect[i];
                var g = got[i];
                Assert.Equal(e.GetProperty("level").GetInt32(), g.Level);
                Assert.Equal(e.GetProperty("kind").GetString(), g.Kind);
                Assert.Equal(e.GetProperty("text").GetString(), g.Text);
                // 反依赖硬约束：1–4 级既不得命中泄漏判定，也不得出现任何选项文本
                if (g.Level <= 4)
                {
                    var leak = HintLadder.LeakCheck(g.Text, question);
                    Assert.False(leak.Leak, $"{id} L{g.Level}: 泄漏检查命中 {leak.Reason}");
                    Assert.False(HasOptionText(g.Text, question), $"{id} L{g.Level}: 出现选项文本");
                }
            }
        }
    }

    [Fact]
    public void Golden_HintLadder_LeakCheck()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            if (c.GetProperty("type").GetString() != "leak") continue;
            var id = c.GetProperty("id").GetString();
            var question = c.GetProperty("question");
            var text = c.GetProperty("text").GetString();
            var expect = c.GetProperty("expect");
            var got = HintLadder.LeakCheck(text, question);
            Assert.Equal(expect.GetProperty("leak").GetBoolean(), got.Leak);
            Assert.Equal(expect.GetProperty("reason").GetString() ?? "", got.Reason);
            Assert.True(id != null);
        }
    }

    [Fact]
    public void Golden_HintLadder_Stall()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            if (c.GetProperty("type").GetString() != "stall") continue;
            var got = HintLadder.Stall(ReadState(c.GetProperty("state")),
                c.GetProperty("event").GetProperty("type").GetString()!);
            var expect = c.GetProperty("expect");
            Assert.Equal(expect.GetProperty("stall").GetInt32(), got.Stall);
            Assert.Equal(expect.GetProperty("level").GetInt32(), got.Level);
        }
    }

    [Fact]
    public void Golden_HintLadder_NextLevel()
    {
        using var doc = Load();
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
        {
            if (c.GetProperty("type").GetString() != "next") continue;
            var got = HintLadder.NextLevel(ReadState(c.GetProperty("state")),
                c.GetProperty("action").GetString()!);
            var expect = c.GetProperty("expect");
            Assert.Equal(expect.GetProperty("stall").GetInt32(), got.Stall);
            Assert.Equal(expect.GetProperty("level").GetInt32(), got.Level);
        }
    }

    [Fact]
    public void HintLadder_Build_FiveOrderedLevels()
    {
        using var doc = JsonDocument.Parse(SampleQuestion);
        var levels = HintLadder.Build(doc.RootElement, "会计基本职能");
        Assert.Equal(5, HintLadder.Levels);
        Assert.Equal(5, levels.Count);
        for (var i = 0; i < levels.Count; i++)
        {
            Assert.Equal(i + 1, levels[i].Level);
            Assert.False(string.IsNullOrWhiteSpace(levels[i].Text));
        }
        Assert.Equal("probe", levels[0].Kind);
        Assert.Equal("locate", levels[1].Kind);
        Assert.Equal("name", levels[2].Kind);
        Assert.Equal("skeleton", levels[3].Kind);
        Assert.Equal("reveal", levels[4].Kind);
    }

    [Fact]
    public void HintLadder_FirstFourLevels_NeverLeakAnswer()
    {
        using var doc = JsonDocument.Parse(LeakyQuestion);
        var levels = HintLadder.Build(doc.RootElement, "借贷记账法");
        for (var i = 0; i < 4; i++)
        {
            var leak = HintLadder.LeakCheck(levels[i].Text, doc.RootElement);
            Assert.False(leak.Leak, $"第 {levels[i].Level} 级不应泄漏：{leak.Reason}");
        }
    }

    [Fact]
    public void HintLadder_RevealLevel_ContainsAnswerWhyAndRecall()
    {
        using var doc = JsonDocument.Parse(SampleQuestion);
        var reveal = HintLadder.Build(doc.RootElement, "会计基本职能")[4].Text;
        Assert.Contains("核算与监督", reveal);
        Assert.Contains("会计的基本职能是核算和监督", reveal);
        Assert.Contains("回述一下", reveal);
    }

    [Fact]
    public void HintLadder_Stall_CapsAtThree_AndProgressResets()
    {
        var s = new LadderState(0, 2);
        s = HintLadder.Stall(s, "blank");
        s = HintLadder.Stall(s, "unknown");
        s = HintLadder.Stall(s, "repeat");
        s = HintLadder.Stall(s, "blank");
        Assert.Equal(3, s.Stall);
        Assert.Equal(2, s.Level);   // 停滞只计数，不动级数
        s = HintLadder.Stall(s, "progress");
        Assert.Equal(0, s.Stall);   // 实质进展清零停滞
        Assert.Equal(2, s.Level);   // 清零只清停滞，级数不动
    }

    [Fact]
    public void HintLadder_NextLevel_NeverDescendsAndCapsAtFive()
    {
        var top = new LadderState(0, 5);
        Assert.Equal(5, HintLadder.NextLevel(top, "hint").Level);
        Assert.Equal(5, HintLadder.NextLevel(top, "wrong").Level);
        Assert.Equal(5, HintLadder.NextLevel(top, "giveup").Level);
        Assert.Equal(3, HintLadder.NextLevel(new LadderState(0, 2), "hint").Level);
        Assert.Equal(4, HintLadder.NextLevel(new LadderState(0, 2), "more").Level);
        Assert.Equal(5, HintLadder.NextLevel(new LadderState(0, 2), "giveup").Level);
        Assert.Equal(3, HintLadder.NextLevel(new LadderState(2, 1), "wrong").Level);
        Assert.Equal(2, HintLadder.NextLevel(new LadderState(1, 1), "wrong").Level);
    }

    // 派生断言用的轻量归一化：只用来查「1–4 级是否出现选项文本」，
    // 正式的泄漏判定走 HintLadder.LeakCheck（与 JS 侧同一套规则）
    private static string Norm(string? s)
    {
        if (s == null) return "";
        var sb = new StringBuilder();
        foreach (var ch in s)
        {
            var c = ch;
            if (c >= '\uFF01' && c <= '\uFF5E') c = (char)(c - 0xFEE0);
            else if (c == '\u3000') c = ' ';
            if (char.IsWhiteSpace(c)) continue;
            if ("!?.,;:()[]{}<>\"'`、。，；：（）【】「」『』".IndexOf(c) >= 0) continue;
            sb.Append(char.ToLowerInvariant(c));
        }
        return sb.ToString();
    }

    // 题库里会被当成「选项」的全部文本：选项、匹配左右列、排序项、填空答案
    private static List<string> OptionStrings(JsonElement q)
    {
        var list = new List<string>();
        if (q.ValueKind != JsonValueKind.Object) return list;
        if (q.TryGetProperty("options", out var opts) && opts.ValueKind == JsonValueKind.Array)
        {
            foreach (var o in opts.EnumerateArray()) list.Add(o.ToString());
        }
        if (q.TryGetProperty("pairs", out var pairs) && pairs.ValueKind == JsonValueKind.Array)
        {
            foreach (var p in pairs.EnumerateArray())
            {
                if (p.ValueKind != JsonValueKind.Array) continue;
                foreach (var x in p.EnumerateArray()) list.Add(x.ToString());
            }
        }
        if (q.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
        {
            foreach (var it in items.EnumerateArray()) list.Add(it.ToString());
        }
        if (q.TryGetProperty("answers", out var answers) && answers.ValueKind == JsonValueKind.Array)
        {
            foreach (var a in answers.EnumerateArray()) list.Add(a.ToString());
        }
        return list;
    }

    private static bool HasOptionText(string text, JsonElement q)
    {
        var t = Norm(text);
        foreach (var o in OptionStrings(q))
        {
            var n = Norm(o);
            if (n.Length > 0 && t.Contains(n, StringComparison.Ordinal)) return true;
        }
        return false;
    }
}
