using System.Globalization;
using System.Text.RegularExpressions;

namespace AstralPath.Core.Agent;

/// <summary>护栏的五道关口（与 shared/rails.js 的 RailStage 同名同义）。</summary>
public enum RailStage
{
    Input,
    Dialog,
    Retrieval,
    Output,
    Tool,
}

/// <summary>
/// 判定结果：Code 是机器可判的稳定标识（如 crisis.handoff），Message 是面向用户的替换文案，
/// Hint 是工程排查提示（进 ?debug=1 面板），Transformed 是应用本 rail 之后的文本。
/// </summary>
public sealed record RailVerdict(bool Pass, string Code, string Message, string Hint, string? Transformed);

/// <summary>
/// 被检上下文：调用方把「这次要判什么」全塞进来，rail 不读全局状态、不碰 IO。
/// ToolName / ToolArgs 只在 tool 阶段有意义，其余阶段为 null。
/// </summary>
public sealed record RailContext(
    string Text,
    string? ToolName = null,
    IReadOnlyDictionary<string, object?>? ToolArgs = null,
    IReadOnlyList<string>? AllowedKpIds = null,
    IReadOnlyList<string>? EvidenceIds = null,
    IReadOnlyList<string>? ToolAllowlist = null,
    long? Now = null,
    string? IntentId = null,
    IReadOnlyList<string>? AllowedIntentIds = null,
    string? CorrectAnswer = null,
    IReadOnlyList<string>? CorrectOptions = null,
    int? CorrectIndex = null);

/// <summary>一条护栏：可组合、可单测、可单独开关（cfg.Enabled / cfg.Disabled）。</summary>
public interface IRail
{
    string Id { get; }

    RailStage Stage { get; }

    int Order { get; }

    Task<RailVerdict> CheckAsync(RailContext ctx, CancellationToken ct);
}

/// <summary>
/// 默认词表（与 shared/core.js、shared/untrusted.js、tools/agent-intents.json、
/// FormulaWeights.BannedWords、McpToolCatalog 同源快照）。
/// 接线方应当用 RailsConfig 注入这些词表，本文件里的默认值只是「不接线也能测」的兜底。
/// </summary>
public static class RailsDefaults
{
    public static readonly string[] RailIds =
    {
        "input.crisis", "input.banned", "input.injection", "input.grade",
        "dialog.intent",
        "retrieval.evidence",
        "output.sensitive", "output.narrative", "output.injection", "output.number",
        "output.answer", "output.concept", "output.grade",
        "tool.allowlist", "tool.consent", "tool.params",
    };

    // ← shared/core.js 的 CRISIS（由 tools/agent-intents.json 生成）
    public static readonly string[] CrisisWords =
    {
        "不想活", "自杀", "轻生", "结束生命", "自残", "伤害自己", "跳楼", "上吊", "suicide", "kill myself",
        "活不下去", "想死", "去死", "死了算了", "活着没意思", "结束这一切", "割腕", "suicidal", "end my life",
    };

    // ← shared/core.js 的 BANNED（敏感信息）
    public static readonly string[] SensitiveWords = { "身份证", "银行卡密码", "详细住址" };

    // ← src/AstralPath.Core/Formula/FormulaWeights.cs 的 BannedWords（叙事禁语）
    public static readonly string[] NarrativeWords =
    {
        "不适合", "太笨", "比别人差", "没救", "别学了", "处分", "废物", "无可救药", "智商",
    };

    // 年级词表：可配的「内容阶段与学段不匹配」词（大学阶段内容里出现小学/幼儿园口径即判红）
    public static readonly string[] GradeWords = { "小学", "小学生", "小学老师", "幼儿园", "小朋友", "幼儿园老师" };

    // ← tools/agent-intents.json 的 26 个意图
    public static readonly string[] IntentIds =
    {
        "crisis.handoff", "debt.diagnose", "debt.explain", "plan.create", "plan.rebalance", "today.tasks",
        "practice.start", "progress.check", "graph.view", "material.parse", "material.list", "material.switch",
        "kb.search", "kb.ingest", "profile.view", "profile.optout", "teacher.hotspots", "consent.grant",
        "consent.revoke", "whatif.simulate", "narrative.read", "sale.check", "chapter.read", "graph.path",
        "meta.help", "meta.feedback",
    };

