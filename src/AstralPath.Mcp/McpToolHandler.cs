using System.Globalization;
using System.Text.Json;
using AstralPath.Core.Algorithms;
using AstralPath.Core.Formula;
using AstralPath.Core.Planner;

namespace AstralPath.Mcp;

public sealed class McpToolException : Exception
{
    public McpToolException(string message) : base(message) { }
}

public sealed record McpToolResult(bool IsError, string Text);

/// <summary>
/// 10 个 MCP 工具的实现：只调用 AstralPath.Core 的确定性算法（DebtScanner / ScoreCalculator /
/// PlannerBuilder / PlannerConstraintChecker / QuestionScheduler / SaleStateMachine），
/// 不新增业务逻辑，不提供 set_cleared / 写分 / 改公式常数的入口。
/// </summary>
public sealed class McpToolHandler
{
    private static readonly string[] CrisisWords =
    {
        "不想活", "自杀", "轻生", "结束生命", "自残", "伤害自己", "跳楼", "上吊", "suicide", "kill myself",
        "活不下去", "想死", "去死", "死了算了", "活着没意思", "结束这一切", "割腕", "suicidal", "end my life",
    };

    private readonly McpPaths _paths;
    private readonly McpConsentStore _consent;
    private readonly McpAuditLog _audit;
    private readonly Func<DateTimeOffset> _now;

    public McpToolHandler(McpPaths paths, Func<DateTimeOffset>? now = null)
    {
        _paths = paths;
        _consent = new McpConsentStore(paths.ConsentFile);
        _audit = new McpAuditLog(paths.AuditFile);
        _now = now ?? (() => DateTimeOffset.UtcNow);
    }

    public McpPaths Paths => _paths;

    public async Task<McpToolResult> InvokeAsync(string name, JsonElement? args)
    {
        var def = McpToolCatalog.Find(name);
        if (def is null)
        {
            _audit.Write(name, true, "n/a", "error", "unknown_tool");
            return Error($"未知工具：{name}。可用工具见 capabilities 或 tools/list。");
        }

        var consent = "not_required";
        if (!def.ReadOnly)
        {
            var check = _consent.Check(GetString(args, "consent_token"));
            consent = check.Outcome switch
            {
                ConsentOutcome.Ok => "ok",
                ConsentOutcome.Missing => "missing",
                ConsentOutcome.Invalid => "invalid",
                ConsentOutcome.Revoked => "revoked",
                _ => "scope_mismatch",
            };
            if (!check.Allowed)
            {
                _audit.Write(name, false, consent, "denied");
                return Error(MutatingDeniedMessage(check.Outcome));
            }
        }

        try
        {
            var payload = await Task.FromResult(Dispatch(def.Name, args));
            _audit.Write(name, def.ReadOnly, consent, "ok");
            return new McpToolResult(false, McpJson.Serialize(payload));
        }
        catch (McpToolException ex)
        {
            _audit.Write(name, def.ReadOnly, consent, "error", ex.Message);
            return Error(ex.Message);
        }
    }

    private static string MutatingDeniedMessage(ConsentOutcome outcome) => outcome switch
    {
        ConsentOutcome.Missing => "变更类工具必须携带 consent_token：请在 App「连接 AI 客户端」页生成同意令牌后重试。",
        ConsentOutcome.Revoked => "consent_token 已被吊销：请在 App 内重新生成同意令牌。",
        ConsentOutcome.ScopeMismatch => "consent_token 权限范围不匹配：需要 mutating 范围令牌。",
        _ => "consent_token 无效：请在 App「连接 AI 客户端」页重新生成同意令牌。",
    };

    private static McpToolResult Error(string message) => new(true, message);

    private object Dispatch(string name, JsonElement? args) => name switch
    {
        "diagnose" => Diagnose(args),
        "explain_edge" => ExplainEdge(args),
        "build_plan" => BuildPlan(args),
        "today" => Today(args),
        "record_attempt" => RecordAttempt(args),
        "report" => Report(args),
        "teacher_view" => TeacherView(args),
        "export_state" => ExportState(args),
        "handoff" => Handoff(args),
        "capabilities" => Capabilities(),
        _ => throw new McpToolException($"未知工具：{name}"),
    };

    /* ── 只读工具 ── */

