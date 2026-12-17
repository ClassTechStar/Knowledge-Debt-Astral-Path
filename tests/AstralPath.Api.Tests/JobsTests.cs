using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AstralPath.Api.Jobs;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace AstralPath.Api.Tests;

/// <summary>作业运行器引擎测试（S1）：进度单调、取消保留检查点、崩后自动续跑不重跑、暂停需人工继续。</summary>
public class JobsEngineTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "ap-jobs-" + Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_dir)) Directory.Delete(_dir, true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 临时目录清理失败不影响断言结果
            _ = ex.Message;
        }
    }

    private sealed class StepHandler : IJobHandler
    {
        private readonly string _kind;
        private readonly string[] _units;
        private readonly int _delayMs;
        private readonly bool _hangAfterFirst;

        public StepHandler(string kind, string[] units, int delayMs = 0, bool hangAfterFirst = false)
        {
            _kind = kind;
            _units = units;
            _delayMs = delayMs;
            _hangAfterFirst = hangAfterFirst;
        }

        public List<string> Ran { get; } = new();
        public string Kind => _kind;

        public async Task ExecuteAsync(JobContext ctx, CancellationToken ct)
        {
            for (var i = 0; i < _units.Length; i++)
            {
                var unit = _units[i];
                if (ctx.IsUnitDone(unit))
                {
                    ctx.ReportProgress("work", i + 1, _units.Length, $"跳过已完成：{unit}");
                    continue;
                }
                Ran.Add(unit);
                await Task.Delay(_delayMs, ct);
                ctx.Checkpoint(unit);
                ctx.ReportProgress("work", i + 1, _units.Length, $"完成：{unit}");
                if (_hangAfterFirst && i == 0)
                {
                    // 模拟进程被杀：之后不再返回、不再写盘（真实崩溃不会有机会落状态）
                    await Task.Delay(Timeout.Infinite, CancellationToken.None);
                }
            }
        }
    }

    private sealed class DelegateHandler : IJobHandler
    {
        private readonly Func<JobContext, CancellationToken, Task> _body;

        public DelegateHandler(string kind, Func<JobContext, CancellationToken, Task> body)
        {
            Kind = kind;
            _body = body;
        }

        public string Kind { get; }

        public Task ExecuteAsync(JobContext ctx, CancellationToken ct) => _body(ctx, ct);
    }

    private static async Task<JobRecord> WaitTerminal(JobRunner runner, string id, int timeoutMs = 8000)
    {
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            var r = runner.Get(id);
            if (r is not null && JobRunner.IsTerminal(r.State)) return r;
            await Task.Delay(20);
        }
        throw new TimeoutException($"作业 {id} 未在 {timeoutMs}ms 内结束");
    }

    private static async Task WaitUntil(Func<bool> cond, int timeoutMs = 8000)
    {
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            if (cond()) return;
            await Task.Delay(20);
        }
        throw new TimeoutException($"条件未在 {timeoutMs}ms 内满足");
    }

    [Fact]
    public async Task Progress_IsMonotonic_AndSeqIncrements()
    {
        await using var runner = new JobRunner(new FileJobStore(_dir), new IJobHandler[]
        {
            new DelegateHandler("prog", (ctx, _) =>
            {
                ctx.ReportProgress("ocr", 3, 5);
                ctx.ReportProgress("ocr", 1, 5); // 回退：应被钳到 3
                ctx.ReportProgress("ocr", 5, 5);
                return Task.CompletedTask;
            }),
        });

        var rec = runner.Submit("prog", "r1");
        var done = await WaitTerminal(runner, rec.Id);

        Assert.Equal(JobState.Done, done.State);
        var dones = done.Events.Where(e => e.Stage == "ocr").Select(e => e.Done).ToList();
        Assert.Equal(new[] { 3, 3, 5 }, dones);
        var seqs = done.Events.Select(e => e.Seq).ToList();
        Assert.Equal(Enumerable.Range(1, seqs.Count).ToList(), seqs);
    }

    [Fact]
    public async Task Cancel_StopsHandler_KeepsCheckpoints_AndLeavesNoHalfWrittenFile()
    {
        var handler = new StepHandler("slow", new[] { "u0", "u1", "u2", "u3", "u4" }, delayMs: 120);
        await using var runner = new JobRunner(new FileJobStore(_dir), new IJobHandler[] { handler });

        var rec = runner.Submit("slow", "r2");
        await WaitUntil(() => runner.Get(rec.Id)!.CompletedUnits.Count >= 1);

        var cancelled = runner.Cancel(rec.Id)!;
        Assert.Equal(JobState.Cancelled, cancelled.State);

        // 给处理器收尾的时间，再确认状态没被「跑完了」覆盖
        await Task.Delay(300);
        var after = runner.Get(rec.Id)!;
        Assert.Equal(JobState.Cancelled, after.State);
        Assert.True(after.CompletedUnits.Count < 5);
        Assert.DoesNotContain(after.Events, e => e.Stage == "done");

        // 落盘文件必须是完整 JSON（原子替换写，不存在半写），且没有残留 .tmp
        var files = Directory.GetFiles(_dir, "*.json");
        Assert.Single(files);
        Assert.Empty(Directory.GetFiles(_dir, "*.tmp"));
        using var doc = JsonDocument.Parse(File.ReadAllText(files[0]));
        Assert.Equal("cancelled", doc.RootElement.GetProperty("state").GetString());
    }

    [Fact]
    public async Task CrashRecovery_ResumesFromCheckpoint_WithoutRerunningDoneUnits()
    {
        var first = new StepHandler("slow", new[] { "u0", "u1", "u2" }, delayMs: 20, hangAfterFirst: true);
        // 故意不 Dispose：runner1 代表被强杀的旧进程，之后不再写盘
        var runner1 = new JobRunner(new FileJobStore(_dir), new IJobHandler[] { first });
        var rec = runner1.Submit("slow", "r3");
        // 「强杀」只能发生在检查点落盘之后：以磁盘上的 CompletedUnits 为准，不看内存对象
        await WaitUntil(() => first.Ran.Count >= 1
            && new FileJobStore(_dir).TryGet(rec.Id)?.CompletedUnits.Contains("u0") == true);

        var second = new StepHandler("slow", new[] { "u0", "u1", "u2" }, delayMs: 10);
        await using var runner2 = new JobRunner(new FileJobStore(_dir), new IJobHandler[] { second });

        var done = await WaitTerminal(runner2, rec.Id);
        Assert.True(done.State == JobState.Done, $"state={done.State} err={done.Error}");
        Assert.Equal(new[] { "u1", "u2" }, second.Ran.ToArray()); // u0 命中检查点，不重跑
        Assert.Equal(new[] { "u0", "u1", "u2" }, done.CompletedUnits.ToArray());
    }

    [Fact]
    public async Task InterruptedJob_BecomesPaused_WhenAutoResumeOff_ThenManualResumeFinishes()
    {
        var store = new FileJobStore(_dir);
        store.Save(new JobRecord
        {
            Id = "seedjob1",
            Kind = "slow",
            Ref = "r4",
            State = JobState.Running,
            Stage = "work",
            Done = 1,
            Total = 3,
            CompletedUnits = { "u0" },
        });

        var handler = new StepHandler("slow", new[] { "u0", "u1", "u2" }, delayMs: 5);
        await using var runner = new JobRunner(store, new IJobHandler[] { handler }, new JobRunnerOptions { AutoResumeOnRecovery = false });

        Assert.Equal(JobState.Paused, runner.Get("seedjob1")!.State);
        await Task.Delay(150);
        Assert.Equal(JobState.Paused, runner.Get("seedjob1")!.State); // 不自动续跑

        runner.Resume("seedjob1");
        var done = await WaitTerminal(runner, "seedjob1");
        Assert.Equal(JobState.Done, done.State);
        Assert.Equal(new[] { "u1", "u2" }, handler.Ran.ToArray());
    }

    [Fact]
    public async Task UnknownKind_IsRejected_AndHandlerFailure_IsRecorded()
    {
        await using var runner = new JobRunner(new FileJobStore(_dir), new IJobHandler[]
        {
            new DelegateHandler("boom", (_, _) => throw new InvalidOperationException("炸了")),
        });

        Assert.Throws<ArgumentException>(() => runner.Submit("nope", "x"));

        var rec = runner.Submit("boom", "r5");
        var done = await WaitTerminal(runner, rec.Id);
        Assert.Equal(JobState.Failed, done.State);
        Assert.Contains("炸了", done.Error);
    }

    [Fact]
    public void FileJobStore_RejectsPathTraversalIds()
    {
        var store = new FileJobStore(_dir);
        Assert.Null(store.TryGet("../evil"));
        Assert.Null(store.TryGet("a/b"));
        Assert.Null(store.TryGet(""));
        Assert.Null(store.TryGet("UPPER"));
    }
}

