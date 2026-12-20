using System.Text;
using System.Text.Json;

namespace AstralPath.Core.Quiz;

/// <summary>
/// 六类题型确定性判题（题库 schema v2）。
/// 与 shared/question-judge.js 同语义，共用 eval/golden/question-judge.json 金样
/// （tests/AstralPath.Core.Tests/QuestionJudgeTests.cs 与 scripts/question_judge_runner.js 对拍）。
/// 判题只产出布尔结果，ScoreCalculator 与 SaleStateMachine 不感知题型。
/// 未知题型一律判错（fail-closed）。
/// </summary>
public static class QuestionJudge
{
    public static readonly string[] Kinds =
        { "choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering" };

    private static readonly char[] Trailing = { '。', '．', '.', '；', ';', '，', ',', '、', '！', '!', '？', '?' };

    public static string KindOf(JsonElement q)
        => q.ValueKind == JsonValueKind.Object && q.TryGetProperty("answer_kind", out var k)
            && k.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(k.GetString())
            ? k.GetString()!
            : "choice";

    /// <summary>文本规范化：全角转半角、小写、合并空白、去尾部标点（与 JS 逐条一致）。</summary>
    public static string NormalizeText(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder(s.Length);
        foreach (var ch in s)
        {
            var c = ch;
            if (c >= '！' && c <= '～') c = (char)(c - 0xFEE0);
            else if (c == '　') c = ' ';
            sb.Append(c);
        }
        var collapsed = string.Join(" ", sb.ToString().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return collapsed.ToLowerInvariant().TrimEnd(Trailing).Trim();
    }

    /// <summary>判题入口：answer 为 JSON 值（下标 / 布尔 / 字符串 / 数组 / 对象）。</summary>
    public static bool Judge(JsonElement q, JsonElement answer)
    {
        if (q.ValueKind != JsonValueKind.Object) return false;
        return KindOf(q) switch
        {
            "choice" => JudgeChoice(q, answer),
            "multiple_choice" => JudgeMultiple(q, answer),
            "true_false" => JudgeTrueFalse(q, answer),
            "fill_blank" => JudgeFill(q, answer),
            "matching" => JudgeMatching(q, answer),
            "ordering" => JudgeOrdering(q, answer),
            _ => false
        };
    }

    /// <summary>answer 以 JSON 文本传入（测试 / 存储层复用）。</summary>
    public static bool Judge(JsonElement q, string answerJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(answerJson);
            return Judge(q, doc.RootElement);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static int? ToInt(JsonElement e)
    {
        if (e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out var n)) return n;
        if (e.ValueKind == JsonValueKind.String && int.TryParse(e.GetString()?.Trim(), out var s)) return s;
        return null;
    }

    private static int? CorrectIndexOf(JsonElement q)
    {
        if (q.TryGetProperty("correct_index", out var ci)) return ToInt(ci);
        if (q.TryGetProperty("ci", out var c2)) return ToInt(c2);
        return null;
    }

    private static List<int>? IntList(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Array) return null;
        var list = new List<int>();
        foreach (var item in e.EnumerateArray())
        {
            var n = ToInt(item);
            if (n is null) return null;
            list.Add(n.Value);
        }
        return list;
    }

    private static bool JudgeChoice(JsonElement q, JsonElement answer)
    {
        var ci = CorrectIndexOf(q);
        var a = ToInt(answer);
        return ci is not null && a is not null && a == ci;
    }

    private static bool JudgeMultiple(JsonElement q, JsonElement answer)
    {
        if (!q.TryGetProperty("correct", out var cor)) return false;
        var want = IntList(cor);
        var got = IntList(answer);
        if (want is null || got is null) return false;
        return new HashSet<int>(want).SetEquals(got);
    }