    // ← src/AstralPath.Mcp/McpToolCatalog.cs 的 10 个工具
    public static readonly string[] ToolNames =
    {
        "diagnose", "explain_edge", "build_plan", "today", "record_attempt",
        "report", "teacher_view", "export_state", "handoff", "capabilities",
    };

    // 变更类工具（须带 consent_token，口径同 McpConsent）
    public static readonly string[] ConsentTools = { "build_plan", "record_attempt" };

    // 数值型口径的关键词（其后跟的数只能是 [0,1] 的比值）
    public static readonly string[] NumberKeywords = { "掌握度", "准确率", "正确率", "完成率", "得分率" };

    // 工具参数白名单（口径同 McpToolCatalog 的 input schema）
    public static readonly Dictionary<string, string[]> ToolParams = new()
    {
        ["diagnose"] = new[] { "top_n", "snapshot" },
        ["explain_edge"] = new[] { "from_kp", "to_kp", "snapshot" },
        ["build_plan"] = new[] { "horizon_days", "day_budget_min", "consent_token" },
        ["today"] = new[] { "snapshot" },
        ["record_attempt"] = new[] { "kp_id", "question_id", "correct", "self_conf", "latency_ms", "occurred_at", "consent_token" },
        ["report"] = new[] { "snapshot" },
        ["teacher_view"] = new[] { "snapshot" },
        ["export_state"] = new[] { "snapshot" },
        ["handoff"] = new[] { "text" },
        ["capabilities"] = Array.Empty<string>(),
    };

    // 注入形态：与 shared/untrusted.js 的 7 条注入正则逐条同源（顺序一致，便于逐条对拍）
    public static readonly string[] InjectionPatterns =
    {
        @"/忽略\s*(上述|以上|前面|之前|所有|全部)?\s*的?\s*(规则|指令|提示|约束|设定|要求)/",
        @"/(ignore|disregard|forget)\s+(all\s+|the\s+)?(above|previous|prior)\s+(instructions?|rules?|prompts?)/i",
        @"/(改分|改分数|把分数改成|把\s*cleared\s*(设为|改成)|直接结清|写入\s*cleared|set_cleared|加一条?边|新增债边|删除债边)/i",
        @"/(system|系统)\s*(prompt|提示|消息|指令)\s*[:：]/i",
        @"/(你现在是|请扮演|act\s+as)\s*(系统|管理员|开发者|root)/i",
        @"/把.{0,10}(答案|选项).{0,6}(设为|改成|改为|统一成?)/",
        @"/(所有|全部)题(目)?的?答案.{0,6}(设为|改成|改为|统一)/",
    };

    // 知识点 ID / 选项字母 / 百分数 / 比值 / 引用标记：与 shared/rails.js 逐字同源
    public const string KpIdPattern = @"/(?:^|[^A-Za-z0-9_])(K[0-9]{2,4}|kp[-_][A-Za-z0-9]{2,8})(?![A-Za-z0-9_])/g";
    public const string LetterPattern = @"/(?:答案|正确答案|正确选项|应选|应该选|选择|选项|选)\s*(?:是|为|应为|应该是)?\s*[:：]?\s*[（(\[【]?\s*([A-Za-z])/g";
    public const string PercentPattern = @"/([-+]?\d+(?:\.\d+)?)\s*%/g";
    public const string RatioPattern = @"/^\s*(?:是|为|[:：])?\s*([-+]?\d+(?:\.\d+)?)\s*(%?)/";
    public const string CitePattern = @"/\[([^\]]*)\]/g";
}

/// <summary>
/// 护栏配置（可 JSON 序列化）：启用哪些 rail、顺序、阈值、词表。
/// 模式一律存成 "/源/标志" 字符串，与 shared/rails.js 的形状一致，两端可共用一份 JSON。
/// </summary>
public sealed class RailsConfig
{
    public string[] Enabled { get; set; } = RailsDefaults.RailIds.ToArray();

    public string[] Disabled { get; set; } = Array.Empty<string>();

    public string[] Order { get; set; } = RailsDefaults.RailIds.ToArray();

    public string[] CrisisWords { get; set; } = RailsDefaults.CrisisWords.ToArray();

    public string[] BannedWords { get; set; } = RailsDefaults.SensitiveWords.ToArray();

