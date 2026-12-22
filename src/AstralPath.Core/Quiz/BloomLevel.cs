namespace AstralPath.Core.Quiz;

/// <summary>
/// 题目的 Bloom 认知层投影：选题只需要这几个字段，避免把整份题库拖进 Core。
/// </summary>
/// <param name="Id">题目 id（回执与去重用）。</param>
/// <param name="AnswerKind">题型：choice / multiple_choice / true_false / fill_blank / matching / ordering。</param>
/// <param name="Difficulty">难度 1~3（难度维，与层级维正交）。</param>
/// <param name="Level">认知层 1~4；null 表示未标注，走回退推断。</param>
public sealed record BloomQuestion(string Id, string AnswerKind, int Difficulty, int? Level);

/// <summary>
/// 选题选项：校准信号、随机源与目标层级。随机源由调用方注入，金样才能复现。
/// </summary>
public sealed record BloomOptions
{
    /// <summary>首次进入节点：先 Remember 探针，再 Understand，起点记 2。</summary>
    public bool Calibrate { get; init; }

    /// <summary>Apply 卡住：留在 Apply 换情境，不自动升到 Analyze。</summary>
    public bool Stuck { get; init; }

    /// <summary>「太简单」：下一题层级 +1（上限 4）。</summary>
    public bool TooEasy { get; init; }

    /// <summary>「太难」：下一题层级 -1（下限 1）。</summary>
    public bool TooHard { get; init; }

    /// <summary>显式指定目标层级；为空则由 NextLevel 从历史推出。</summary>
    public int? Level { get; init; }

    /// <summary>随机源（[0,1)），缺省用 Random.Shared。</summary>
    public Func<double>? Rng { get; init; }

    /// <summary>该节点已做过的层级序列（用于推导下一题层级）。</summary>
    public IReadOnlyList<int> History { get; init; } = Array.Empty<int>();
}

/// <summary>
/// Bloom 认知层标注与选题（题库 schema v3，方案 §7.6/§9.1）。
/// 与 shared/bloom.js 同语义，共用 eval/golden/bloom.json 金样
/// （tests/AstralPath.Core.Tests/BloomLevelTests.cs 与 scripts/bloom_runner.js 对拍）。
/// 纯函数：不碰 IO、不读题库、不感知节点权重，随机源由调用方注入。
/// </summary>
public static class BloomLevel
{
    public const int MinLevel = 1;
    public const int MaxLevel = 4;

    /// <summary>层级名（Evaluate/Create 不进题库，一节课最高 Analyze）。</summary>
    public static IReadOnlyDictionary<int, string> Levels { get; } = new Dictionary<int, string>
    {
        [1] = "Remember",
        [2] = "Understand",
        [3] = "Apply",
        [4] = "Analyze",
    };

    // bloom_level 缺失时的回退表：choice 按难度细分，其余按题型的典型认知要求。
    private static readonly Dictionary<string, int> KindFallback = new()
    {
        ["multiple_choice"] = 4,
        ["matching"] = 4,
        ["ordering"] = 4,
        ["true_false"] = 2,
        ["fill_blank"] = 1,
        ["choice"] = 2,
    };

    /// <summary>
    /// 题目的认知层：优先读标注的 bloom_level；缺失或非法时按题型与难度回退推断。
    /// </summary>
    public static int LevelOf(BloomQuestion? question)
    {
        if (question is null) return KindFallback["choice"];
        if (question.Level is int lv && lv >= MinLevel && lv <= MaxLevel) return lv;
        var kind = string.IsNullOrWhiteSpace(question.AnswerKind) ? "choice" : question.AnswerKind;
        if (kind == "choice")
        {
            // choice 的难度跨度大：难度 1 记忆 / 2 理解 / 3 应用。
            var d = question.Difficulty;
            return d is >= 1 and <= 3 ? d : KindFallback["choice"];
        }

        return KindFallback.TryGetValue(kind, out var fallback) ? fallback : KindFallback["choice"];
    }

    /// <summary>该节点已做过的最高层级；没有历史返回 0。</summary>
    private static int MaxDone(IEnumerable<int>? history)
    {
        if (history is null) return 0;
        var h = 0;
        foreach (var v in history)
        {
            if (v > h) h = v;
        }

        if (h > MaxLevel) h = MaxLevel;
        return h < MinLevel ? 0 : h;
    }

