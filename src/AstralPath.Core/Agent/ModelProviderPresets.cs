namespace AstralPath.Core.Agent;

/// <summary>厂商预设（审计 §10）：OpenAI 兼容网关 + 模型清单 + 拿 Key 链接。</summary>
public sealed record ModelProviderPreset(
    string Id,
    string Name,
    string Base,
    IReadOnlyList<string> Models,
    string DefaultModel,
    string KeyHelpUrl);

/// <summary>
/// 多厂商模型预设：智谱 GLM / DeepSeek / Qwen / Moonshot / 自定义 OpenAI 兼容；默认仍是内置网关（mimo）。
/// 与 shared/model-presets.js 共用 eval/golden/model-presets.json 金样。
/// 密钥仍走 KeyEnvelope v2（AES-GCM 信封 + keyId）与「云调用显式同意」，默认不出网。
/// </summary>
public static class ModelProviderPresets
{
    public static readonly IReadOnlyList<ModelProviderPreset> All = new[]
    {
        new ModelProviderPreset("mimo", "小米 MiMo（默认）", "https://api.xiaomimimo.com/v1",
            new[] { "mimo-v2.6-pro", "mimo-v2.6-flash", "mimo-v2.6-pro-ultraspeed" }, "mimo-v2.6-pro", "https://xiaomimimo.com/"),
        new ModelProviderPreset("glm", "智谱 GLM", "https://open.bigmodel.cn/api/paas/v4",
            new[] { "glm-4-plus", "glm-4-air", "glm-4-flash" }, "glm-4-plus", "https://open.bigmodel.cn/usercenter/apikeys"),
        new ModelProviderPreset("deepseek", "DeepSeek", "https://api.deepseek.com/v1",
            new[] { "deepseek-chat", "deepseek-reasoner" }, "deepseek-chat", "https://platform.deepseek.com/api_keys"),
        new ModelProviderPreset("qwen", "通义千问 Qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1",
            new[] { "qwen-plus", "qwen-turbo", "qwen-max" }, "qwen-plus", "https://bailian.console.aliyun.com/"),
        new ModelProviderPreset("moonshot", "Moonshot Kimi", "https://api.moonshot.cn/v1",
            new[] { "moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k" }, "moonshot-v1-8k", "https://platform.moonshot.cn/console/api-keys"),
        new ModelProviderPreset("custom", "自定义 OpenAI 兼容", "", Array.Empty<string>(), "", "")
    };

    public static ModelProviderPreset? ById(string? id)
        => All.FirstOrDefault(p => string.Equals(p.Id, id, StringComparison.Ordinal));

    public static string MatchByBase(string? baseUrl)
    {
        var b = (baseUrl ?? "").Trim().TrimEnd('/').ToLowerInvariant();
        if (b.Length == 0) return "custom";
        foreach (var p in All)
        {
            if (p.Base.Length > 0 && p.Base.TrimEnd('/').ToLowerInvariant() == b) return p.Id;
        }
        return "custom";
    }

    /// <summary>所有内置厂商的网关与拿 Key 链接都必须是 https。</summary>
    public static bool AllHttps()
        => All.All(p => p.Id == "custom" || (p.Base.StartsWith("https://", StringComparison.Ordinal) && p.KeyHelpUrl.StartsWith("https://", StringComparison.Ordinal)));
}
