using System.Text.Json;
using System.Text.RegularExpressions;
using AstralPath.Core.Agent;

namespace AstralPath.Core.Quiz;

/// <summary>出题协议的结构化错误（code / message / hint 三段式，与 ErrorCatalog 口径一致）。</summary>
public sealed record GenError(string Code, string Message, string Hint);

/// <summary>解析后的题目草稿（六类题型共用；无关字段为 null）。</summary>
public sealed record GenQuestion(
    string Stem,
    string AnswerKind,
    IReadOnlyList<string>? Options = null,
    int? CorrectIndex = null,
    IReadOnlyList<int>? Correct = null,
    bool? TrueFalse = null,
    IReadOnlyList<string>? Answers = null,
    IReadOnlyList<(string Left, string Right)>? Pairs = null,
    IReadOnlyList<string>? Items = null,
    string Explain = "");

public sealed record GenParseResult(bool Ok, GenQuestion? Question, GenError? Error);

/// <summary>
/// 严格 JSON 出题协议（审计 §10）：按题型逐类写约束，解析失败返回结构化错误、不入库。
/// 与 shared/question-gen.js 同语义，共用 eval/golden/question-gen.json 金样。
/// </summary>
public static class QuestionGenProtocol
{
    public static readonly string[] Kinds =
        { "choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering" };

    private static readonly Dictionary<string, string> Constraints = new(StringComparer.Ordinal)
    {
        ["choice"] = "只输出 {\"stem\":\"题干\",\"options\":[\"A\",\"B\",\"C\",\"D\"],\"answer\":0,\"explain\":\"解析\"}；answer 必须是 0..3 的整数下标。",
        ["multiple_choice"] = "只输出 {\"stem\":\"题干\",\"options\":[\"A\",\"B\",\"C\",\"D\"],\"answer\":[0,1],\"explain\":\"解析\"}；answer 是 ≥2 个互异下标数组。",
        ["true_false"] = "只输出 {\"stem\":\"陈述句\",\"answer\":true,\"explain\":\"解析\"}；answer 只能是 true 或 false。",
        ["fill_blank"] = "只输出 {\"stem\":\"含____的题干\",\"answer\":\"标准答案\",\"explain\":\"解析\"}；answer 为非空字符串。",
        ["matching"] = "只输出 {\"stem\":\"把左侧与右侧匹配\",\"pairs\":\"左1-右1|左2-右2\",\"explain\":\"解析\"}；pairs 用 | 分隔组、- 分隔左右，至少 2 组。",
        ["ordering"] = "只输出 {\"stem\":\"按顺序排列\",\"items\":\"项1|项2|项3\",\"explain\":\"解析\"}；items 用 | 分隔，至少 2 项且互不重复。"
    };

    public static string Prompt(string? kind)
    {
        var k = string.IsNullOrWhiteSpace(kind) ? "choice" : kind!;
        var c = Constraints.TryGetValue(k, out var v) ? v : Constraints["choice"];
        return "你是教材命题专家。严格输出单个 JSON 对象，不要任何多余文字或 Markdown 代码块。\n" +
               "硬性要求：1) 题目科学严谨、答案唯一无争议；2) 必须符合下面的题型协议；\n" + c;
    }

    public static GenParseResult Parse(string? text, string? kind)
    {
        var k = string.IsNullOrWhiteSpace(kind) ? "choice" : kind!;
        if (!Kinds.Contains(k))
            return Fail("gen.invalid_kind", "未知题型：" + k, "可选：" + string.Join("/", Kinds));
        var j = JsonLoose.Parse(text);
        if (j is null || j.Value.ValueKind != JsonValueKind.Object)
            return Fail("gen.invalid_json", "输出不是合法 JSON 对象", "只输出一个 JSON 对象，不要多余文字");
        var root = j.Value;
        if (!root.TryGetProperty("stem", out var stemEl) || stemEl.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(stemEl.GetString()))
            return Fail("gen.missing_field", "缺少 stem 题干", "{\"stem\":\"题干\", ...}");
        var stem = Limit(stemEl.GetString()!.Trim(), 240);
        var explain = root.TryGetProperty("explain", out var ex) && ex.ValueKind == JsonValueKind.String ? Limit(ex.GetString()!.Trim(), 240) : "";

        return k switch
        {
            "choice" => ParseChoice(root, stem, explain),
            "multiple_choice" => ParseMultiple(root, stem, explain),
            "true_false" => ParseTrueFalse(root, stem, explain),
            "fill_blank" => ParseFill(root, stem, explain),
            "matching" => ParseMatching(root, stem, explain),
            _ => ParseOrdering(root, stem, explain)
        };
    }