    /// <summary>下一题该给的层级（current 可为单个层级或层级序列）。</summary>
    public static int NextLevel(int current, BloomOptions? options = null)
        => NextLevel(new[] { current }, options);

    /// <summary>下一题该给的层级（history 为该节点已做过的层级序列）。</summary>
    public static int NextLevel(IEnumerable<int>? history, BloomOptions? options = null)
    {
        var o = options ?? new BloomOptions();
        var h = MaxDone(history);
        var baseLevel = Math.Clamp(h + 1, MinLevel, MaxLevel);
        if (o.Calibrate) return 2;
        if (o.Stuck)
        {
            // Apply 卡住：留在 Apply 换情境；已在 Analyze 则不降级。
            return h >= MaxLevel ? MaxLevel : Math.Min(3, baseLevel);
        }

        var target = baseLevel;
        if (o.TooHard) target -= 1;
        if (o.TooEasy) target += 1;
        return Math.Clamp(target, MinLevel, MaxLevel);
    }

    /// <summary>取某个认知层的题目。</summary>
    public static IReadOnlyList<BloomQuestion> FilterByLevel(IEnumerable<BloomQuestion>? questions, int level)
    {
        var lv = Math.Clamp(level, MinLevel, MaxLevel);
        return (questions ?? Enumerable.Empty<BloomQuestion>()).Where(q => LevelOf(q) == lv).ToList();
    }

    /// <summary>回退池：不高于目标层级的最高层里存在的题目（没有则空池）。</summary>
    private static IReadOnlyList<BloomQuestion> FallbackPool(IReadOnlyList<BloomQuestion> list, int target)
    {
        for (var lv = Math.Clamp(target, MinLevel, MaxLevel); lv >= MinLevel; lv--)
        {
            var cand = FilterByLevel(list, lv);
            if (cand.Count > 0) return cand;
        }

        return Array.Empty<BloomQuestion>();
    }

    /// <summary>
    /// 选一题：优先 options.Level，缺省由 NextLevel 从历史推出；
    /// 同层内按注入的随机源随机；同层为空时回退到「不高于目标层级的最高层」，仍为空返回 null。
    /// </summary>
    public static BloomQuestion? PickFor(IEnumerable<BloomQuestion>? questions, BloomOptions? options = null)
    {
        var list = (questions ?? Enumerable.Empty<BloomQuestion>()).ToList();
        if (list.Count == 0) return null;
        var o = options ?? new BloomOptions();
        var target = o.Level is int lv && lv >= MinLevel && lv <= MaxLevel
            ? lv
            : NextLevel(o.History, o);
        var pool = FilterByLevel(list, target);
        if (pool.Count == 0) pool = FallbackPool(list, target);
        if (pool.Count == 0) return null;
        var rand = o.Rng ?? (Func<double>)(() => Random.Shared.NextDouble());
        return pool[PickIndex(pool.Count, rand)];
    }

    /// <summary>随机索引：floor(rng * 池大小)，越界钳回池内（两端同算法）。</summary>
    private static int PickIndex(int poolSize, Func<double> rand)
    {
        var r = rand();
        if (double.IsNaN(r) || r < 0) r = 0;
        if (r >= 1) r = 0.999999999;   // 防止 r=1 越界
        var idx = (int)Math.Floor(r * poolSize);
        if (idx < 0) idx = 0;
        if (idx >= poolSize) idx = poolSize - 1;
        return idx;
    }

    /// <summary>
    /// 层级序列是否合法：层级须在 1~4；不得跳级（level ≤ min(4, 最高已做 + 1)）；
    /// Apply 刚做过就想升 Analyze 也算越级——必须先在 Apply 换过情境才允许升到 Analyze。
    /// </summary>
    public static bool SequenceOk(IEnumerable<int>? history, int level)
    {
        if (level < MinLevel || level > MaxLevel) return false;
        var list = (history ?? Enumerable.Empty<int>()).ToList();
        var h = 0;
        foreach (var v in list)
        {
            if (v > h) h = v;
        }

        if (h > MaxLevel) h = MaxLevel;
        if (level > Math.Min(MaxLevel, h + 1)) return false;
        if (level > 3 && list.Count > 0 && list[^1] == 3)
        {
            var trail = 0;
            for (var j = list.Count - 1; j >= 0 && list[j] == 3; j--) trail++;
            if (trail < 2) return false;
        }

        return true;
    }
}
