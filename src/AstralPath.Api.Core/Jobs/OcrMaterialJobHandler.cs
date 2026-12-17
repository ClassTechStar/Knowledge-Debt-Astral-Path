using System.Text.Json;
using AstralPath.Infrastructure;

namespace AstralPath.Api.Jobs;

/// <summary>
/// 「ocr_material」作业：对已上传资料跑 OCR 管线。
/// 取消链：POST /v1/jobs/{id}/cancel → JobRunner CTS → <see cref="MaterialPipeline.RunOcrAsync"/>(ct) → 子进程被终止。
/// 断点：OCR 管线返回整份文件的识别结果（没有逐页回调），所以检查点粒度是「整份 OCR」——
/// 续跑命中检查点时不重复调用 OCR（verify_jobs.py 的「杀进程后恢复」验证的就是这条）。
/// </summary>
public sealed class OcrMaterialJobHandler : IJobHandler
{
    public const string JobKind = "ocr_material";
    private const string UnitOcr = "ocr";

    public string Kind => JobKind;

    public async Task ExecuteAsync(JobContext ctx, CancellationToken ct)
    {
        var material = MaterialRegistry.GetMaterial(ctx.Ref)
            ?? throw new InvalidOperationException($"资料不存在：{ctx.Ref}");

        if (ctx.IsUnitDone(UnitOcr))
        {
            ctx.ReportProgress("ocr", 1, 1, "OCR 已完成（检查点命中，跳过重跑）");
            return;
        }

        ctx.ReportProgress("ocr", 0, 1, $"开始识别：{material.Name}");
        var payload = await MaterialPipeline.RunOcrAsync(material.Path, material.OcrMode ?? "standard", ct).ConfigureAwait(false);
        if (payload.ValueKind != JsonValueKind.Object
            || !payload.TryGetProperty("ok", out var ok)
            || ok.ValueKind != JsonValueKind.True)
        {
            var msg = payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty("error", out var err)
                ? err.ToString()
                : "";
            throw new InvalidOperationException(string.IsNullOrWhiteSpace(msg) ? "OCR 管线返回 ok=false" : msg);
        }

        ctx.Checkpoint(UnitOcr, "ocr-ok");
        ctx.ReportProgress("ocr", 1, 1, "识别完成");
    }
}
