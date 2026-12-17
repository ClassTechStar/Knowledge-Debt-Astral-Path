namespace AstralPath.Api.Jobs;

/// <summary>
/// 作业状态机（S1）：<c>queued → running(paused) → done | failed | cancelled</c>。
/// paused 是「进程中断后保留检查点、等继续」的中间态，不是失败。
/// </summary>
public enum JobState
{
    Queued,
    Running,
    Paused,
    Done,
    Failed,
    Cancelled,
}

/// <summary>一条进度事件；<see cref="Seq"/> 全局单调递增（SSE 按 seq 续传，不重不漏）。</summary>
public sealed record JobProgressEvent(int Seq, string Stage, int Done, int Total, string Message, DateTimeOffset At);

/// <summary>作业记录（落盘单位：一个作业一个 JSON 文件，原子替换写）。</summary>
public sealed class JobRecord
{
    public string Id { get; set; } = "";
    public string Kind { get; set; } = "";
    public string Ref { get; set; } = "";
    public JobState State { get; set; } = JobState.Queued;
    public string Stage { get; set; } = "queued";
    public int Done { get; set; }
    public int Total { get; set; }
    public int Seq { get; set; }
    public string? Error { get; set; }
    public string? Result { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public List<JobProgressEvent> Events { get; set; } = new();
    /// <summary>已完成的单元键（检查点）：续跑只补没做完的，不重跑已完成的。</summary>
    public List<string> CompletedUnits { get; set; } = new();
}

/// <summary>提交作业的请求体：<c>kind</c> 决定处理器，<c>ref</c> 是处理器要处理的业务对象（如资料 id）。</summary>
public sealed record JobSubmitRequest(string? Kind, string? Ref);

/// <summary>对外 DTO（state 用蛇形小写，与前端 SSE 消费口径一致）。</summary>
public sealed record JobDto(
    string Id,
    string Kind,
    string Ref,
    string State,
    string Stage,
    int Done,
    int Total,
    int Seq,
    string? Error,
    string? Result,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt)
{
    public static JobDto From(JobRecord r)
    {
        // 作业记录会被工作线程/取消请求并发改写，快照必须在锁内取，避免读到半更新的字段组合
        lock (r)
        {
            return new JobDto(
                r.Id, r.Kind, r.Ref, r.State.ToString().ToLowerInvariant(), r.Stage,
                r.Done, r.Total, r.Seq, r.Error, r.Result, r.CreatedAt, r.UpdatedAt);
        }
    }
}