/// <summary>作业系统 HTTP 面测试：提交 / 查询 / SSE（含心跳）/ 取消 / 继续 的错误码与帧格式。</summary>
public class JobsHttpTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "ap-jobs-http-" + Guid.NewGuid().ToString("N"));
    private readonly WebApplicationFactory<Program> _factory;

    public JobsHttpTests()
    {
        var jobs = new JobRunner(
            new FileJobStore(Path.Combine(_dir, "jobs")),
            new IJobHandler[]
            {
                new SlowHandler("fake_slow", units: 4, delayMs: 120),
                new SlowHandler("fake_very_slow", units: 1, delayMs: 700),
            },
            new JobRunnerOptions { HeartbeatInterval = TimeSpan.FromMilliseconds(100) });

        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("Security:RequireAuth", "false");
            b.UseSetting("Persistence:DataDir", _dir);
            b.ConfigureTestServices(s => s.AddSingleton(jobs));
        });
    }

    public void Dispose()
    {
        _factory.Dispose();
        try
        {
            if (Directory.Exists(_dir)) Directory.Delete(_dir, true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _ = ex.Message;
        }
    }

    private sealed class SlowHandler : IJobHandler
    {
        private readonly int _units;
        private readonly int _delayMs;

        public SlowHandler(string kind, int units, int delayMs)
        {
            Kind = kind;
            _units = units;
            _delayMs = delayMs;
        }

        public string Kind { get; }

        public async Task ExecuteAsync(JobContext ctx, CancellationToken ct)
        {
            for (var i = 0; i < _units; i++)
            {
                await Task.Delay(_delayMs, ct);
                ctx.Checkpoint("u" + i);
                ctx.ReportProgress("work", i + 1, _units, $"完成 u{i}");
            }
        }
    }

    private static async Task<JsonElement> Data(HttpResponseMessage resp)
    {
        var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        return doc.RootElement.TryGetProperty("data", out var data) ? data.Clone() : doc.RootElement.Clone();
    }

    [Fact]
    public async Task Submit_UnknownKind_Returns400()
    {
        var client = _factory.CreateClient();
        var resp = await client.PostAsJsonAsync("/v1/jobs", new { kind = "nope", @ref = "x" });
        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);

        var missingRef = await client.PostAsJsonAsync("/v1/jobs", new { kind = "fake_slow" });
        Assert.Equal(HttpStatusCode.BadRequest, missingRef.StatusCode);
    }

    [Fact]
    public async Task Submit_Then_Sse_StreamsProgress_AndEndsWithDone()
    {
        var client = _factory.CreateClient();
        var resp = await client.PostAsJsonAsync("/v1/jobs", new { kind = "fake_slow", @ref = "m1" });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        var id = (await Data(resp)).GetProperty("id").GetString()!;

        using var sse = await client.GetAsync($"/v1/jobs/{id}/events", HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal("text/event-stream", sse.Content.Headers.ContentType!.MediaType);
        var body = await sse.Content.ReadAsStringAsync();

        Assert.Contains("event: progress", body);
        Assert.Contains("event: done", body);
        Assert.Contains("\"state\":\"done\"", body);

        var state = (await Data(await client.GetAsync($"/v1/jobs/{id}"))).GetProperty("state").GetString();
        Assert.Equal("done", state);
    }

    [Fact]
    public async Task Sse_EmitsHeartbeat_WhenIdle()
    {
        var client = _factory.CreateClient();
        var resp = await client.PostAsJsonAsync("/v1/jobs", new { kind = "fake_very_slow", @ref = "m2" });
        var id = (await Data(resp)).GetProperty("id").GetString()!;

        using var sse = await client.GetAsync($"/v1/jobs/{id}/events", HttpCompletionOption.ResponseHeadersRead);
        var body = await sse.Content.ReadAsStringAsync();
        Assert.Contains(": keep-alive", body);
    }

    [Fact]
    public async Task Cancel_MidRun_TransitionsToCancelled_AndSecondCancelIs409()
    {
        var client = _factory.CreateClient();
        var resp = await client.PostAsJsonAsync("/v1/jobs", new { kind = "fake_slow", @ref = "m3" });
        var id = (await Data(resp)).GetProperty("id").GetString()!;

        await Task.Delay(150);
        var cancel = await client.PostAsync($"/v1/jobs/{id}/cancel", null);
        Assert.True(cancel.IsSuccessStatusCode);
        Assert.Equal("cancelled", (await Data(cancel)).GetProperty("state").GetString());

        await Task.Delay(300);
        var after = await Data(await client.GetAsync($"/v1/jobs/{id}"));
        Assert.Equal("cancelled", after.GetProperty("state").GetString());
        Assert.True(after.GetProperty("done").GetInt32() < after.GetProperty("total").GetInt32());

        var again = await client.PostAsync($"/v1/jobs/{id}/cancel", null);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }

    [Fact]
    public async Task Resume_OnlyForPaused_Otherwise409_AndUnknownJobIs404()
    {
        var client = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/v1/jobs/deadbeef")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/v1/jobs/deadbeef/events")).StatusCode);

        var resp = await client.PostAsJsonAsync("/v1/jobs", new { kind = "fake_very_slow", @ref = "m4" });
        var id = (await Data(resp)).GetProperty("id").GetString()!;
        var resume = await client.PostAsync($"/v1/jobs/{id}/resume", null);
        Assert.Equal(HttpStatusCode.Conflict, resume.StatusCode);
    }
}