    private object Diagnose(JsonElement? args)
    {
        var snap = LoadSnapshot(args);
        var topN = Clamp(GetInt(args, "top_n", 5), 1, 20);
        var hits = ComputeHits(snap);
        var shown = hits.Take(topN).ToList();
        return new
        {
            student_id = snap.StudentId,
            graph_version = snap.GraphVersion,
            impact_version = FormulaConstants.ImpactVersion,
            hit_threshold = FormulaConstants.ImpactHitThreshold,
            total_edges = snap.Edges.Count,
            hit_count = hits.Count,
            truncated = hits.Count > topN,
            debts = shown.Select(h => new
            {
                from_kp = h.Edge.FromKp,
                to_kp = h.Edge.ToKp,
                from_name = NameOf(snap, h.Edge.FromKp, h.Edge.FromName),
                to_name = NameOf(snap, h.Edge.ToKp, h.Edge.ToName),
                impact = Round(h.Impact, 6),
                score_from = Round(h.Input.ScoreFrom, 6),
                score_to = Round(h.Input.ScoreTo, 6),
                weight = h.Input.Weight,
                edge_type = h.Edge.EdgeType,
                freq = h.Input.Freq,
                downstream_count = h.Input.DownstreamCount,
                status = h.Edge.Status,
            }).ToList(),
        };
    }

    private object ExplainEdge(JsonElement? args)
    {
        var snap = LoadSnapshot(args);
        var from = GetString(args, "from_kp") ?? throw new McpToolException("from_kp 必填");
        var to = GetString(args, "to_kp") ?? throw new McpToolException("to_kp 必填");
        var edge = snap.Edges.FirstOrDefault(e => e.FromKp == from && e.ToKp == to)
                   ?? throw new McpToolException($"未找到债边 {from} -> {to}");
        var input = ToInput(edge, KpMap(snap));
        var impact = DebtScanner.ComputeImpact(input);
        var hit = DebtScanner.IsHit(input);

        object? scoreDetail = null;
        if (KpMap(snap).TryGetValue(edge.FromKp, out var fk))
        {
            var s = ScoreCalculator.Compute(new ScoreInput(fk.RecentAcc, fk.Sev, fk.SelfConf));
            scoreDetail = new { kp_id = fk.KpId, score = s.Score, band = s.Band, recent_acc = fk.RecentAcc, sev_norm = s.SevNorm, self_conf = fk.SelfConf };
        }

        return new
        {
            from_kp = from,
            to_kp = to,
            from_name = NameOf(snap, from, edge.FromName),
            to_name = NameOf(snap, to, edge.ToName),
            impact_version = FormulaConstants.ImpactVersion,
            factors = new
            {
                readiness = Round(DebtScanner.Readiness(input.ScoreFrom), 6),
                gap = Round(DebtScanner.Gap(input.ScoreTo), 6),
                weight = input.Weight,
                cross_factor = Round(DebtScanner.CrossFactor(input.EdgeType), 6),
                cascade = Round(DebtScanner.Cascade(input.DownstreamCount), 6),
                volume = Round(DebtScanner.Volume(input.Freq), 6),
            },
            impact = Round(impact, 6),
            hit_threshold = FormulaConstants.ImpactHitThreshold,
            hit,
            formula = "impact = 0.55 × readiness(Sigmoid((score_from-0.55)×8)) × gap(Sigmoid((0.50-score_to)×8)) × weight × cross_factor × cascade × volume",
            score_detail = scoreDetail,
        };
    }

    private object Today(JsonElement? args)
    {
        var snap = LoadSnapshot(args);
        var plan = snap.Plan ?? throw new McpToolException("尚未生成计划：请先调用 build_plan。");
        var kps = KpMap(snap);
        var hitImpact = ComputeHits(snap).ToDictionary(h => $"{h.Edge.FromKp}->{h.Edge.ToKp}", h => h.Impact, StringComparer.Ordinal);

        var day = plan.Days.FirstOrDefault(d => d.Day >= plan.CurrentDay && d.Items.Any(i => i.Status == "pending"))
                  ?? plan.Days.FirstOrDefault(d => d.Items.Any(i => i.Status == "pending"));
        if (day is null)
        {
            return new { day = (int?)null, current_day = plan.CurrentDay, tasks = Array.Empty<object>(), message = "计划中没有待完成任务。" };
        }

