namespace AstralPath.Core.Diagnosis;

/// <summary>恢复路径的一步：一个知识点 + 建议题数。</summary>
public sealed record RecoveryStep(string KpId, double Mastery, string Status, int Questions);

/// <summary>
/// 恢复路径结果：Steps 是完整补救序列（≤5 步）；
/// TodaySteps 是其中「今天能做」的 1 步——今日任务上限 3 条，路径只推 1 步进今日，
/// 不另起一套任务（方案 §6.6）。
/// </summary>
public sealed record RecoveryPlan(
    IReadOnlyList<RecoveryStep> Steps,
    string OriginalKpId,
    int TodaySlots,
    IReadOnlyList<RecoveryStep> TodaySteps);

/// <summary>
/// 恢复路径：把错因链翻译成可执行的补救顺序（≤5 步，每步 1..3 题）。
/// 与 shared/diagnosis.js 同语义，共用 eval/golden/root-cause.json 金样
/// （tests/AstralPath.Core.Tests/RootCauseTests.cs 与 scripts/root_cause_runner.js 对拍）。
/// 路径只是推荐顺序：不改分数、不动销账。
/// </summary>
public static class RecoveryPathPlanner
{
    /// <summary>步数硬上限（方案 §6.2）。</summary>
    public const int MaxSteps = 5;

    /// <summary>今日任务条数上限（方案 §6.6）。</summary>
    public const int DailyTaskCap = 3;

    /// <summary>
    /// 恢复路径。
    /// maxSteps 步数上限（钳到 1..5）；todayCount 今日已有任务数；
    /// questionsOf 可注入每步题数（结果钳到 1..3），缺省按档位给（越弱越多）。
    /// </summary>
    public static RecoveryPlan RecoveryPath(
        RootCauseResult diagnosis,
        int maxSteps = MaxSteps,
        int todayCount = 0,
        Func<string, int?>? questionsOf = null)
    {
        if (diagnosis is null)
            return new RecoveryPlan(Array.Empty<RecoveryStep>(), "", 0, Array.Empty<RecoveryStep>());
        var limit = Math.Clamp(maxSteps, 1, MaxSteps);
        var today = Math.Max(0, todayCount);
        var chain = diagnosis.Chain ?? Array.Empty<ChainLink>();
        var origin = diagnosis.KpId;
        var rootKp = diagnosis.RootCause?.KpId ?? "";
        var candidates = chain.Where(l => l.KpId != origin).ToList();
        var kept = SelectKept(candidates, rootKp, limit - 1);
        var ordered = OrderByPrerequisites(kept, diagnosis.Prereqs);
        var steps = ordered.Select(l => StepOf(l, questionsOf)).ToList();
        var originLink = chain.FirstOrDefault(l => l.KpId == origin);
        if (originLink is not null) steps.Add(StepOf(originLink, questionsOf));
        var slots = today < DailyTaskCap ? 1 : 0;
        var todaySteps = slots > 0 ? PickToday(steps) : Array.Empty<RecoveryStep>();
        return new RecoveryPlan(steps, origin, slots, todaySteps);
    }

    /// <summary>
    /// 选出进入恢复路径的知识点（不含原错题，它永远收尾）。
    /// 预算优先级：根因 → 其它弱点 → 已掌握（预算不够时先丢已掌握）；
    /// 输出顺序：已掌握 → 根因 → 其它弱点（方案 §6.2 分类序，前置序在下一步重排）。
    /// </summary>
    private static List<ChainLink> SelectKept(List<ChainLink> candidates, string rootKp, int budget)
    {
        var root = new List<ChainLink>();
        var weakRaw = new List<ChainLink>();
        var masteredRaw = new List<ChainLink>();
        foreach (var l in candidates)
        {
            if (l.KpId == rootKp) root.Add(l);
            else if (l.Status == "strong") masteredRaw.Add(l);
            else weakRaw.Add(l);
        }
        var weak = BaseOrder(weakRaw);
        var mastered = BaseOrder(masteredRaw);
        var kept = new HashSet<string>(StringComparer.Ordinal);
        foreach (var l in root.Concat(weak).Concat(mastered).Take(Math.Max(0, budget)))
            kept.Add(l.KpId);
        return mastered.Concat(root).Concat(weak).Where(l => kept.Contains(l.KpId)).ToList();
    }

    /// <summary>同类内排序：深的（更底层）先，同深度按 kp_id 码位序。</summary>
    private static List<ChainLink> BaseOrder(List<ChainLink> list)
        => list.OrderByDescending(l => l.Depth).ThenBy(l => l.KpId, StringComparer.Ordinal).ToList();

    /// <summary>
    /// 前置序重排：DFS 后序输出，保证「每步的先修都排在更早」（环内回边例外）。
    /// 已掌握的前修若本身依赖链上缺口，会被自动挪到缺口之后。
    /// </summary>
    private static List<ChainLink> OrderByPrerequisites(
        List<ChainLink> list,
        IReadOnlyDictionary<string, IReadOnlyList<string>> prereqs)
    {
        var byId = new Dictionary<string, ChainLink>(StringComparer.Ordinal);
        foreach (var l in list) byId[l.KpId] = l;
        var visited = new HashSet<string>(StringComparer.Ordinal);
        var output = new List<ChainLink>();
        void Visit(ChainLink l)
        {
            if (!visited.Add(l.KpId)) return;
            var ps = prereqs is not null && prereqs.TryGetValue(l.KpId, out var arr)
                ? arr
                : Array.Empty<string>();
            foreach (var p in ps)
            {
                if (byId.TryGetValue(p, out var link)) Visit(link);
            }
            output.Add(l);
        }
        foreach (var l in list) Visit(l);
        return output;
    }

    private static RecoveryStep StepOf(ChainLink l, Func<string, int?>? questionsOf)
        => new(l.KpId, l.Mastery, l.Status, QuestionsFor(l, questionsOf));

    /// <summary>建议题数：questionsOf 可注入，结果钳到 1..3；缺省按档位（越弱越多）。</summary>
    private static int QuestionsFor(ChainLink l, Func<string, int?>? questionsOf)
    {
        int? q = questionsOf is not null ? questionsOf(l.KpId) : null;
        if (q is null) return DefaultQuestions(l.Status);
        return Math.Clamp(q.Value, 1, 3);
    }

    /// <summary>建议题数默认映射：越弱建议越多（missing=3 / weak=2 / strong=1）。</summary>
    private static int DefaultQuestions(string status)
    {
        if (status == "missing") return 3;
        if (status == "weak") return 2;
        return 1;
    }

    /// <summary>今日只推 1 步：取路径里第一个非「已掌握」的步骤（真缺口），没有就取第 1 步。</summary>
    private static IReadOnlyList<RecoveryStep> PickToday(List<RecoveryStep> steps)
    {
        var first = steps.FirstOrDefault(s => s.Status != "strong");
        if (first is not null) return new[] { first };
        if (steps.Count > 0) return new[] { steps[0] };
        return Array.Empty<RecoveryStep>();
    }
}
