namespace AstralPath.Core.Diagnosis;

/// <summary>错因链上的一环：知识点 + 掌握度 + 档位 + 深度（0 = 原错题本身，越大越底层）。</summary>
public sealed record ChainLink(string KpId, double Mastery, string Status, int Depth);

/// <summary>
/// 错因链诊断结果。Prereqs 是链内直接先修表（只收链上节点），供恢复路径排前置序。
/// </summary>
public sealed record RootCauseResult(
    string KpId,
    ChainLink RootCause,
    IReadOnlyList<ChainLink> Chain,
    string Status,
    IReadOnlyDictionary<string, IReadOnlyList<string>> Prereqs);

/// <summary>
/// 错因链诊断：沿先修边回溯出真正缺口在哪一环。
/// 与 shared/diagnosis.js 同语义，共用 eval/golden/root-cause.json 金样
/// （tests/AstralPath.Core.Tests/RootCauseTests.cs 与 scripts/root_cause_runner.js 对拍）。
///
/// 边方向约定（写死，别改）：edges 里 (From, To) 表示 To 依赖 From ——
/// From 是 To 的先修（先学 From 再学 To）。
/// 与 shared/graph-cache.js 的先修表（pre[to] 收集 from）、GraphTopology.DirectPrereqs 一致。
/// 掌握度是 0..1 归一化值；不在表里视为 0（缺口）；越界钳到 [0,1]。
/// 根因 = 链上掌握度最低者；并列取深度更深者；再并列取 kp_id 字典序较小者。
/// </summary>
public static class RootCauseDiagnoser
{
    /// <summary>missing 档上界（不含）。阈值口径 0.4 / 0.7，见方案 §6.1（AdaptIQ 经验值），待集成方并入 FormulaConstants。</summary>
    public const double MissingThreshold = 0.4;

    /// <summary>weak 档上界（不含）。阈值口径 0.4 / 0.7，见方案 §6.1，待集成方并入 FormulaConstants。</summary>
    public const double WeakThreshold = 0.7;

    /// <summary>默认回溯深度（方案 §6.1，限 1..3）。</summary>
    public const int DefaultDepth = 2;

    public const int MinDepth = 1;
    public const int MaxDepth = 3;

    /// <summary>掌握度分档：missing / weak / strong。</summary>
    public static string StatusOf(double mastery)
        => mastery < MissingThreshold ? "missing" : (mastery < WeakThreshold ? "weak" : "strong");

    /// <summary>错因链诊断：kpId 为错题所属知识点，edges 为先修边，mastery 为 0..1 掌握度。</summary>
    public static RootCauseResult RootCause(
        string kpId,
        IReadOnlyList<(string From, string To)> edges,
        IReadOnlyDictionary<string, double> mastery,
        int depth = DefaultDepth)
    {
        var id = kpId ?? "";
        var limit = Math.Clamp(depth, MinDepth, MaxDepth);
        var prereqMap = BuildPrereqMap(edges);
        var links = BuildChain(id, prereqMap, mastery, limit);
        var root = PickRoot(links);
        return new RootCauseResult(id, root, links, root.Status, ChainPrereqs(links, prereqMap));
    }

    /// <summary>
    /// 一句中文叙事（方案 §6.1 模板口径）：
    /// 「这道题需要 X；你更可能在 Y 上有缺口（Y 掌握度 a/10），而 Y 依赖 Z（b/10）。」
    /// 根因即原题、或整条链都不弱时另有两套降级文案。
    /// 禁语以 FormulaWeights.BannedWords 为准，本模块文案不触碰其中任何一条。
    /// </summary>
    /// <param name="titleOf">
    /// 知识点 ID → 展示名的映射；缺省时直接用 ID（金样按 ID 断言）。
    /// 页面侧传标题映射，学习者看到的应是概念名而不是 N01。
    /// </param>
    public static string Narrate(RootCauseResult diagnosis, Func<string, string>? titleOf = null)
    {
        if (diagnosis is null) return "";
        var nameOf = titleOf ?? (id => id);
        var xId = diagnosis.KpId;
        var yId = diagnosis.RootCause.KpId;
        var x = nameOf(xId);
        var y = nameOf(yId);
        var a = ToTen(diagnosis.RootCause.Mastery);
        if (yId == xId)
        {
            if (diagnosis.RootCause.Status == "strong")
                return $"这道题需要 {x}；前置链的掌握度都在 {a}/10 以上，先回到 {x} 再确认一次。";
            return $"这道题需要 {x}；你在 {x} 上的掌握度是 {a}/10，先把这个基础补回来。";
        }
        var z = FindPrereqOf(diagnosis.Chain, yId);
        if (z is null)
            return $"这道题需要 {x}；你更可能在 {y} 上有缺口（{y} 掌握度 {a}/10）。";
        return $"这道题需要 {x}；你更可能在 {y} 上有缺口（{y} 掌握度 {a}/10），而 {y} 依赖 {nameOf(z.KpId)}（{ToTen(z.Mastery)}/10）。";
    }

    /// <summary>
    /// 恢复路径入口（转发到 RecoveryPathPlanner）：调用方只需认这一个类，
    /// 免得在两个类之间挑错方法归属。实现与语义见 RecoveryPathPlanner。
    /// </summary>
    public static RecoveryPlan RecoveryPath(
        RootCauseResult diagnosis,
        int maxSteps = RecoveryPathPlanner.MaxSteps,
        int todayCount = 0,
        Func<string, int?>? questionsOf = null)
        => RecoveryPathPlanner.RecoveryPath(diagnosis, maxSteps, todayCount, questionsOf);