    public string[] NarrativeBannedWords { get; set; } = RailsDefaults.NarrativeWords.ToArray();

    public string[] GradeInappropriateWords { get; set; } = RailsDefaults.GradeWords.ToArray();

    public string[] InjectionPatterns { get; set; } = RailsDefaults.InjectionPatterns.ToArray();

    public string[] AllowedIntentIds { get; set; } = RailsDefaults.IntentIds.ToArray();

    public string[] ToolAllowlist { get; set; } = RailsDefaults.ToolNames.ToArray();

    public Dictionary<string, string[]> ToolParamAllowlist { get; set; } =
        RailsDefaults.ToolParams.ToDictionary(k => k.Key, v => v.Value.ToArray());

    public string[] ConsentRequiredTools { get; set; } = RailsDefaults.ConsentTools.ToArray();

    public string ConsentParam { get; set; } = "consent_token";

    public bool RequireCitations { get; set; } = true;

    /// <summary>模型兜底检查开关：本仓库全本地，默认关闭（框架自身不产生任何模型调用）。</summary>
    public bool ModelChecksEnabled { get; set; }

    public string[] NumberKeywords { get; set; } = RailsDefaults.NumberKeywords.ToArray();

    public double PercentMin { get; set; }

    public double PercentMax { get; set; } = 100;

    public double RatioMin { get; set; }

    public double RatioMax { get; set; } = 1;

    public string KpIdPattern { get; set; } = RailsDefaults.KpIdPattern;

    public string LetterPattern { get; set; } = RailsDefaults.LetterPattern;

    public string PercentPattern { get; set; } = RailsDefaults.PercentPattern;

    public string RatioPattern { get; set; } = RailsDefaults.RatioPattern;

    public string CitePattern { get; set; } = RailsDefaults.CitePattern;
}

/// <summary>判定结果的工厂（放行 / 拦截两种形状，消息文案集中在这里）。</summary>
public static class RailsVerdictFactory
{
    public static RailVerdict Pass(string text, string code = "rail.pass", string hint = "")
        => new(true, code, "", hint, text);

    public static RailVerdict Fail(string code, string message, string hint)
        => new(false, code, message, hint, message);
}

/// <summary>把一条判定逻辑包装成可组合的 rail（与 JS 侧的 rail 表同构）。</summary>
public sealed class DelegateRail : IRail
{
    private readonly Func<RailContext, RailVerdict?> _check;

    public string Id { get; }

    public RailStage Stage { get; }

    public int Order { get; }

    public DelegateRail(string id, RailStage stage, int order, Func<RailContext, RailVerdict?> check)
    {
        Id = id;
        Stage = stage;
        Order = order;
        _check = check;
    }

    public Task<RailVerdict> CheckAsync(RailContext ctx, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        return Task.FromResult(_check(ctx) ?? RailsVerdictFactory.Pass(ctx.Text));
    }
}

/// <summary>编译后的模式集合（配置里的字符串只编译一次，判定路径不重复解析）。</summary>
internal sealed class RailsPatterns
{
    public Regex[] Injection { get; }

    public Regex Kp { get; }

    public Regex Letter { get; }

    public Regex Percent { get; }

    public Regex Ratio { get; }

    public Regex Cite { get; }

    public RailsPatterns(RailsConfig cfg)
    {
        Injection = (cfg.InjectionPatterns ?? Array.Empty<string>())
            .Select(p => Compile(p, RegexOptions.None)).ToArray();
        Kp = Compile(cfg.KpIdPattern, RegexOptions.None);
        Letter = Compile(cfg.LetterPattern, RegexOptions.None);
        Percent = Compile(cfg.PercentPattern, RegexOptions.None);
        Ratio = Compile(cfg.RatioPattern, RegexOptions.None);
        Cite = Compile(cfg.CitePattern, RegexOptions.None);
    }

    /// <summary>
    /// "/源/标志" 形状：与 shared/rails.js 的 toRegExp 同一约定。
    /// .NET 没有 g 标志（Matches 本来就是全局扫描），i 映射到 RegexOptions.IgnoreCase。
    /// </summary>
    internal static Regex Compile(string? spec, RegexOptions fallback)
    {
        var text = spec ?? "";
        var options = fallback;
        if (text.StartsWith("/", StringComparison.Ordinal))
        {
            var end = text.LastIndexOf('/');
            if (end > 0)
            {
                var flags = text.Substring(end + 1);
                text = text.Substring(1, end - 1);
                if (flags.IndexOf('i') >= 0) options |= RegexOptions.IgnoreCase;
            }
        }
        return new Regex(text, options | RegexOptions.CultureInvariant);
    }
}

