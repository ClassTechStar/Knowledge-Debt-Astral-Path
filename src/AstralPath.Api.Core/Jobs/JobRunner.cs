using System.Collections.Concurrent;
using System.Threading.Channels;
using AstralPath.Core.Diagnostics;

namespace AstralPath.Api.Jobs;

/// <summary>作业处理器：只拿到 <see cref="JobContext"/>，报进度 / 打检查点都经它，不直接碰存储。</summary>
public interface IJobHandler
{
    /// <summary>作业类型（POST /v1/jobs 的 kind）。</summary>
    string Kind { get; }

    /// <summary>执行作业；取消靠 <paramref name="ct"/> 透传到下游（如 MaterialPipeline.RunOcrAsync）。</summary>
    Task ExecuteAsync(JobContext ctx, CancellationToken ct);
}

/// <summary>执行上下文：处理器与 JobRunner 之间唯一的耦合面。</summary>
public sealed class JobContext
{
    private readonly JobRunner _runner;

    internal JobContext(JobRunner runner, JobRecord record)
    {
        _runner = runner;
        Record = record;
    }

    public JobRecord Record { get; }
    public string JobId => Record.Id;
    public string Ref => Record.Ref;

    /// <summary>该单元是否已完成：断点续跑据此跳过已完成单元，不重跑。</summary>
    public bool IsUnitDone(string unit) => Record.CompletedUnits.Contains(unit, StringComparer.Ordinal);

    /// <summary>上报进度；同一阶段内 done 只增不减（JobRunner 会钳制，保证进度单调）。</summary>
    public void ReportProgress(string stage, int done, int total, string? message = null)
        => _runner.ApplyProgress(Record, stage, done, total, message);

    /// <summary>单元完成：原子落检查点后才返回，进程此刻被杀也不会重跑该单元。</summary>
    public void Checkpoint(string unit, string? result = null) => _runner.ApplyCheckpoint(Record, unit, result);
}

/// <summary>作业系统开关与节奏。</summary>
public sealed class JobRunnerOptions
{
    /// <summary>SSE 心跳间隔：没有新事件时按这个节奏发 keep-alive 注释行，防代理断连。</summary>
    public TimeSpan HeartbeatInterval { get; set; } = TimeSpan.FromSeconds(15);

    /// <summary>重启恢复时是否自动继续被中断（running）的作业；false 时置 paused 等 POST resume。</summary>
    public bool AutoResumeOnRecovery { get; set; } = true;

    /// <summary>单个作业保留的事件条数上限（超出丢最旧的，Seq 不回退）。</summary>
    public int MaxEvents { get; set; } = 200;
}

/// <summary>
/// 作业运行器（S1）：串行消费队列，负责状态机流转、进度事件、取消透传、检查点与重启恢复。
/// 单线程串行是故意的：OCR 管线自身有并发闸门（MaterialPipeline.OcrGate=2），
/// 作业层再叠并发只会让「取消哪个任务」变得不可预测。
/// </summary>
public sealed class JobRunner : IAsyncDisposable
{
    private readonly IJobStore _store;
    private readonly Dictionary<string, IJobHandler> _handlers;
    private readonly JobRunnerOptions _options;
    private readonly ConcurrentDictionary<string, JobRecord> _live = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _cts = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, ChangeSignal> _signals = new(StringComparer.Ordinal);
    private readonly Channel<string> _queue = Channel.CreateUnbounded<string>();
    private readonly CancellationTokenSource _shutdown = new();
    private readonly Task _worker;

    public JobRunner(IJobStore store, IEnumerable<IJobHandler> handlers, JobRunnerOptions? options = null)
    {
        _store = store;
        _handlers = handlers.GroupBy(h => h.Kind, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Last(), StringComparer.Ordinal);
        _options = options ?? new JobRunnerOptions();
        // 先恢复再起工作循环：否则恢复出来的作业会跟新提交的作业抢队头
        RecoverInterrupted();
        _worker = Task.Run(WorkerLoopAsync);
    }