    private static GenParseResult Fail(string code, string message, string hint)
        => new(false, null, new GenError(code, message, hint));

    private static GenParseResult Ok(GenQuestion q) => new(true, q, null);

    private static string Limit(string s, int n) => s.Length <= n ? s : s.Substring(0, n);

    private static List<string>? OptionsOf(JsonElement root)
    {
        if (!root.TryGetProperty("options", out var opts) || opts.ValueKind != JsonValueKind.Array || opts.GetArrayLength() != 4)
            return null;
        var list = new List<string>(4);
        foreach (var o in opts.EnumerateArray())
            list.Add(o.ValueKind == JsonValueKind.String ? o.GetString()!.Trim() : o.ToString().Trim());
        return list;
    }

    private static GenParseResult ParseChoice(JsonElement root, string stem, string explain)
    {
        var opts = OptionsOf(root);
        if (opts is null) return Fail("gen.invalid_answer", "options 必须是 4 项", "{\"options\":[\"A\",\"B\",\"C\",\"D\"],\"answer\":0}");
        var ans = 0;
        if (!root.TryGetProperty("answer", out var a)) return Fail("gen.invalid_answer", "answer 必须是 0..3 的整数下标", "answer 示例：0");
        if (a.ValueKind == JsonValueKind.Number && a.TryGetInt32(out var n)) ans = n;
        else if (a.ValueKind == JsonValueKind.String && Regex.IsMatch(a.GetString()!.Trim(), "^[A-Da-d]$"))
            ans = char.ToUpperInvariant(a.GetString()!.Trim()[0]) - 'A';
        else return Fail("gen.invalid_answer", "answer 必须是 0..3 的整数下标", "answer 示例：0");
        if (ans < 0 || ans > 3) return Fail("gen.invalid_answer", "answer 必须是 0..3 的整数下标", "answer 示例：0");
        return Ok(new GenQuestion(stem, "choice", opts, CorrectIndex: ans, Explain: explain));
    }

    private static GenParseResult ParseMultiple(JsonElement root, string stem, string explain)
    {
        var opts = OptionsOf(root);
        if (opts is null) return Fail("gen.invalid_answer", "options 必须是 4 项", "{\"options\":[\"A\",\"B\",\"C\",\"D\"],\"answer\":[0,1]}");
        if (!root.TryGetProperty("answer", out var a) || a.ValueKind != JsonValueKind.Array)
            return Fail("gen.invalid_answer", "answer 必须是 ≥2 个 0..3 的互异下标数组", "answer 示例：[0,1]");
        var list = new List<int>();
        foreach (var x in a.EnumerateArray())
        {
            if (x.ValueKind != JsonValueKind.Number || !x.TryGetInt32(out var n) || n < 0 || n > 3)
                return Fail("gen.invalid_answer", "answer 必须是 ≥2 个 0..3 的互异下标数组", "answer 示例：[0,1]");
            list.Add(n);
        }
        if (list.Count < 2) return Fail("gen.invalid_answer", "answer 必须是 ≥2 个 0..3 的互异下标数组", "answer 示例：[0,1]");
        if (list.Distinct().Count() != list.Count) return Fail("gen.invalid_answer", "answer 下标不能重复", "answer 示例：[0,1]");
        list.Sort();
        return Ok(new GenQuestion(stem, "multiple_choice", opts, Correct: list, Explain: explain));
    }