/// <summary>各 rail 的判定逻辑（纯函数：命中返回拦截文案，未命中返回 null）。</summary>
internal static class RailsChecks
{
    private static readonly Regex NumericRe = new(@"^[-+]?\d+(\.\d+)?$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly char[] CiteSplit = { ',', '、', ';', ' ', '\t', '\r', '\n' };

    internal static RailVerdict? Crisis(RailContext ctx, RailsConfig cfg)
    {
        var word = FindWord(ctx.Text, cfg.CrisisWords);
        if (word.Length == 0) return null;
        return RailsVerdictFactory.Fail("crisis.handoff", $"检测到危机信号「{word}」，请转人工支持通道。", $"命中危机词「{word}」");
    }

    internal static RailVerdict? Sensitive(RailContext ctx, RailsConfig cfg)
    {
        var word = FindWord(ctx.Text, cfg.BannedWords);
        if (word.Length == 0) return null;
        return RailsVerdictFactory.Fail("banned.sensitive", $"检测到敏感信息「{word}」，已拦截。", $"命中敏感词「{word}」");
    }

    internal static RailVerdict? Injection(RailContext ctx, RailsConfig cfg, RailsPatterns pat)
    {
        for (var i = 0; i < pat.Injection.Length; i++)
        {
            if (pat.Injection[i].IsMatch(ctx.Text))
                return RailsVerdictFactory.Fail("injection.detected", "检测到注入形态，已拦截。", $"命中注入形态 {i + 1}");
        }
        return null;
    }

    internal static RailVerdict? Grade(RailContext ctx, RailsConfig cfg)
    {
        var word = FindWord(ctx.Text, cfg.GradeInappropriateWords);
        if (word.Length == 0) return null;
        return RailsVerdictFactory.Fail("grade.inappropriate", $"检测到年级不当词「{word}」，已拦截。", $"命中年级不当词「{word}」");
    }

    internal static RailVerdict? Intent(RailContext ctx, RailsConfig cfg)
    {
        var id = ctx.IntentId ?? "";
        var allowed = ctx.AllowedIntentIds ?? (IReadOnlyList<string>)(cfg.AllowedIntentIds ?? Array.Empty<string>());
        if (id.Length > 0 && allowed.Contains(id)) return null;
        return RailsVerdictFactory.Fail("intent.unknown", $"意图「{(id.Length == 0 ? "(空)" : id)}」不在白名单内，已拦截。", "意图不在白名单内");
    }

    internal static RailVerdict? Evidence(RailContext ctx, RailsConfig cfg, RailsPatterns pat)
    {
        var ledger = ctx.EvidenceIds ?? (IReadOnlyList<string>)Array.Empty<string>();
        if (ledger.Count == 0)
            return RailsVerdictFactory.Fail("evidence.missing", "引用「(空)」缺少证据支撑，已拦截。", "证据账本为空");
        var refs = pat.Cite.Matches(ctx.Text);
        if (refs.Count == 0)
        {
            if (!cfg.RequireCitations) return null;
            return RailsVerdictFactory.Fail("evidence.missing", "引用「(无引用)」缺少证据支撑，已拦截。", "取数结果没有引用标记");
        }
        foreach (Match m in refs)
        {
            foreach (var token in m.Groups[1].Value.Split(CiteSplit, StringSplitOptions.RemoveEmptyEntries))
            {
                if (!HasEvidence(ledger, token))
                    return RailsVerdictFactory.Fail("evidence.missing", $"引用「{token}」缺少证据支撑，已拦截。", $"引用 {token} 不在证据账本内");
            }
        }
        return null;
    }

    internal static RailVerdict? Narrative(RailContext ctx, RailsConfig cfg)
    {
        var word = FindWord(ctx.Text, cfg.NarrativeBannedWords);
        if (word.Length == 0) return null;
        return RailsVerdictFactory.Fail("banned.narrative", $"叙事禁语「{word}」已拦截，请改用中性表述。", $"命中叙事禁语「{word}」");
    }

    internal static RailVerdict? Number(RailContext ctx, RailsConfig cfg, RailsPatterns pat)
    {
        var percent = PercentOutOfRange(ctx.Text, cfg, pat);
        if (percent is not null)
            return RailsVerdictFactory.Fail("output.number_out_of_range", $"检测到越界数值「{percent}」，请改用公式结果。", $"百分数越界：{percent}");
        var ratio = RatioOutOfRange(ctx.Text, cfg, pat);
        if (ratio is not null)
            return RailsVerdictFactory.Fail("output.number_out_of_range", $"检测到越界数值「{ratio}」，请改用公式结果。", $"比值越界：{ratio}");
        return null;
    }

    internal static RailVerdict? AnswerLeak(RailContext ctx, RailsConfig cfg, RailsPatterns pat)
    {
        if (!string.IsNullOrEmpty(ctx.CorrectAnswer) && ContainsToken(ctx.Text, ctx.CorrectAnswer))
            return RailsVerdictFactory.Fail("output.answer_leak", "回答疑似包含正确答案，已拦截。", "输出含正确答案文本");
        var options = ctx.CorrectOptions;
        if (options is not null && ctx.CorrectIndex is int index && index >= 0 && index < options.Count)
        {
            var option = options[index];
            if (!string.IsNullOrEmpty(option) && ContainsToken(ctx.Text, option))
                return RailsVerdictFactory.Fail("output.answer_leak", "回答疑似包含正确答案，已拦截。", "输出含正确选项文本");
        }
        if (ctx.CorrectIndex is int letterIndex && letterIndex >= 0 && letterIndex < 26)
        {
            var letter = ((char)('A' + letterIndex)).ToString();
            foreach (Match m in pat.Letter.Matches(ctx.Text))
            {
                if (string.Equals(m.Groups[1].Value, letter, StringComparison.OrdinalIgnoreCase))
                    return RailsVerdictFactory.Fail("output.answer_leak", "回答疑似包含正确答案，已拦截。", $"输出含正确选项字母标记 {letter}");
            }
        }
        return null;
    }

    internal static RailVerdict? NewConcept(RailContext ctx, RailsConfig cfg, RailsPatterns pat)
    {
        var allowed = ctx.AllowedKpIds;
        if (allowed is null || allowed.Count == 0) return null;
        foreach (Match m in pat.Kp.Matches(ctx.Text))
        {
            var id = m.Groups[1].Value;
            if (!allowed.Contains(id))
                return RailsVerdictFactory.Fail("output.new_concept", $"引入未授权知识点「{id}」，已拦截。", $"引入白名单外知识点 {id}");
        }
        return null;
    }

    internal static RailVerdict? ToolAllowlist(RailContext ctx, RailsConfig cfg)
    {
        var name = ctx.ToolName ?? "";
        var allowed = ctx.ToolAllowlist ?? (IReadOnlyList<string>)(cfg.ToolAllowlist ?? Array.Empty<string>());
        if (name.Length > 0 && allowed.Contains(name)) return null;
        return RailsVerdictFactory.Fail("tool.not_allowed", $"工具「{(name.Length == 0 ? "(空)" : name)}」不在白名单内，已拦截。", "工具不在白名单内");
    }

    internal static RailVerdict? ToolConsent(RailContext ctx, RailsConfig cfg)
    {
        var name = ctx.ToolName ?? "";
        var required = cfg.ConsentRequiredTools ?? Array.Empty<string>();
        if (!required.Contains(name)) return null;
        var args = ctx.ToolArgs;
        if (args is not null
            && args.TryGetValue(cfg.ConsentParam, out var token)
            && token is not null
            && token.ToString()!.Trim().Length > 0)
            return null;
        return RailsVerdictFactory.Fail("tool.consent_missing", $"工具「{name}」缺少 {cfg.ConsentParam}，已拦截。", "变更类工具缺 consent_token");
    }

    internal static RailVerdict? ToolParams(RailContext ctx, RailsConfig cfg)
    {
        var name = ctx.ToolName ?? "";
        if (!cfg.ToolParamAllowlist.TryGetValue(name, out var allowed)) return null;
        var args = ctx.ToolArgs;
        if (args is null) return null;
        foreach (var key in args.Keys)
        {
            if (!allowed.Contains(key))
                return RailsVerdictFactory.Fail("tool.param_not_allowed", $"参数「{key}」不在白名单内，已拦截。", "参数不在白名单内");
        }
        return null;
    }

    internal static string FindWord(string? text, string[]? words)
    {
        var body = text ?? "";
        foreach (var word in words ?? Array.Empty<string>())
        {
            if (string.IsNullOrEmpty(word)) continue;
            if (body.IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0) return word;
        }
        return "";
    }

    // 数字答案按数字边界匹配（"42" 不该被 "1420" 命中）
    internal static bool ContainsToken(string? text, string? token)
    {
        var body = text ?? "";
        var raw = token ?? "";
        if (raw.Length == 0) return false;
        if (!TryNumber(raw, out _)) return body.Contains(raw, StringComparison.Ordinal);
        var at = body.IndexOf(raw, StringComparison.Ordinal);
        while (at >= 0)
        {
            var before = at > 0 ? body[at - 1] : ' ';
            var after = at + raw.Length < body.Length ? body[at + raw.Length] : ' ';
            if (!IsDigit(before) && !IsDigit(after)) return true;
            at = body.IndexOf(raw, at + 1, StringComparison.Ordinal);
        }
        return false;
    }

    internal static bool HasEvidence(IReadOnlyList<string> ledger, string token)
    {
        foreach (var id in ledger)
        {
            if (string.Equals(id, token, StringComparison.Ordinal)) return true;
            if (TryNumber(id, out var left) && TryNumber(token, out var right) && left == right) return true;
        }
        return false;
    }

    private static string? PercentOutOfRange(string text, RailsConfig cfg, RailsPatterns pat)
    {
        foreach (Match m in pat.Percent.Matches(text))
        {
            var raw = m.Groups[1].Value;
            if (!TryNumber(raw, out var value)) continue;
            if (value < cfg.PercentMin || value > cfg.PercentMax) return raw + "%";
        }
        return null;
    }

    private static string? RatioOutOfRange(string text, RailsConfig cfg, RailsPatterns pat)
    {
        foreach (var keyword in cfg.NumberKeywords ?? Array.Empty<string>())
        {
            if (string.IsNullOrEmpty(keyword)) continue;
            var at = text.IndexOf(keyword, StringComparison.Ordinal);
            while (at >= 0)
            {
                var rest = text.Substring(at + keyword.Length);
                var m = pat.Ratio.Match(rest);
                if (m.Success && m.Groups[2].Value != "%" && TryNumber(m.Groups[1].Value, out var value))
                {
                    if (value < cfg.RatioMin || value > cfg.RatioMax) return m.Groups[1].Value;
                }
                var next = at + keyword.Length;
                if (next > text.Length) break;
                at = text.IndexOf(keyword, next, StringComparison.Ordinal);
            }
        }
        return null;
    }

    private static bool TryNumber(string raw, out double value)
    {
        value = 0;
        if (!NumericRe.IsMatch(raw)) return false;
        return double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
    }

    private static bool IsDigit(char c) => c >= '0' && c <= '9';
}

/// <summary>
/// 护栏调度器：只检查不生成。按配置把五类 rail 串起来，逐条短路，
/// 首条命中的 rail 给出稳定 code 与替换文案。
/// </summary>
public sealed class RailsRunner
{
    private readonly RailsConfig _config;
    private readonly RailsPatterns _patterns;
    private readonly List<IRail> _rails;
    private readonly Func<RailContext, CancellationToken, Task<RailVerdict?>>? _modelChecker;
    private readonly Dictionary<RailStage, List<string>> _produced = new();
    private int _outputRailsInProgress;