    public JobRunnerOptions Options => _options;

    public IReadOnlyList<string> Kinds => _handlers.Keys.OrderBy(k => k, StringComparer.Ordinal).ToList();

    public bool Supports(string kind) => _handlers.ContainsKey(kind);

    public static bool IsTerminal(JobState state) => state is JobState.Done or JobState.Failed or JobState.Cancelled;

    /// <summary>提交作业：入队即返回，不等执行。</summary>
    public JobRecord Submit(string kind, string jobRef)
    {
        if (!_handlers.ContainsKey(kind))
            throw new ArgumentException($"未知作业类型：{kind}", nameof(kind));

        var now = DateTimeOffset.UtcNow;
        var rec = new JobRecord
        {
            Id = Guid.NewGuid().ToString("N"),
            Kind = kind,
            Ref = jobRef,
            State = JobState.Queued,
            Stage = "queued",
            CreatedAt = now,
            UpdatedAt = now,
        };
        lock (rec) EmitLocked(rec, "queued", 0, 0, "已入队");
        Persist(rec);
        _live[rec.Id] = rec;
        _queue.Writer.TryWrite(rec.Id);
        return rec;
    }

    public JobRecord? Get(string id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        if (_live.TryGetValue(id, out var rec)) return rec;
        var fromDisk = _store.TryGet(id);
        if (fromDisk is not null) _live[id] = fromDisk;
        return fromDisk;
    }

    /// <summary>取消：立即落盘 cancelled 并触发 CTS，处理器收到取消后自行收尾（已落盘的检查点保留）。</summary>
    public JobRecord? Cancel(string id)
    {
        var rec = Get(id);
        if (rec is null) return null;
        lock (rec)
        {
            if (IsTerminal(rec.State)) return rec;
            rec.State = JobState.Cancelled;
            rec.Stage = "cancelled";
            EmitLocked(rec, "cancelled", rec.Done, rec.Total, "已取消");
            rec.UpdatedAt = DateTimeOffset.UtcNow;
        }
        if (_cts.TryGetValue(id, out var cts))
        {
            try
            {
                cts.Cancel();
            }
            catch (ObjectDisposedException ex)
            {
                // 作业刚结束、CTS 已释放：取消已落盘，这里的信号发不出去也不影响结果
                Diag.Recover(ex, "取消信号已随作业结束释放");
            }
        }
        Persist(rec);
        Notify(id);
        return rec;
    }

    /// <summary>继续一个 paused 的作业（重启中断 / 人工暂停），从检查点往后跑。</summary>
    public JobRecord? Resume(string id)
    {
        var rec = Get(id);
        if (rec is null) return null;
        lock (rec)
        {
            if (rec.State != JobState.Paused) return rec;
            rec.State = JobState.Queued;
            rec.Stage = "queued";
            EmitLocked(rec, "queued", rec.Done, rec.Total, "继续执行（从检查点续跑）");
            rec.UpdatedAt = DateTimeOffset.UtcNow;
        }
        Persist(rec);
        _queue.Writer.TryWrite(rec.Id);
        return rec;
    }

    /// <summary>事件快照：只返回 seq 大于 <paramref name="afterSeq"/> 的事件，供 SSE 增量推送。</summary>
    public (List<JobProgressEvent> Events, JobState State) Snapshot(string id, int afterSeq)
    {
        var rec = Get(id);
        if (rec is null) return (new List<JobProgressEvent>(), JobState.Failed);
        lock (rec)
        {
            var list = new List<JobProgressEvent>();
            foreach (var ev in rec.Events)
            {
                if (ev.Seq > afterSeq) list.Add(ev);
            }
            return (list, rec.State);
        }
    }