    private static bool? ToBool(JsonElement e)
    {
        if (e.ValueKind == JsonValueKind.True) return true;
        if (e.ValueKind == JsonValueKind.False) return false;
        if (e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out var n) && (n == 0 || n == 1)) return n == 1;
        if (e.ValueKind == JsonValueKind.String)
        {
            var s = e.GetString()?.Trim().ToLowerInvariant();
            if (s is "true" or "1") return true;
            if (s is "false" or "0") return false;
        }
        return null;
    }

    private static bool JudgeTrueFalse(JsonElement q, JsonElement answer)
    {
        if (!q.TryGetProperty("correct", out var cor) || (cor.ValueKind != JsonValueKind.True && cor.ValueKind != JsonValueKind.False))
            return false;
        var want = cor.GetBoolean();
        var got = ToBool(answer);
        return got is not null && got.Value == want;
    }

    private static bool JudgeFill(JsonElement q, JsonElement answer)
    {
        if (answer.ValueKind != JsonValueKind.String) return false;
        var got = NormalizeText(answer.GetString());
        if (got.Length == 0) return false;
        var accepted = new List<string>();
        if (q.TryGetProperty("answers", out var arr) && arr.ValueKind == JsonValueKind.Array)
        {
            foreach (var a in arr.EnumerateArray())
                if (a.ValueKind == JsonValueKind.String) accepted.Add(a.GetString() ?? "");
        }
        else if (q.TryGetProperty("answer", out var one) && one.ValueKind == JsonValueKind.String)
        {
            accepted.Add(one.GetString() ?? "");
        }
        return accepted.Any(x => NormalizeText(x) == got);
    }

    private static Dictionary<string, string>? PairMap(JsonElement e)
    {
        var map = new Dictionary<string, string>(StringComparer.Ordinal);
        if (e.ValueKind == JsonValueKind.Array)
        {
            foreach (var p in e.EnumerateArray())
            {
                if (p.ValueKind != JsonValueKind.Array || p.GetArrayLength() != 2) return null;
                var left = NormalizeText(p[0].ValueKind == JsonValueKind.String ? p[0].GetString() : p[0].ToString());
                var right = NormalizeText(p[1].ValueKind == JsonValueKind.String ? p[1].GetString() : p[1].ToString());
                map[left] = right;
            }
            return map.Count > 0 ? map : null;
        }
        if (e.ValueKind == JsonValueKind.Object)
        {
            foreach (var prop in e.EnumerateObject())
            {
                var right = prop.Value.ValueKind == JsonValueKind.String ? prop.Value.GetString() : prop.Value.ToString();
                map[NormalizeText(prop.Name)] = NormalizeText(right);
            }
            return map.Count > 0 ? map : null;
        }
        return null;
    }

    private static bool JudgeMatching(JsonElement q, JsonElement answer)
    {
        if (!q.TryGetProperty("pairs", out var pairs) && !q.TryGetProperty("correct", out pairs)) return false;
        var want = PairMap(pairs);
        var got = PairMap(answer);
        if (want is null || got is null || want.Count != got.Count) return false;
        foreach (var kv in want)
        {
            if (!got.TryGetValue(kv.Key, out var v) || v != kv.Value) return false;
        }
        return true;
    }

    private static bool JudgeOrdering(JsonElement q, JsonElement answer)
    {
        if (!q.TryGetProperty("items", out var items) && !q.TryGetProperty("correct", out items)) return false;
        if (items.ValueKind != JsonValueKind.Array || items.GetArrayLength() < 2) return false;
        if (answer.ValueKind != JsonValueKind.Array || answer.GetArrayLength() != items.GetArrayLength()) return false;
        var want = OrderingItems(items);
        var got = OrderingAnswer(answer, want);
        return got is not null && want.SequenceEqual(got);
    }

    private static List<string> OrderingItems(JsonElement items)
        => items.EnumerateArray().Select(x => NormalizeText(x.ValueKind == JsonValueKind.String ? x.GetString() : x.ToString())).ToList();

    private static List<string>? OrderingAnswer(JsonElement answer, List<string> want)
    {
        var got = new List<string>();
        foreach (var a in answer.EnumerateArray())
        {
            if (a.ValueKind == JsonValueKind.Number && a.TryGetInt32(out var idx))
            {
                if (idx < 0 || idx >= want.Count) return null;
                got.Add(want[idx]);
            }
            else
            {
                got.Add(NormalizeText(a.ValueKind == JsonValueKind.String ? a.GetString() : a.ToString()));
            }
        }
        return got;
    }
}