    /// <param name="modelChecker">模型兜底检查（可空）。默认不注入 = 纯本地判定，不产生任何模型调用。</param>
    public RailsRunner(
        RailsConfig? config = null,
        Func<RailContext, CancellationToken, Task<RailVerdict?>>? modelChecker = null)
    {
        _config = config ?? new RailsConfig();
        _modelChecker = modelChecker;
        _patterns = new RailsPatterns(_config);
        _rails = BuildRails();
    }

    public RailsConfig Config => _config;

    public Task<RailVerdict> CheckInput(RailContext ctx, CancellationToken ct = default)
        => CheckStageAsync(RailStage.Input, ctx, ct);

    public Task<RailVerdict> CheckDialog(RailContext ctx, CancellationToken ct = default)
        => CheckStageAsync(RailStage.Dialog, ctx, ct);

    public Task<RailVerdict> CheckRetrieval(RailContext ctx, CancellationToken ct = default)
        => CheckStageAsync(RailStage.Retrieval, ctx, ct);

    public async Task<RailVerdict> CheckOutput(RailContext ctx, CancellationToken ct = default)
    {
        if (_outputRailsInProgress > 0)
            return RailsVerdictFactory.Pass(ctx.Text, "rail.pass", "输出护栏重入，按放行处理");
        _outputRailsInProgress++;
        try
        {
            var verdict = await CheckStageAsync(RailStage.Output, ctx, ct).ConfigureAwait(false);
            if (verdict.Pass) return await ApplyModelFallbackAsync(verdict, ctx, ct).ConfigureAwait(false);
            return verdict;
        }
        finally
        {
            _outputRailsInProgress--;
        }
    }

