using System.Text.Json;
using AstralPath.Core.Planner;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// 计划器跨端契约（审计 P1-2）：C# 侧。
/// 与 scripts/verify_plan_cross.py 消费同一份 eval/golden/plan-cross.json，
/// 断言与 JS 侧共享的硬不变量：14 天视野、日预算不超、覆盖或显式延期、确定性。
/// 两端排程算法不同，本用例不承诺逐日逐条全等（见金样 _meta.not_claimed）；
/// JS 侧行为由 Python 门禁钉住，C# 侧行为由本用例钉住。
/// </summary>
public class PlanCrossTests
{
    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "plan-cross.json")));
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

    private static (PlanDaySchedule Plan, ConstraintCheckResult Check) Run(
        JsonElement f, int budget, int horizon)
    {
        var debts = new List<ScannedDebtInput>();
        foreach (var d in f.GetProperty("debts").EnumerateArray())
            debts.Add(new ScannedDebtInput(
                d.GetProperty("from").GetString()!,
                d.GetProperty("to").GetString()!,
                d.GetProperty("imp").GetDouble(),
                d.TryGetProperty("estMin", out var em) ? em.GetInt32() : 12));

        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var n in f.GetProperty("nodes").EnumerateArray())
            names[n.GetProperty("id").GetString()!] = n.GetProperty("title").GetString()!;

        PlannerConstraintChecker.TryGeneratePlan(debts, names, budget, horizon, out var plan, out var check);
        return (plan, check);
    }

    private static string Signature(PlanDaySchedule plan)
        => string.Join(";", plan.Days.SelectMany(d => d.Items.Select(i => $"{d.Day}|{i.KpId}|{i.Type}|{i.EstMin}")));

    [Fact]
    public void Golden_PlanCross_SharedInvariants()
    {
        using var doc = Load();
        foreach (var f in doc.RootElement.GetProperty("fixtures").EnumerateArray())
        {
            var id = f.GetProperty("id").GetString();
            var budget = f.GetProperty("budget").GetInt32();
            var horizon = f.GetProperty("horizon").GetInt32();
            var expect = f.GetProperty("expect").GetProperty("csharp");
            var coverAll = expect.GetProperty("coverAll").GetBoolean();

            var (plan, check) = Run(f, budget, horizon);

            // ① 视野与日预算（K1）
            foreach (var day in plan.Days)
            {
                Assert.InRange(day.Day, 1, horizon);
                var minutes = day.Items.Where(i => i.Status != "dropped").Sum(i => i.EstMin);
                Assert.True(minutes <= budget, $"{id}: D{day.Day} {minutes}min 超出预算 {budget}min");
            }

            // ② 覆盖：每一条债边都要落到某个条目的 DebtRef（供 K5 判定）
            var covered = new HashSet<string>();
            foreach (var day in plan.Days)
                foreach (var item in day.Items)
                    if (item.DebtRef.Count >= 2)
                        covered.Add($"{item.DebtRef[0]}->{item.DebtRef[1]}");
            var debts = f.GetProperty("debts").EnumerateArray()
                .Select(d => $"{d.GetProperty("from").GetString()}->{d.GetProperty("to").GetString()}")
                .ToList();
            if (coverAll)
            {
                foreach (var key in debts)
                    Assert.Contains(key, covered);
                Assert.True(check.ConstraintsChecked, $"{id}: 约束未通过（{string.Join("；", check.Violations.Select(v => v.Code + " " + v.Message))}）");
            }
            else
            {
                // 覆盖不全的 fixture：至少不得出现 K1（预算）违规
                Assert.DoesNotContain(check.Violations, v => v.Code == "K1");
            }

            // ③ 确定性：同一输入两次生成结果一致（条目 id 为 GUID，不参与比较）
            var (plan2, _) = Run(f, budget, horizon);
            Assert.Equal(Signature(plan), Signature(plan2));
        }
    }
}
