using System.Text.Json;
using AstralPath.Api.Jobs;
using AstralPath.Contracts;
using AstralPath.Core.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace AstralPath.Api.Controllers;

/// <summary>
/// 作业系统 HTTP 面（S1）：提交 / 查询 / SSE 进度 / 取消 / 继续。
/// 不做任何业务计算——状态机、检查点、恢复全在 <see cref="JobRunner"/>，
/// 这里只做参数校验、错误形状和 SSE 帧格式。
/// </summary>
[ApiController]
public sealed class JobsController : ControllerBase
{
    private static readonly JsonSerializerOptions SseJson = new(JsonSerializerDefaults.Web);
    private readonly JobRunner _jobs;

    public JobsController(JobRunner jobs)
    {
        _jobs = jobs;
    }

    [HttpPost("/v1/jobs")]
    public IResult Submit([FromBody] JobSubmitRequest? request)
    {
        if (request is null)
            return HttpResults.Fail(400, ErrorCodes.ValidationError, "请求体必须是合法的 JSON 对象");

        var kind = (request.Kind ?? "").Trim();
        if (kind.Length == 0)
            return HttpResults.Fail(400, ErrorCodes.ValidationError, "kind 必填");
        if (!_jobs.Supports(kind))
            return HttpResults.Fail(400, ErrorCodes.ValidationError, $"未知作业类型：{kind}", new { available = _jobs.Kinds });

        var jobRef = (request.Ref ?? "").Trim();
        if (jobRef.Length == 0)
            return HttpResults.Fail(400, ErrorCodes.ValidationError, "ref 必填");

        var rec = _jobs.Submit(kind, jobRef);
        return HttpResults.Created(JobDto.From(rec));
    }

    [HttpGet("/v1/jobs/{id}")]
    public IResult Get(string id)
    {
        var rec = _jobs.Get(id);
        if (rec is null)
            return HttpResults.Fail(404, ErrorCodes.ResourceNotFound, "作业不存在");
        return HttpResults.Success(JobDto.From(rec));
    }

    [HttpPost("/v1/jobs/{id}/cancel")]
    public IResult Cancel(string id)
    {
        var rec = _jobs.Get(id);
        if (rec is null)
            return HttpResults.Fail(404, ErrorCodes.ResourceNotFound, "作业不存在");
        if (JobRunner.IsTerminal(rec.State))
            return HttpResults.Fail(409, ErrorCodes.StateConflict, $"作业已结束（{rec.State}），无法取消");
        var after = _jobs.Cancel(id)!;
        return HttpResults.Success(JobDto.From(after));
    }

    [HttpPost("/v1/jobs/{id}/resume")]
    public IResult Resume(string id)
    {
        var rec = _jobs.Get(id);
        if (rec is null)
            return HttpResults.Fail(404, ErrorCodes.ResourceNotFound, "作业不存在");
        if (rec.State != JobState.Paused)
            return HttpResults.Fail(409, ErrorCodes.StateConflict, $"只有暂停中的作业可以继续（当前 {rec.State}）");
        var after = _jobs.Resume(id)!;
        return HttpResults.Success(JobDto.From(after));
    }

    /// <summary>
    /// SSE 进度流：按 seq 增量推送 <c>event: progress</c>；无新事件时按心跳间隔发 <c>: keep-alive</c> 注释行；
    /// 终态且事件发完后发 <c>event: done</c> 并收尾（客户端读到 done 即可关连接）。
    /// </summary>
    [HttpGet("/v1/jobs/{id}/events")]
    public async Task Events(string id)
    {
        var rec = _jobs.Get(id);
        if (rec is null)
        {
            Response.StatusCode = 404;
            await Response.WriteAsJsonAsync(new ApiFailure(
                null, new ApiError(ErrorCodes.ResourceNotFound, "作业不存在", new { }), Guid.NewGuid().ToString("N")));
            return;
        }

        Response.StatusCode = 200;
        Response.ContentType = "text/event-stream; charset=utf-8";
        Response.Headers.CacheControl = "no-cache";
        Response.Headers["X-Accel-Buffering"] = "no";

        var ct = HttpContext.RequestAborted;
        var heartbeat = _jobs.Options.HeartbeatInterval;
        var sent = 0;
        try
        {
            await Response.Body.FlushAsync(ct);
            while (!ct.IsCancellationRequested)
            {
                var (events, _) = _jobs.Snapshot(id, sent);
                foreach (var ev in events)
                {
                    sent = Math.Max(sent, ev.Seq);
                    var data = JsonSerializer.Serialize(new
                    {
                        seq = ev.Seq,
                        stage = ev.Stage,
                        done = ev.Done,
                        total = ev.Total,
                        message = ev.Message,
                        at = ev.At,
                    }, SseJson);
                    await WriteSse("progress", data, ct);
                }

                var (more, state) = _jobs.Snapshot(id, sent);
                if (JobRunner.IsTerminal(state) && more.Count == 0)
                {
                    await WriteSse("done", JsonSerializer.Serialize(new { state = state.ToString().ToLowerInvariant() }, SseJson), ct);
                    break;
                }

                var changed = await _jobs.WaitForChangeAsync(id, sent, heartbeat, ct);
                if (!changed)
                {
                    if (ct.IsCancellationRequested) break;
                    await Response.WriteAsync(": keep-alive\n\n", ct);
                    await Response.Body.FlushAsync(ct);
                }
            }
        }
        catch (OperationCanceledException ex)
        {
            // 客户端断开/关闭页面：正常收尾，不记故障
            Diag.Recover(ex, "SSE 客户端断开");
        }
    }

    private async Task WriteSse(string evt, string data, CancellationToken ct)
    {
        await Response.WriteAsync($"event: {evt}\ndata: {data}\n\n", ct);
        await Response.Body.FlushAsync(ct);
    }
}