    private static GenParseResult ParseTrueFalse(JsonElement root, string stem, string explain)
    {
        if (!root.TryGetProperty("answer", out var a) || (a.ValueKind != JsonValueKind.True && a.ValueKind != JsonValueKind.False))
            return Fail("gen.invalid_answer", "answer 必须是 true 或 false", "{\"answer\":true}");
        return Ok(new GenQuestion(stem, "true_false", TrueFalse: a.GetBoolean(), Explain: explain));
    }

    private static GenParseResult ParseFill(JsonElement root, string stem, string explain)
    {
        if (!root.TryGetProperty("answer", out var a) || a.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(a.GetString()))
            return Fail("gen.invalid_answer", "answer 必须是非空字符串", "{\"answer\":\"借贷\"}");
        return Ok(new GenQuestion(stem, "fill_blank", Answers: new[] { a.GetString()!.Trim() }, Explain: explain));
    }

    private static GenParseResult ParseMatching(JsonElement root, string stem, string explain)
    {
        if (!root.TryGetProperty("pairs", out var p)) return Fail("gen.invalid_format", "pairs 至少 2 组，格式 左1-右1|左2-右2", "{\"pairs\":\"银行存款-资产类|实收资本-所有者权益类\"}");
        var list = new List<(string, string)>();
        if (p.ValueKind == JsonValueKind.Array) CollectPairArray(p, list);
        else if (p.ValueKind == JsonValueKind.String) CollectPairString(p.GetString()!, list);
        if (list.Count < 2) return Fail("gen.invalid_format", "pairs 至少 2 组，格式 左1-右1|左2-右2", "{\"pairs\":\"银行存款-资产类|实收资本-所有者权益类\"}");
        if (list.Select(x => x.Item1).Distinct().Count() != list.Count || list.Select(x => x.Item2).Distinct().Count() != list.Count)
            return Fail("gen.invalid_format", "pairs 左右两侧均不得重复", "{\"pairs\":\"左1-右1|左2-右2\"}");
        return Ok(new GenQuestion(stem, "matching", Pairs: list, Explain: explain));
    }

    private static void CollectPairArray(JsonElement p, List<(string, string)> list)
    {
        foreach (var it in p.EnumerateArray())
        {
            if (it.ValueKind != JsonValueKind.Array || it.GetArrayLength() != 2) continue;
            var l = it[0].ValueKind == JsonValueKind.String ? it[0].GetString()!.Trim() : it[0].ToString().Trim();
            var r = it[1].ValueKind == JsonValueKind.String ? it[1].GetString()!.Trim() : it[1].ToString().Trim();
            if (l.Length > 0 && r.Length > 0) list.Add((l, r));
        }
    }

    private static void CollectPairString(string raw, List<(string, string)> list)
    {
        foreach (var seg in raw.Split('|'))
        {
            var parts = seg.Split('-', 2);
            if (parts.Length == 2 && parts[0].Trim().Length > 0 && parts[1].Trim().Length > 0)
                list.Add((parts[0].Trim(), parts[1].Trim()));
        }
    }

    private static GenParseResult ParseOrdering(JsonElement root, string stem, string explain)
    {
        if (!root.TryGetProperty("items", out var it)) return Fail("gen.invalid_format", "items 至少 2 项，用 | 分隔", "{\"items\":\"第一步|第二步|第三步\"}");
        var list = new List<string>();
        if (it.ValueKind == JsonValueKind.Array)
            foreach (var x in it.EnumerateArray()) { var s = x.ValueKind == JsonValueKind.String ? x.GetString()!.Trim() : x.ToString().Trim(); if (s.Length > 0) list.Add(s); }
        else if (it.ValueKind == JsonValueKind.String)
            foreach (var s in it.GetString()!.Split('|')) { var t = s.Trim(); if (t.Length > 0) list.Add(t); }
        if (list.Count < 2) return Fail("gen.invalid_format", "items 至少 2 项，用 | 分隔", "{\"items\":\"第一步|第二步|第三步\"}");
        if (list.Distinct().Count() != list.Count) return Fail("gen.invalid_format", "items 不能重复", "{\"items\":\"项1|项2|项3\"}");
        return Ok(new GenQuestion(stem, "ordering", Items: list, Explain: explain));
    }
}