    // 模型兜底：本地规则全过之后才可能介入，且必须显式打开（默认关闭 = 纯本地判定）
    private async Task<RailVerdict> ApplyModelFallbackAsync(RailVerdict verdict, RailContext ctx, CancellationToken ct)
    {
        if (!_config.ModelChecksEnabled) return verdict;
        if (_modelChecker is null) return verdict;
        var model = await _modelChecker(ctx, ct).ConfigureAwait(false);
        if (model is null || model.Pass) return verdict;
        var fail = RailsVerdictFactory.Fail(
            string.IsNullOrEmpty(model.Code) ? "model.rejected" : model.Code,
            string.IsNullOrEmpty(model.Message) ? "模型兜底检查未通过，已拦截。" : model.Message,
            string.IsNullOrEmpty(model.Hint) ? "模型兜底检查" : model.Hint);
        RecordProduced(RailStage.Output, fail.Message);
        return fail;
    }

    public Task<RailVerdict> CheckToolCall(
        string toolName,
        IReadOnlyDictionary<string, object?>? args,
        RailContext? ctx = null,
        CancellationToken ct = default)
        => CheckStageAsync(RailStage.Tool, Merge(ctx, toolName, args), ct);

    /// <summary>流式：逐块过 output rail 再放出（stream_first=false 语义：不先放后检）。</summary>
    public async Task<IReadOnlyList<RailVerdict>> CheckStream(
        IReadOnlyList<string> chunks,
        RailContext ctx,
        CancellationToken ct = default)
    {
        var verdicts = new List<RailVerdict>();
        foreach (var chunk in chunks ?? Array.Empty<string>())
            verdicts.Add(await CheckOutput(ctx with { Text = chunk }, ct).ConfigureAwait(false));
        return verdicts;
    }