    /// <summary>
    /// 等新事件：seq 超过 <paramref name="afterSeq"/> 立即返回 true；超时（心跳）或取消返回 false。
    /// 用「先判条件再挂等待」的锁内检查，避免「刚判完没变、事件就到了」的丢唤醒。
    /// </summary>
    public async Task<bool> WaitForChangeAsync(string id, int afterSeq, TimeSpan timeout, CancellationToken ct)
    {
        var signal = _signals.GetOrAdd(id, _ => new ChangeSignal());
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
        linked.CancelAfter(timeout);
        try
        {
            return await signal.WaitUntilAsync(() => CurrentSeq(id) > afterSeq, linked.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            // 心跳超时或调用方断开：都交给 SSE 循环看 ct 决定继续发 keep-alive 还是收尾
            return false;
        }
    }

    private int CurrentSeq(string id)
    {
        var rec = Get(id);
        if (rec is null) return int.MaxValue;
        lock (rec) return rec.Seq;
    }

    private void Notify(string id)
    {
        if (_signals.TryGetValue(id, out var signal)) signal.Bump();
    }

    /// <summary>启动恢复：磁盘上停在 running/queued 的作业说明上次进程没跑完，置 paused 再按开关决定是否自动续跑。</summary>
    private void RecoverInterrupted()
    {
        foreach (var rec in _store.List())
        {
            if (rec.State != JobState.Running && rec.State != JobState.Queued) continue;
            lock (rec)
            {
                rec.State = JobState.Paused;
                rec.Stage = "paused";
                EmitLocked(rec, "paused", rec.Done, rec.Total, "进程中断，保留检查点等待继续");
                rec.UpdatedAt = DateTimeOffset.UtcNow;
            }
            Persist(rec);
            _live[rec.Id] = rec;
            if (_options.AutoResumeOnRecovery) Resume(rec.Id);
        }
    }

    private async Task WorkerLoopAsync()
    {
        try
        {
            await foreach (var id in _queue.Reader.ReadAllAsync(_shutdown.Token).ConfigureAwait(false))
            {
                if (!_live.TryGetValue(id, out var rec)) continue;
                if (rec.State != JobState.Queued) continue;
                await RunJobAsync(rec).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException ex)
        {
            // 宿主关闭：队列读被取消是正常退出路径，不是故障
            Diag.Note($"作业工作循环退出：{ex.Message}", "JobRunner");
        }
    }

    private async Task RunJobAsync(JobRecord rec)
    {
        if (!_handlers.TryGetValue(rec.Kind, out var handler))
        {
            lock (rec)
            {
                rec.State = JobState.Failed;
                rec.Error = $"未知作业类型：{rec.Kind}";
                rec.Stage = "failed";
                EmitLocked(rec, "failed", rec.Done, rec.Total, rec.Error);
                rec.UpdatedAt = DateTimeOffset.UtcNow;
            }
            Persist(rec);
            Notify(rec.Id);
            return;
        }

        using var cts = new CancellationTokenSource();
        _cts[rec.Id] = cts;
        lock (rec)
        {
            rec.State = JobState.Running;
            rec.Stage = "running";
            EmitLocked(rec, "running", rec.Done, rec.Total, "开始执行");
            rec.UpdatedAt = DateTimeOffset.UtcNow;
        }
        Persist(rec);
        Notify(rec.Id);

        try
        {
            await handler.ExecuteAsync(new JobContext(this, rec), cts.Token).ConfigureAwait(false);
            lock (rec)
            {
                // 处理器正常返回但已被取消：保持 cancelled（取消是用户意图，不被「跑完了」覆盖）
                if (rec.State != JobState.Cancelled)
                {
                    rec.State = JobState.Done;
                    rec.Stage = "done";
                    EmitLocked(rec, "done", rec.Done, rec.Total, "完成");
                    rec.UpdatedAt = DateTimeOffset.UtcNow;
                }
            }
            Persist(rec);
        }
        catch (OperationCanceledException) when (cts.IsCancellationRequested)
        {
            lock (rec)
            {
                if (rec.State != JobState.Cancelled)
                {
                    rec.State = JobState.Cancelled;
                    rec.Stage = "cancelled";
                    EmitLocked(rec, "cancelled", rec.Done, rec.Total, "已取消");
                    rec.UpdatedAt = DateTimeOffset.UtcNow;
                }
            }
            Persist(rec);
        }
        catch (Exception ex)
        {
            Diag.Fail(ex, "作业执行失败");
            lock (rec)
            {
                rec.State = JobState.Failed;
                rec.Error = ex.Message;
                rec.Stage = "failed";
                EmitLocked(rec, "failed", rec.Done, rec.Total, "失败：" + ex.Message);
                rec.UpdatedAt = DateTimeOffset.UtcNow;
            }
            Persist(rec);
        }
        finally
        {
            _cts.TryRemove(rec.Id, out _);
            Notify(rec.Id);
        }
    }

    internal void ApplyProgress(JobRecord rec, string stage, int done, int total, string? message)
    {
        lock (rec)
        {
            if (IsTerminal(rec.State)) return;
            if (total > rec.Total) rec.Total = total;
            // 进度单调：同一阶段内不允许回退（门禁 verify_jobs.py 校验的「进度单调」就是这条）
            var clamped = string.Equals(stage, rec.Stage, StringComparison.Ordinal)
                ? Math.Max(done, rec.Done)
                : Math.Max(0, done);
            rec.Done = clamped;
            rec.Stage = stage;
            EmitLocked(rec, stage, clamped, rec.Total, message ?? "");
            rec.UpdatedAt = DateTimeOffset.UtcNow;
            // 先落盘再出锁：Get / 下一个进程只能在文件里看到这份进度，不会出现「内存有、盘上没有」
            Persist(rec);
        }
        Notify(rec.Id);
    }

    internal void ApplyCheckpoint(JobRecord rec, string unit, string? result)
    {
        lock (rec)
        {
            if (IsTerminal(rec.State)) return;
            if (!rec.CompletedUnits.Contains(unit, StringComparer.Ordinal)) rec.CompletedUnits.Add(unit);
            if (!string.IsNullOrEmpty(result)) rec.Result = result;
            EmitLocked(rec, rec.Stage, rec.Done, rec.Total, $"检查点：{unit}");
            rec.UpdatedAt = DateTimeOffset.UtcNow;
            // 检查点必须先落盘再对外可见：强杀重启后按文件里的 CompletedUnits 续跑
            Persist(rec);
        }
        Notify(rec.Id);
    }

    private void EmitLocked(JobRecord rec, string stage, int done, int total, string message)
    {
        var seq = rec.Events.Count == 0 ? 1 : rec.Events[^1].Seq + 1;
        rec.Seq = seq;
        rec.Events.Add(new JobProgressEvent(seq, stage, done, total, message, DateTimeOffset.UtcNow));
        var max = Math.Max(10, _options.MaxEvents);
        if (rec.Events.Count > max) rec.Events.RemoveRange(0, rec.Events.Count - max);
    }

    private void Persist(JobRecord rec)
    {
        lock (rec) _store.Save(rec);
    }

    public async ValueTask DisposeAsync()
    {
        _shutdown.Cancel();
        _queue.Writer.TryComplete();
        try
        {
            await _worker.ConfigureAwait(false);
        }
        catch (OperationCanceledException ex)
        {
            Diag.Recover(ex, "JobRunner 关闭时工作循环已取消");
        }
        _shutdown.Dispose();
    }

    /// <summary>单作业的「有变化」信号：锁内换 TCS，等待方先判条件再挂等待，不会丢唤醒。</summary>
    private sealed class ChangeSignal
    {
        private readonly object _gate = new();
        private TaskCompletionSource<bool> _tcs = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Bump()
        {
            lock (_gate)
            {
                var old = _tcs;
                _tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                old.TrySetResult(true);
            }
        }

        public async Task<bool> WaitUntilAsync(Func<bool> ready, CancellationToken ct)
        {
            while (true)
            {
                Task<bool> wait;
                lock (_gate)
                {
                    if (ready()) return true;
                    wait = _tcs.Task;
                }
                await wait.WaitAsync(ct).ConfigureAwait(false);
            }
        }
    }
}