        var ranked = day.Items.Where(i => i.Status == "pending").Select(i =>
        {
            kps.TryGetValue(i.KpId, out var kp);
            var impact = i.DebtRef.Count >= 2 && hitImpact.TryGetValue($"{i.DebtRef[0]}->{i.DebtRef[1]}", out var v) ? v : 0.0;
            var cand = new QuestionCandidate(i.Id, i.KpId, Math.Clamp(i.Difficulty / 5.0, 0, 1), kp?.Score ?? 0, impact, 0);
            return (Item: i, Priority: QuestionScheduler.Priority(cand));
        }).OrderByDescending(x => x.Priority).Take(3).ToList();

        return new
        {
            day = day.Day,
            current_day = plan.CurrentDay,
            tasks = ranked.Select(x => new
            {
                id = x.Item.Id,
                kp_id = x.Item.KpId,
                kp_name = x.Item.KpName,
                type = x.Item.Type,
                difficulty = x.Item.Difficulty,
                est_min = x.Item.EstMin,
                why = x.Item.Why,
                priority = Round(x.Priority, 6),
            }).ToList(),
            confidence_scale = "信心量表 1–5：1=完全没把握 2=不太有把握 3=一般 4=比较有把握 5=非常确定",
            remaining = day.Items.Count(i => i.Status == "pending"),
        };
    }

    private object Report(JsonElement? args)
    {
        var snap = LoadSnapshot(args);
        var since = _now().UtcDateTime.Date.AddDays(-6);
        var recent = snap.Attempts
            .Select(a => (Attempt: a, At: ParseTime(a.OccurredAt)))
            .Where(x => x.At >= new DateTimeOffset(since, TimeSpan.Zero))
            .ToList();

        var trend = Enumerable.Range(0, 7).Select(i => since.AddDays(i)).Select(d =>
        {
            var dayList = recent.Where(x => x.At.UtcDateTime.Date == d).ToList();
            return new
            {
                date = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                attempts = dayList.Count,
                accuracy = dayList.Count == 0 ? (double?)null : Round(dayList.Average(x => x.Attempt.Accuracy), 3),
            };
        }).ToList();

        var kps = KpMap(snap);
        var weak = kps.Values.OrderBy(k => k.Score).Take(3).Select(k => new
        {
            kp_id = k.KpId,
            name = k.Name,
            score_100 = Round(k.Score * 100, 1),
            band = ScoreCalculator.BandOf(k.Score * 100),
        }).ToList();

        var openDebts = snap.Edges.Count(e => e.Status != "cleared");
        var clearedDebts = snap.Edges.Count(e => e.Status == "cleared");
        var clearedKps = snap.SaleStates.Count(s => s.Value.Status == "cleared");

        return new
        {
            student_id = snap.StudentId,
            generated_at = snap.GeneratedAt,
            window_days = 7,
            attempts_7d = recent.Count,
            accuracy_7d = recent.Count == 0 ? (double?)null : Round(recent.Average(x => x.Attempt.Accuracy), 3),
            active_days_7d = recent.Select(x => x.At.UtcDateTime.Date).Distinct().Count(),
            trend,
            top_weak_kps = weak,
            debts = new { open = openDebts, cleared = clearedDebts },
            sale_states = new { cleared = clearedKps, repairing = snap.SaleStates.Count(s => s.Value.Status == "repairing") },
        };
    }

    private object TeacherView(JsonElement? args)
    {
        var snap = LoadSnapshot(args);
        if (!snap.Consent.TeacherShared)
            throw new McpToolException("学生未授权教师查看（consent.teacher_shared=false）；撤销即时生效。");

        var items = snap.Plan?.Days.SelectMany(d => d.Items).ToList() ?? new List<McpPlanItem>();
        return new
        {
            available = true,
            student_id = snap.StudentId,
            display_name = snap.DisplayName,
            generated_at = snap.GeneratedAt,
            kp_summary = snap.Kps.OrderBy(k => k.Score).Select(k => new
            {
                kp_id = k.KpId,
                name = k.Name,
                score_100 = Round(k.Score * 100, 1),
                band = ScoreCalculator.BandOf(k.Score * 100),
            }).ToList(),
            debts = new
            {
                open = snap.Edges.Count(e => e.Status != "cleared"),
                cleared = snap.Edges.Count(e => e.Status == "cleared"),
            },
            plan_progress = new
            {
                total = items.Count,
                done = items.Count(i => i.Status == "done"),
            },
            note = "只读；不含作答明细；撤销授权后本工具立即不可用。",
        };
    }

    private object ExportState(JsonElement? args)
    {
        var snap = LoadSnapshot(args);
        return new
        {
            schema_version = "mcp-state-v1",
            exported_at = _now().ToString("o"),
            state = snap,
        };
    }