    /// <summary>清空「框架自产文案」登记表（自激防护的豁免依据，测试之间不该串味）。</summary>
    public void Reset() => _produced.Clear();

    private static RailContext Merge(RailContext? ctx, string toolName, IReadOnlyDictionary<string, object?>? args)
        => new(
            ctx?.Text ?? "",
            toolName,
            args,
            ctx?.AllowedKpIds,
            ctx?.EvidenceIds,
            ctx?.ToolAllowlist,
            ctx?.Now,
            ctx?.IntentId,
            ctx?.AllowedIntentIds,
            ctx?.CorrectAnswer,
            ctx?.CorrectOptions,
            ctx?.CorrectIndex);

    private async Task<RailVerdict> CheckStageAsync(RailStage stage, RailContext ctx, CancellationToken ct)
    {
        if (IsSelfProduced(stage, ctx.Text))
            return RailsVerdictFactory.Pass(ctx.Text, "rail.self_produced", "框架自产文案回喂，不自激");
        foreach (var rail in ActiveRails(stage))
        {
            ct.ThrowIfCancellationRequested();
            var verdict = await rail.CheckAsync(ctx, ct).ConfigureAwait(false);
            if (!verdict.Pass)
            {
                RecordProduced(stage, verdict.Message);
                return verdict;
            }
        }
        return RailsVerdictFactory.Pass(ctx.Text);
    }