    /// <summary>先修邻接表：prereqMap[to] = [from…]（from 是 to 的先修）。</summary>
    private static Dictionary<string, List<string>> BuildPrereqMap(IReadOnlyList<(string From, string To)> edges)
    {
        var map = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var (from, to) in edges)
        {
            if (!map.TryGetValue(to, out var list))
            {
                list = new List<string>();
                map[to] = list;
            }
            if (!list.Contains(from)) list.Add(from);
        }
        return map;
    }

    /// <summary>
    /// BFS 回溯：从 kpId 出发沿先修方向走，深度上限 depth。
    /// visited 入队时打标，先修边成环时不会重复展开、也不会死循环。
    /// </summary>
    private static List<ChainLink> BuildChain(
        string kpId,
        Dictionary<string, List<string>> prereqMap,
        IReadOnlyDictionary<string, double> mastery,
        int depth)
    {
        var visited = new Dictionary<string, int>(StringComparer.Ordinal) { [kpId] = 0 };
        var queue = new Queue<string>();
        queue.Enqueue(kpId);
        var links = new List<ChainLink>();
        while (queue.Count > 0)
        {
            var cur = queue.Dequeue();
            var d = visited[cur];
            var m = MasteryOf(mastery, cur);
            links.Add(new ChainLink(cur, m, StatusOf(m), d));
            if (d >= depth) continue;
            if (!prereqMap.TryGetValue(cur, out var ps)) continue;
            foreach (var p in ps)
            {
                if (visited.ContainsKey(p)) continue;
                visited[p] = d + 1;
                queue.Enqueue(p);
            }
        }
        links.Sort(CompareLink);
        return links;
    }

    /// <summary>链上排序：深度浅的在前；同深度按 kp_id 码位序（两端必须一致，故用 ordinal）。</summary>
    private static int CompareLink(ChainLink a, ChainLink b)
    {
        var byDepth = a.Depth.CompareTo(b.Depth);
        if (byDepth != 0) return byDepth;
        return string.CompareOrdinal(a.KpId, b.KpId);
    }

    /// <summary>根因裁决：掌握度最低 → 深度更深 → kp_id 字典序较小。</summary>
    private static ChainLink PickRoot(IReadOnlyList<ChainLink> links)
    {
        var best = links[0];
        for (var i = 1; i < links.Count; i++)
        {
            var l = links[i];
            if (l.Mastery < best.Mastery) { best = l; continue; }
            if (l.Mastery > best.Mastery) continue;
            if (l.Depth > best.Depth) { best = l; continue; }
            if (l.Depth == best.Depth && string.CompareOrdinal(l.KpId, best.KpId) < 0) best = l;
        }
        return best;
    }

    /// <summary>掌握度读取：缺失 / 非法一律视为 0（缺口），越界钳到 [0,1]。</summary>
    private static double MasteryOf(IReadOnlyDictionary<string, double> mastery, string id)
    {
        if (!mastery.TryGetValue(id, out var v)) return 0;
        if (double.IsNaN(v) || double.IsInfinity(v)) return 0;
        return Math.Clamp(v, 0, 1);
    }

    /// <summary>链内直接先修表（只收链上节点），供恢复路径排前置序。</summary>
    private static Dictionary<string, IReadOnlyList<string>> ChainPrereqs(
        IReadOnlyList<ChainLink> links,
        Dictionary<string, List<string>> prereqMap)
    {
        var inChain = new HashSet<string>(StringComparer.Ordinal);
        foreach (var l in links) inChain.Add(l.KpId);
        var outMap = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        foreach (var l in links)
        {
            var ps = prereqMap.TryGetValue(l.KpId, out var list)
                ? list.Where(inChain.Contains).ToList()
                : new List<string>();
            outMap[l.KpId] = ps;
        }
        return outMap;
    }

    /// <summary>
    /// 找 Y（根因）的直接先修 Z：链上比 Y 深一层的节点里掌握度最低者
    /// （并列取更深、再并列取 kp_id 较小）；找不到就没有「而 Y 依赖 Z」子句。
    /// </summary>
    private static ChainLink? FindPrereqOf(IReadOnlyList<ChainLink> chain, string y)
    {
        ChainLink? target = null;
        foreach (var l in chain)
        {
            if (l.KpId == y) { target = l; break; }
        }
        if (target is null) return null;
        ChainLink? best = null;
        foreach (var l in chain)
        {
            if (l.Depth != target.Depth + 1) continue;
            if (best is null) { best = l; continue; }
            if (l.Mastery < best.Mastery) { best = l; continue; }
            if (l.Mastery > best.Mastery) continue;
            if (l.Depth > best.Depth) { best = l; continue; }
            if (l.Depth == best.Depth && string.CompareOrdinal(l.KpId, best.KpId) < 0) best = l;
        }
        return best;
    }

    /// <summary>叙事用：0..1 掌握度换算成 0..10（floor(x*10+0.5)，与 JS 同一 IEEE754 运算序）。</summary>
    private static int ToTen(double mastery) => (int)Math.Floor(mastery * 10 + 0.5);
}