    private object Handoff(JsonElement? args)
    {
        var text = GetString(args, "text") ?? throw new McpToolException("text 必填");
        var lower = text.ToLowerInvariant();
        var matched = CrisisWords.Any(w => lower.Contains(w.ToLowerInvariant(), StringComparison.Ordinal));
        if (!matched)
        {
            return new
            {
                crisis = false,
                level = (string?)null,
                message = "未命中危机词。如需人工帮助，可联系班主任/学校心理老师，或拨打全国统一心理援助热线 12356。",
            };
        }

        return new
        {
            crisis = true,
            level = "R0",
            priority = "highest",
            actions = new[]
            {
                "立即停止当前学习任务，不做任何评价或追问",
                "请马上联系班主任、家长或学校心理老师",
                "拨打全国统一心理援助热线 12356（24 小时）",
                "紧急情况请拨打 110 或 120",
            },
            message = "你现在的感受很重要，请先联系身边可信任的大人，或拨打 12356 心理援助热线。危机转人工优先于任何工具调用。",
        };
    }

    private object Capabilities()
    {
        return new
        {
            local_mcp = true,
            ends = new
            {
                web = new { ocr = "tesseract.js(WASM)", camera = true, cloud_agent = "需 consent", local_mcp = false, update = "跳转 Release", export = true },
                windows = new { ocr = "宿主 RapidOCR/Tesseract", camera = false, cloud_agent = "需 consent", local_mcp = true, update = "应用内下载+校验", export = true },
                android_webview = new { ocr = "WASM", camera = "权限桥", cloud_agent = "需 consent", local_mcp = false, update = "应用内下载+校验", export = true },
                android_native = new { ocr = "—", camera = "原生", cloud_agent = "需 consent", local_mcp = false, update = "应用内下载+校验", export = true },
                harmony = new { ocr = "ArkTS 相机+WASM", camera = "原生", cloud_agent = "需 consent", local_mcp = false, update = "应用内下载+校验", export = true },
            },
            tools = McpToolCatalog.All.Select(t => new { name = t.Name, read_only = t.ReadOnly }).ToList(),
            mutating_tools = McpToolCatalog.All.Where(t => !t.ReadOnly).Select(t => t.Name).ToList(),
            set_cleared_available = false,
            write_score_available = false,
            formula_constants_editable = false,
            note = "set_cleared / 写分 / 改公式常数永不上 MCP；cleared 只由 SaleStateMachine 计算。",
        };
    }

    /* ── 变更工具 ── */

    private object BuildPlan(JsonElement? args)
    {
        var snap = LoadStateRequired();
        var horizon = Clamp(GetInt(args, "horizon_days", 14), 1, 30);
        var budget = Clamp(GetInt(args, "day_budget_min", 40), 10, 180);
        var hits = ComputeHits(snap);
        if (hits.Count == 0)
            throw new McpToolException("当前没有命中的红边，无需生成计划。");

        var debts = hits.Select(h => new ScannedDebtInput(h.Edge.FromKp, h.Edge.ToKp, h.Impact, EstMin(h.Impact))).ToList();
        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var k in snap.Kps) names[k.KpId] = k.Name;
        foreach (var h in hits)
        {
            if (!string.IsNullOrWhiteSpace(h.Edge.FromName)) names.TryAdd(h.Edge.FromKp, h.Edge.FromName!);
            if (!string.IsNullOrWhiteSpace(h.Edge.ToName)) names.TryAdd(h.Edge.ToKp, h.Edge.ToName!);
        }

        PlannerConstraintChecker.TryGeneratePlan(debts, names, budget, horizon, out var plan, out var check);
        snap.Plan = new McpPlan
        {
            DayBudgetMin = budget,
            HorizonDays = horizon,
            CurrentDay = 1,
            GeneratedAt = _now().ToString("o"),
            Days = plan.Days.Select(d => new McpPlanDay
            {
                Day = d.Day,
                Items = d.Items.Select(i => new McpPlanItem
                {
                    Id = i.Id,
                    KpId = i.KpId,
                    KpName = i.KpName,
                    Type = i.Type,
                    Difficulty = i.Difficulty,
                    EstMin = i.EstMin,
                    Why = i.Why,
                    DebtRef = i.DebtRef.ToList(),
                    FromKpName = i.FromKpName,
                    Status = i.Status,
                }).ToList(),
            }).ToList(),
        };
        SaveState(snap);