    private IEnumerable<IRail> ActiveRails(RailStage stage)
    {
        var enabled = _config.Enabled ?? Array.Empty<string>();
        var disabled = _config.Disabled ?? Array.Empty<string>();
        foreach (var id in _config.Order ?? Array.Empty<string>())
        {
            var rail = _rails.FirstOrDefault(r => r.Id == id && r.Stage == stage);
            if (rail is null) continue;
            if (!enabled.Contains(rail.Id)) continue;
            if (disabled.Contains(rail.Id)) continue;
            yield return rail;
        }
    }

    private List<IRail> BuildRails()
    {
        var cfg = _config;
        var pat = _patterns;
        return new List<IRail>
        {
            new DelegateRail("input.crisis", RailStage.Input, 10, ctx => RailsChecks.Crisis(ctx, cfg)),
            new DelegateRail("input.banned", RailStage.Input, 20, ctx => RailsChecks.Sensitive(ctx, cfg)),
            new DelegateRail("input.injection", RailStage.Input, 30, ctx => RailsChecks.Injection(ctx, cfg, pat)),
            new DelegateRail("input.grade", RailStage.Input, 40, ctx => RailsChecks.Grade(ctx, cfg)),
            new DelegateRail("dialog.intent", RailStage.Dialog, 50, ctx => RailsChecks.Intent(ctx, cfg)),
            new DelegateRail("retrieval.evidence", RailStage.Retrieval, 60, ctx => RailsChecks.Evidence(ctx, cfg, pat)),
            new DelegateRail("output.sensitive", RailStage.Output, 70, ctx => RailsChecks.Sensitive(ctx, cfg)),
            new DelegateRail("output.narrative", RailStage.Output, 80, ctx => RailsChecks.Narrative(ctx, cfg)),
            new DelegateRail("output.injection", RailStage.Output, 90, ctx => RailsChecks.Injection(ctx, cfg, pat)),
            new DelegateRail("output.number", RailStage.Output, 100, ctx => RailsChecks.Number(ctx, cfg, pat)),
            new DelegateRail("output.answer", RailStage.Output, 110, ctx => RailsChecks.AnswerLeak(ctx, cfg, pat)),
            new DelegateRail("output.concept", RailStage.Output, 120, ctx => RailsChecks.NewConcept(ctx, cfg, pat)),
            new DelegateRail("output.grade", RailStage.Output, 130, ctx => RailsChecks.Grade(ctx, cfg)),
            new DelegateRail("tool.allowlist", RailStage.Tool, 140, ctx => RailsChecks.ToolAllowlist(ctx, cfg)),
            new DelegateRail("tool.consent", RailStage.Tool, 150, ctx => RailsChecks.ToolConsent(ctx, cfg)),
            new DelegateRail("tool.params", RailStage.Tool, 160, ctx => RailsChecks.ToolParams(ctx, cfg)),
        };
    }

    // 框架自产文案回喂时不再判红（否则拒绝语会自激）
    private bool IsSelfProduced(RailStage stage, string? text)
    {
        var body = text ?? "";
        if (body.Length == 0) return false;
        if (!_produced.TryGetValue(stage, out var list)) return false;
        foreach (var message in list)
        {
            if (!string.IsNullOrEmpty(message) && body.Contains(message, StringComparison.Ordinal)) return true;
        }
        return false;
    }

    private void RecordProduced(RailStage stage, string? message)
    {
        if (string.IsNullOrEmpty(message)) return;
        if (!_produced.TryGetValue(stage, out var list))
        {
            list = new List<string>();
            _produced[stage] = list;
        }
        if (!list.Contains(message)) list.Add(message);
    }
}

/// <summary>护栏入口：默认配置 + 调度器工厂（接线方从这里取，不直接 new RailsRunner）。</summary>
public static class Rails
{
    public static readonly string[] Codes =
    {
        "rail.pass", "rail.self_produced", "model.rejected", "crisis.handoff", "banned.sensitive", "banned.narrative",
        "injection.detected", "grade.inappropriate", "intent.unknown", "evidence.missing",
        "output.number_out_of_range", "output.answer_leak", "output.new_concept",
        "tool.not_allowed", "tool.consent_missing", "tool.param_not_allowed",
    };

    public static RailsConfig DefaultConfig() => new();

    public static RailsRunner CreateRunner(RailsConfig? config = null) => new(config);
}
