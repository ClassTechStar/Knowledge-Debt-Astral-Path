using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace AstralPath.Core.Coach;

/// <summary>提示阶梯的一级提示（Level 1..5，Kind 为 probe/locate/name/skeleton/reveal）。</summary>
public sealed record HintLevel(int Level, string Kind, string Text);

/// <summary>泄漏判定结果：Leak 为真时 Reason 取 answer_text / option_letter / answer_value。</summary>
public sealed record LeakResult(bool Leak, string Reason);

/// <summary>阶梯状态：Stall 为停滞计数（上限 3），Level 为当前级（1..5）。</summary>
public sealed record LadderState(int Stall, int Level);

/// <summary>
/// 五级提示阶梯（反依赖反馈）。
/// 与 shared/hint-ladder.js 同语义，共用 eval/golden/hint-ladder.json 金样
/// （tests/AstralPath.Core.Tests/HintLadderTests.cs 与 scripts/hint_ladder_runner.js 对拍）。
/// 纯函数：不碰 IO；1–4 级只出提示不出答案，第 5 级才揭示答案与 why 并追问回述。
/// </summary>
public static class HintLadder
{
    public const int Levels = 5;

    private const int MaxStall = 3;    // 停滞上限：连续 3 次无实质进展才升到第 3 级
    private const int HintCap = 4;     // 「再给点」最多给到骨架级；第 5 级只能由揭示触发
    private const int QuoteLimit = 30; // 题干摘录上限：太长会把无关条件一起端出来
    private const string Letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    private const string ClauseEnd = "。！？；!?;\r\n";
    // 归一化时要剔除的标点：中英文都算，保证「答案是 A。」与「答案是a」等价
    private const string Punct =
        " \t\u3000!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~\u2018\u2019\u201c\u201d\u2014\u2026\u00B7\u3001\u3002\u3008\u3009\u300A\u300B\u300C\u300D\u300E\u300F\u3010\u3011\u3014\u3015\u301C";

    private const string L1Text = "你觉得这道题在问什么？你先试了哪条路？";
    private const string L2Generic = "回到题干给出的条件，先判断这一句在约束什么——这个条件对应哪个知识点？";
    private const string L3Generic = "这里要用这一知识点的定义来判断，先回忆它的要点。";
    private const string L5Tail = "回述一下：用自己的话说一遍为什么是这个答案？";
    private const string NoUnique = "这道题没有唯一答案，下面是判断要点。";

    // 兜底的兜底：连通用文案都可能撞上选项文本时，用这几句不含业务词的句子
    private static readonly string[] Neutral =
    {
        "先别急着下结论，把题干再读一遍。",
        "回到题干里找那句限制条件。",
        "先回忆这个知识点的定义要点。",
        "先拆解题目要求的两步，再自己填空。"
    };

    // ── 归一化：比对答案文本与选项字母必须同口径，否则全角/大小写/空格能绕过检查 ──