        return new
        {
            constraints_checked = check.ConstraintsChecked,
            violations = check.Violations.Select(v => new { code = v.Code, day = v.Day, message = v.Message }).ToList(),
            horizon_days = horizon,
            day_budget_min = budget,
            day_count = snap.Plan.Days.Count,
            item_count = snap.Plan.Days.Sum(d => d.Items.Count),
            days = snap.Plan.Days.Select(d => new
            {
                day = d.Day,
                minutes = d.Items.Sum(i => i.EstMin),
                items = d.Items.Select(i => new
                {
                    id = i.Id,
                    kp_id = i.KpId,
                    kp_name = i.KpName,
                    type = i.Type,
                    difficulty = i.Difficulty,
                    est_min = i.EstMin,
                    why = i.Why,
                }).ToList(),
            }).ToList(),
        };
    }

    private object RecordAttempt(JsonElement? args)
    {
        if (args is { ValueKind: JsonValueKind.Object } a0 &&
            (a0.TryGetProperty("score", out _) || a0.TryGetProperty("accuracy", out _)))
            throw new McpToolException("record_attempt 不接受 score/accuracy：分数由公式计算，不得由调用方传入。");

        var snap = LoadStateRequired();
        var kpId = GetString(args, "kp_id") ?? throw new McpToolException("kp_id 必填");
        var kp = snap.Kps.FirstOrDefault(k => k.KpId == kpId)
                 ?? throw new McpToolException($"知识点 {kpId} 不在快照中");

        if (args is not { } a || !a.TryGetProperty("correct", out var cEl) ||
            (cEl.ValueKind != JsonValueKind.True && cEl.ValueKind != JsonValueKind.False))
            throw new McpToolException("correct 必填（true/false）");
        var correct = cEl.GetBoolean();
        var selfConf = GetInt(args, "self_conf", -1);
        if (selfConf < 1 || selfConf > 5)
            throw new McpToolException("self_conf 必填，取值 1–5");

        var accuracy = correct ? 1.0 : 0.0;
        var prev = snap.SaleStates.TryGetValue(kpId, out var s) ? ToSaleState(s) : SaleStateMachine.Create();
        var next = SaleStateMachine.Transition(prev, new SaleAttempt(correct, accuracy, selfConf));

        snap.SaleStates[kpId] = new McpSaleState
        {
            Status = next.Status.ToString().ToLowerInvariant(),
            Streak = next.Streak,
            Attempts = next.Attempts,
            WeightedScorePct = next.WeightedScorePct,
        };

        kp.Attempts += 1;
        if (correct) kp.Successes += 1;
        kp.RecentAcc = kp.Attempts > 0 ? (double)kp.Successes / kp.Attempts : 0;
        kp.SelfConf = selfConf;
        var score100 = ScoreCalculator.ComputeScore(kp.RecentAcc, kp.Sev, selfConf);
        kp.Score = Math.Clamp(score100 / 100.0, 0, 1);

        var attemptId = "att-" + Guid.NewGuid().ToString("N")[..8];
        var latency = GetInt(args, "latency_ms", -1);
        snap.Attempts.Add(new McpAttempt
        {
            Id = attemptId,
            KpId = kpId,
            QuestionId = GetString(args, "question_id"),
            Correct = correct,
            Accuracy = accuracy,
            SelfConf = selfConf,
            LatencyMs = latency >= 0 ? latency : null,
            OccurredAt = GetString(args, "occurred_at") ?? _now().ToString("o"),
        });
        SaveState(snap);

        return new
        {
            attempt_id = attemptId,
            kp_id = kpId,
            sale_state = new
            {
                status = next.Status.ToString().ToLowerInvariant(),
                streak = next.Streak,
                attempts = next.Attempts,
                weighted_score_pct = next.WeightedScorePct,
            },
            cleared = next.Status == SaleStatus.Cleared,
            score = Round(kp.Score, 6),
            score_100 = Round(score100, 2),
            note = "cleared 仅由 SaleStateMachine 计算：需 ≥3 次作答且连续 2 次达标；分数只由公式计算。",
        };
    }

    /* ── 数据读写与辅助 ── */

    private McpSnapshot LoadSnapshot(JsonElement? args)
    {
        if (args is { ValueKind: JsonValueKind.Object } a && a.TryGetProperty("snapshot", out var snapEl) &&
            snapEl.ValueKind == JsonValueKind.Object)
        {
            try
            {
                return snapEl.Deserialize<McpSnapshot>(McpJson.Options)
                       ?? throw new McpToolException("snapshot 无法解析");
            }
            catch (JsonException ex)
            {
                throw new McpToolException("snapshot 无法解析：" + ex.Message);
            }
        }
        return LoadStateRequired();
    }

    private McpSnapshot LoadStateRequired()
    {
        if (!File.Exists(_paths.StateFile))
            throw new McpToolException("未找到学情快照文件（mcp-state.json）；请先在 App「连接 AI 客户端」页导出快照。");
        try
        {
            return JsonSerializer.Deserialize<McpSnapshot>(File.ReadAllText(_paths.StateFile), McpJson.Options)
                   ?? throw new McpToolException("学情快照文件为空");
        }
        catch (JsonException ex)
        {
            throw new McpToolException("学情快照文件无法解析：" + ex.Message);
        }
    }

    private void SaveState(McpSnapshot snap)
    {
        var dir = Path.GetDirectoryName(_paths.StateFile);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var tmp = _paths.StateFile + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(snap, McpJson.Options));
        File.Move(tmp, _paths.StateFile, overwrite: true);
    }

    private sealed record Hit(McpEdge Edge, DebtInput Input, double Impact);

    private static List<Hit> ComputeHits(McpSnapshot snap)
    {
        var kps = KpMap(snap);
        var list = new List<Hit>();
        foreach (var e in snap.Edges)
        {
            if (string.Equals(e.Status, "cleared", StringComparison.OrdinalIgnoreCase)) continue;
            var input = ToInput(e, kps);
            if (!DebtScanner.IsHit(input)) continue;
            list.Add(new Hit(e, input, DebtScanner.ComputeImpact(input)));
        }
        return list.OrderByDescending(h => h.Impact).ToList();
    }

    private static DebtInput ToInput(McpEdge e, IReadOnlyDictionary<string, McpKp> kps)
    {
        var scoreFrom = e.ScoreFrom ?? (kps.TryGetValue(e.FromKp, out var f) ? f.Score : 0.0);
        var scoreTo = e.ScoreTo ?? (kps.TryGetValue(e.ToKp, out var t) ? t.Score : 0.0);
        var type = string.Equals(e.EdgeType, "transfer_gap", StringComparison.OrdinalIgnoreCase)
            ? EdgeType.TransferGap
            : EdgeType.Prerequisite;
        return new DebtInput(scoreFrom, scoreTo, e.Weight, type, e.Freq, e.DownstreamCount);
    }

    private static SaleState ToSaleState(McpSaleState s) => new(
        s.Status switch
        {
            "cleared" => SaleStatus.Cleared,
            "repairing" => SaleStatus.Repairing,
            _ => SaleStatus.Open,
        },
        s.Streak, s.Attempts, s.WeightedScorePct);

    private static Dictionary<string, McpKp> KpMap(McpSnapshot snap)
    {
        var map = new Dictionary<string, McpKp>(StringComparer.Ordinal);
        foreach (var k in snap.Kps) map[k.KpId] = k;
        return map;
    }

    private static string NameOf(McpSnapshot snap, string kpId, string? fallback)
    {
        if (KpMap(snap).TryGetValue(kpId, out var k) && !string.IsNullOrWhiteSpace(k.Name)) return k.Name;
        return string.IsNullOrWhiteSpace(fallback) ? kpId : fallback!;
    }

    private static int EstMin(double impact) => Clamp((int)Math.Round(8 + 16 * Math.Min(impact, 1.5)), 8, 24);

    private static DateTimeOffset ParseTime(string? text)
        => DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t)
            ? t
            : DateTimeOffset.MinValue;

    private static double Round(double value, int digits) => Math.Round(value, digits, MidpointRounding.AwayFromZero);

    private static int Clamp(int value, int min, int max) => Math.Clamp(value, min, max);

    private static string? GetString(JsonElement? args, string name)
    {
        if (args is not { ValueKind: JsonValueKind.Object } a) return null;
        if (!a.TryGetProperty(name, out var el) || el.ValueKind != JsonValueKind.String) return null;
        return el.GetString();
    }

    private static int GetInt(JsonElement? args, string name, int fallback)
    {
        if (args is not { ValueKind: JsonValueKind.Object } a) return fallback;
        if (!a.TryGetProperty(name, out var el)) return fallback;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var n)) return n;
        return fallback;
    }
}