    private static string FoldWidth(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var ch in s)
        {
            var c = ch;
            if (c >= '\uFF01' && c <= '\uFF5E') c = (char)(c - 0xFEE0);
            else if (c == '\u3000') c = ' ';
            sb.Append(c);
        }
        return sb.ToString();
    }

    // 比对答案文本用：全角折半角、去空白、去标点、小写
    private static string NormText(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var folded = FoldWidth(s).ToLowerInvariant();
        var sb = new StringBuilder(folded.Length);
        foreach (var c in folded)
        {
            if (char.IsWhiteSpace(c)) continue;
            if (Punct.IndexOf(c) >= 0) continue;
            sb.Append(c);
        }
        return sb.ToString();
    }

    // 比对选项字母用：保留标点，因为点号与冒号本身就是字母标记的判据
    private static string NormMark(string? s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var folded = FoldWidth(s).ToLowerInvariant();
        var sb = new StringBuilder(folded.Length);
        foreach (var c in folded)
        {
            if (char.IsWhiteSpace(c)) continue;
            sb.Append(c);
        }
        return sb.ToString();
    }

    private static bool HasNorm(string? hay, string? needle)
    {
        var n = NormText(needle);
        return n.Length > 0 && NormText(hay).Contains(n, StringComparison.Ordinal);
    }

    // ── 题目取数：与题库 schema 对齐，缺字段一律降级为「没有」 ──

    private static string KindOf(JsonElement q)
    {
        if (q.ValueKind != JsonValueKind.Object) return "choice";
        if (!q.TryGetProperty("answer_kind", out var k) || k.ValueKind == JsonValueKind.Null) return "choice";
        var s = k.ToString();
        return string.IsNullOrEmpty(s) ? "choice" : s;
    }

    private static List<string> OptionsOf(JsonElement q)
    {
        var list = new List<string>();
        if (q.ValueKind != JsonValueKind.Object) return list;
        if (q.TryGetProperty("options", out var arr) && arr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in arr.EnumerateArray()) list.Add(item.ToString());
            return list;
        }
        if (q.TryGetProperty("opts", out var alt) && alt.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in alt.EnumerateArray()) list.Add(item.ToString());
        }
        return list;
    }

    private static string Trimmed(JsonElement? v)
    {
        if (v == null || v.Value.ValueKind == JsonValueKind.Null) return "";
        return (v.Value.ToString() ?? "").Trim();
    }

    private static int ToIndex(JsonElement v)
    {
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n)) return n;
        if (v.ValueKind == JsonValueKind.String)
        {
            var s = v.GetString();
            if (s != null && int.TryParse(s.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var p))
            {
                return p;
            }
        }
        return -1;
    }

    private static int CorrectIndexOf(JsonElement q)
    {
        if (q.ValueKind != JsonValueKind.Object) return -1;
        if (q.TryGetProperty("correct_index", out var v) && v.ValueKind != JsonValueKind.Null) return ToIndex(v);
        if (q.TryGetProperty("ci", out var v2) && v2.ValueKind != JsonValueKind.Null) return ToIndex(v2);
        return -1;
    }

    private static List<int> IndexList(JsonElement q, string key)
    {
        var list = new List<int>();
        if (q.ValueKind != JsonValueKind.Object) return list;
        if (!q.TryGetProperty(key, out var arr) || arr.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in arr.EnumerateArray())
        {
            var n = ToIndex(item);
            if (n >= 0) list.Add(n);
        }
        return list;
    }

    private static List<string> StringList(JsonElement q, string key)
    {
        var list = new List<string>();
        if (q.ValueKind != JsonValueKind.Object) return list;
        if (!q.TryGetProperty(key, out var arr) || arr.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in arr.EnumerateArray()) list.Add(item.ToString());
        return list;
    }

    private static List<List<string>> PairList(JsonElement q)
    {
        var list = new List<List<string>>();
        if (q.ValueKind != JsonValueKind.Object) return list;
        if (!q.TryGetProperty("pairs", out var arr) || arr.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in arr.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Array) continue;
            var pair = new List<string>();
            foreach (var x in item.EnumerateArray()) pair.Add(x.ToString());
            list.Add(pair);
        }
        return list;
    }

    // 正确答案文本：单选/多选取选项文本，匹配取右列，排序取排序项
    private static List<string> AnswerTexts(JsonElement q)
    {
        var kind = KindOf(q);
        var list = new List<string>();
        var opts = OptionsOf(q);
        if (kind == "choice")
        {
            var ci = CorrectIndexOf(q);
            if (ci >= 0 && ci < opts.Count) list.Add(opts[ci]);
        }
        else if (kind == "multiple_choice")
        {
            var cor = IndexList(q, "correct");
            foreach (var ix in cor)
            {
                if (ix < opts.Count) list.Add(opts[ix]);
            }
        }
        else if (kind == "matching")
        {
            foreach (var pair in PairList(q))
            {
                if (pair.Count == 2) list.Add(pair[1]);
            }
        }
        else if (kind == "ordering")
        {
            list = StringList(q, "items");
        }
        return list;
    }

    // fill_blank 的可接受答案串：单列一类，泄漏判定要区分「答案文本」与「答案值」
    private static List<string> AnswerValues(JsonElement q)
    {
        var list = new List<string>();
        if (KindOf(q) != "fill_blank") return list;
        if (q.ValueKind == JsonValueKind.Object && q.TryGetProperty("answers", out var arr))
        {
            if (arr.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in arr.EnumerateArray()) list.Add(item.ToString());
                return list;
            }
        }
        if (q.ValueKind == JsonValueKind.Object && q.TryGetProperty("answer", out var a)
            && a.ValueKind != JsonValueKind.Null)
        {
            list.Add(a.ToString());
        }
        return list;
    }

    // 选项文本（含匹配左右列与排序项）：1–4 级连错误选项也不许出现，
    // 否则「排除法」提示会变成反向暗示
    private static List<string> OptionTexts(JsonElement q)
    {
        var list = new List<string>();
        list.AddRange(OptionsOf(q));
        if (KindOf(q) == "matching")
        {
            foreach (var pair in PairList(q))
            {
                if (pair.Count == 2) { list.Add(pair[0]); list.Add(pair[1]); }
            }
        }
        if (KindOf(q) == "ordering")
        {
            list.AddRange(StringList(q, "items"));
        }
        return list;
    }

    // 正确选项的字母标记（只有选择类题型有）
    private static List<string> LettersOf(JsonElement q)
    {
        var kind = KindOf(q);
        var list = new List<string>();
        var opts = OptionsOf(q);
        if (kind == "choice")
        {
            var ci = CorrectIndexOf(q);
            if (ci >= 0 && ci < Letters.Length && ci < opts.Count) list.Add(Letters[ci].ToString());
        }
        else if (kind == "multiple_choice")
        {
            foreach (var ix in IndexList(q, "correct"))
            {
                if (ix < Letters.Length && ix < opts.Count) list.Add(Letters[ix].ToString());
            }
        }
        return list;
    }

    // ── 泄漏判定 ──

    // 字母标记两种形态都要认：「A.」这种点号形态，与「答案是A」「选 A」这种语境形态
    private static bool HasLetterMark(string? text, List<string> letters)
    {
        var m = NormMark(text);
        foreach (var raw in letters)
        {
            var l = raw.ToLowerInvariant();
            if (m.Contains(l + ".", StringComparison.Ordinal)) return true;
            if (m.Contains(l + "、", StringComparison.Ordinal)) return true;
            if (m.Contains(l + ")", StringComparison.Ordinal)) return true;
            if (m.Contains(l + ":", StringComparison.Ordinal)) return true;
            if (m.Contains(l + "：", StringComparison.Ordinal)) return true;
            if (Regex.IsMatch(m, "(?:答案|选项|应选|应为|选)[是为:：]?" + l)) return true;
            if (Regex.IsMatch(m, l + "[是为]?(?:答案|正确选项|正确项)")) return true;
        }
        return false;
    }

    // 判定顺序固定：答案文本 → 选项字母 → 答案值，
    // 这样同一段文本永远得到同一个 reason，两端才能逐条对拍
    private static string LeakReason(string? text, JsonElement q)
    {
        foreach (var t in AnswerTexts(q))
        {
            if (HasNorm(text, t)) return "answer_text";
        }
        if (HasLetterMark(text, LettersOf(q))) return "option_letter";
        foreach (var v in AnswerValues(q))
        {
            if (HasNorm(text, v)) return "answer_value";
        }
        return "";
    }

    // 守卫比 LeakCheck 更严：1–4 级连「错误选项文本」也不许出现
    private static string GuardReason(string? text, JsonElement q)
    {
        var reason = LeakReason(text, q);
        if (reason.Length > 0) return reason;
        foreach (var o in OptionTexts(q))
        {
            if (HasNorm(text, o)) return "option_text";
        }
        return "";
    }

    // ── 题干定位：分句后取「问句所在的那一句」 ──

    private static string Truncate(string s, int limit)
        => s.Length > limit ? s.Substring(0, limit - 1) + "…" : s;

    // 为什么要分句：L2 要指「第几句」；整段复述会把无关条件一起端出来，泄漏面反而变大
    private static (string Quote, int Index)? ClauseOf(string? stem)
    {
        var s = (stem ?? "").Trim();
        if (s.Length == 0) return null;
        var clauses = new List<(string Text, bool Asked)>();
        var buf = new StringBuilder();
        foreach (var ch in s)
        {
            if (ClauseEnd.IndexOf(ch) >= 0)
            {
                var t = buf.ToString().Trim();
                if (t.Length > 0) clauses.Add((t, ch == '？' || ch == '?'));
                buf.Clear();
            }
            else
            {
                buf.Append(ch);
            }
        }
        var tail = buf.ToString().Trim();
        if (tail.Length > 0) clauses.Add((tail, false));
        if (clauses.Count == 0) return null;
        var target = clauses.Count - 1;
        for (var i = 0; i < clauses.Count; i++)
        {
            if (clauses[i].Asked) { target = i; break; }
        }
        return (Truncate(clauses[target].Text, QuoteLimit), target + 1);
    }

    // ── 五级文案 ──

    private static string LocateText(JsonElement q)
    {
        var stem = q.ValueKind == JsonValueKind.Object && q.TryGetProperty("stem", out var s) ? s : default;
        var clue = ClauseOf(Trimmed(stem));
        if (clue == null) return L2Generic;
        var head = clue.Value.Index == 1
            ? "看题干开头这句的条件「"
            : "看题干第 " + clue.Value.Index + " 句的条件「";
        return head + clue.Value.Quote + "」——这个条件对应哪个知识点？";
    }

    private static string NameText(JsonElement q, string? kpTitle)
    {
        var kp = (kpTitle ?? "").Trim();
        if (kp.Length == 0 && q.ValueKind == JsonValueKind.Object && q.TryGetProperty("kp_id", out var id))
        {
            kp = Trimmed(id);
        }
        if (kp.Length == 0) return L3Generic;
        return "这里要用「" + kp + "」的定义来判断，先回忆它的要点。";
    }

    // 两步骨架按题型给：题型决定「先想什么」，但绝不引用任何选项文本
    private static (string First, string Second) StepsOf(string kind) => kind switch
    {
        "choice" => ("先把明显不符合的排除", "在剩下的里逐条比对定义"),
        "multiple_choice" => ("逐条判断每个选项是否成立并记下来", "把成立的项挑出来"),
        "true_false" => ("把命题里的关键概念圈出来", "对照定义判断它是否成立"),
        "fill_blank" => ("把定义里的要素列出来", "把空补上"),
        "matching" => ("先看左边每一项属于哪一类", "把右边的类别依次对上"),
        "ordering" => ("找出每一步的前置条件", "按条件排成一条先后链"),
        _ => ("把题目问的东西拆成要素", "按要素逐条核对再下结论")
    };

    private static string SkeletonText(string kind)
    {
        var s = StepsOf(kind);
        return "第一步：" + s.First + "；第二步：" + s.Second + "。你来填。";
    }

    private static string WhySentence(JsonElement q)
    {
        var w = q.ValueKind == JsonValueKind.Object && q.TryGetProperty("why", out var y) ? Trimmed(y) : "";
        return w.Length > 0 ? w + "。" : "";
    }

    private static string RevealChoice(JsonElement q)
    {
        var opts = OptionsOf(q);
        var ci = CorrectIndexOf(q);
        return ci >= 0 && ci < opts.Count ? "答案是「" + opts[ci] + "」。" : NoUnique;
    }

    private static string RevealMultiple(JsonElement q)
    {
        var opts = OptionsOf(q);
        var txt = new List<string>();
        foreach (var ix in IndexList(q, "correct"))
        {
            if (ix < opts.Count) txt.Add(opts[ix]);
        }
        return txt.Count > 0 ? "答案是「" + string.Join("、", txt) + "」。" : NoUnique;
    }

    private static string RevealBool(JsonElement q)
    {
        if (q.ValueKind == JsonValueKind.Object)
        {
            if (q.TryGetProperty("correct", out var c) && c.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                return c.ValueKind == JsonValueKind.True ? "答案是「正确」。" : "答案是「错误」。";
            }
            if (q.TryGetProperty("true_false", out var t) && t.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                return t.ValueKind == JsonValueKind.True ? "答案是「正确」。" : "答案是「错误」。";
            }
        }
        return NoUnique;
    }

    private static string RevealFill(JsonElement q)
    {
        var vals = AnswerValues(q);
        return vals.Count > 0 ? "答案是「" + vals[0] + "」。" : NoUnique;
    }

    private static string RevealMatching(JsonElement q)
    {
        var ps = new List<string>();
        foreach (var pair in PairList(q))
        {
            if (pair.Count == 2) ps.Add(pair[0] + "→" + pair[1]);
        }
        return ps.Count > 0 ? "答案是：" + string.Join("；", ps) + "。" : NoUnique;
    }

    private static string RevealOrdering(JsonElement q)
    {
        var items = StringList(q, "items");
        return items.Count > 0 ? "正确顺序是：" + string.Join("→", items) + "。" : NoUnique;
    }

    private static string RevealFree(JsonElement q)
    {
        var c = q.ValueKind == JsonValueKind.Object && q.TryGetProperty("correct", out var v) ? Trimmed(v) : "";
        return c.Length > 0 ? "答案是「" + c + "」。" : NoUnique;
    }

    // 第 5 级才允许泄漏：给答案 + why + 一句回述提问
    private static string RevealText(JsonElement q)
    {
        var kind = KindOf(q);
        var head = kind switch
        {
            "choice" => RevealChoice(q),
            "multiple_choice" => RevealMultiple(q),
            "true_false" => RevealBool(q),
            "fill_blank" => RevealFill(q),
            "matching" => RevealMatching(q),
            "ordering" => RevealOrdering(q),
            _ => RevealFree(q)
        };
        return head + WhySentence(q) + L5Tail;
    }

    // 守卫命中时的安全文案：先退到该级的通用版，再退到不含业务词的兜底版
    private static string SafeFallback(int index) => index switch
    {
        1 => L2Generic,
        2 => L3Generic,
        3 => SkeletonText("none"),
        _ => L1Text
    };

    /// <summary>build 的 C# 镜像：返回 5 级提示全文（kpTitle 缺省退回 question.kp_id）。</summary>
    public static IReadOnlyList<HintLevel> Build(JsonElement question, string? kpTitle = null)
    {
        var q = question;
        var kinds = new[] { "probe", "locate", "name", "skeleton", "reveal" };
        var texts = new[]
        {
            L1Text,
            LocateText(q),
            NameText(q, kpTitle),
            SkeletonText(KindOf(q)),
            RevealText(q)
        };
        var list = new List<HintLevel>();
        for (var i = 0; i < Levels; i++)
        {
            var text = texts[i];
            // 1–4 级必须无泄漏：生成后自检，命中就换安全文案（模块自身兜底，不指望调用方）
            if (i < Levels - 1 && GuardReason(text, q).Length > 0)
            {
                text = SafeFallback(i);
                if (GuardReason(text, q).Length > 0) text = Neutral[i];
            }
            list.Add(new HintLevel(i + 1, kinds[i], text));
        }
        return list;
    }

    /// <summary>泄漏判定：Reason 取 answer_text / option_letter / answer_value / ""。</summary>
    public static LeakResult LeakCheck(string? text, JsonElement question)
    {
        var reason = LeakReason(text, question);
        return new LeakResult(reason.Length > 0, reason);
    }

    /// <summary>
    /// 停滞计数：连续 blank/unknown/repeat 递增（上限 3），progress 清零；未知事件不改状态。
    /// </summary>
    public static LadderState Stall(LadderState state, string eventType)
    {
        if (eventType == "progress") return new LadderState(0, state.Level);
        if (eventType is "blank" or "unknown" or "repeat")
        {
            return new LadderState(Math.Max(0, Math.Min(state.Stall + 1, MaxStall)), state.Level);
        }
        return new LadderState(state.Stall, state.Level);
    }

    // 升级目标：停滞 1 次至少到第 2 级，停滞 2 次至少到第 3 级
    private static int WrongTarget(int stallCount, int cur)
    {
        // 骨架给完还错就直接揭示（§7「第 4 级后仍错」），否则用户会卡在第 4 级
        if (cur >= HintCap) return Levels;
        if (stallCount >= 2) return 3;
        if (stallCount >= 1) return 2;
        return 1;
    }

    /// <summary>
    /// 升级级数：只往高处推，已达上限不再上升，也绝不回退；未知动作不改状态。
    /// </summary>
    public static LadderState NextLevel(LadderState state, string action)
    {
        var cur = Math.Max(0, Math.Min(state.Level, Levels));
        var target = cur;
        if (action == "wrong") target = WrongTarget(state.Stall, cur);
        else if (action == "hint") target = Math.Min(cur + 1, HintCap);
        else if (action == "more") target = HintCap;
        else if (action == "giveup") target = Levels;
        return new LadderState(state.Stall, Math.Max(cur, Math.Min(target, Levels)));
    }
}
