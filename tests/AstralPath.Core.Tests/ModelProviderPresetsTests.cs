using System.Text.Json;
using AstralPath.Core.Agent;
using Xunit;

namespace AstralPath.Core.Tests;

/// <summary>
/// 多厂商模型预设（审计 §10）。与 scripts/model_presets_runner.js 共用
/// eval/golden/model-presets.json；默认仍是内置网关，内置厂商全部 https。
/// </summary>
public class ModelProviderPresetsTests
{
    private static JsonDocument Load()
    {
        var env = Environment.GetEnvironmentVariable("ASTRALPATH_GOLDEN_DIR");
        var dir = !string.IsNullOrWhiteSpace(env) && Directory.Exists(env) ? env : FindGoldenDir();
        return JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "model-presets.json")));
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

    [Fact]
    public void Golden_ModelPresets_Match()
    {
        using var doc = Load();
        var golden = doc.RootElement.GetProperty("presets").EnumerateArray().ToList();
        Assert.Equal(golden.Count, ModelProviderPresets.All.Count);
        for (var i = 0; i < golden.Count; i++)
        {
            var g = golden[i];
            var a = ModelProviderPresets.All[i];
            Assert.Equal(g.GetProperty("id").GetString(), a.Id);
            Assert.Equal(g.GetProperty("name").GetString(), a.Name);
            Assert.Equal(g.GetProperty("base").GetString(), a.Base);
            Assert.Equal(g.GetProperty("models").EnumerateArray().Select(x => x.GetString()!).ToList(), a.Models);
            Assert.Equal(g.GetProperty("defaultModel").GetString(), a.DefaultModel);
            Assert.Equal(g.GetProperty("keyHelpUrl").GetString(), a.KeyHelpUrl);
        }
    }

    [Fact]
    public void Presets_DefaultGateway_IsMimo_AndHttpsOnly()
    {
        Assert.Equal("mimo", ModelProviderPresets.All[0].Id);
        Assert.True(ModelProviderPresets.AllHttps());
        Assert.Equal("deepseek-chat", ModelProviderPresets.ById("deepseek")!.DefaultModel);
        Assert.Null(ModelProviderPresets.ById("nope"));
        Assert.Equal("deepseek", ModelProviderPresets.MatchByBase("https://api.deepseek.com/v1/"));
        Assert.Equal("custom", ModelProviderPresets.MatchByBase("https://example.com/v1"));
        Assert.Equal("custom", ModelProviderPresets.MatchByBase(""));
    }

    [Fact]
    public void KeyEnvelope_V2_IsCurrent()
    {
        // 审计 §10：密钥仍走 KeyEnvelope v2（AES-GCM 信封 + keyId 指纹）
        Assert.Equal(2, KeyEnvelopeCrypto.CurrentVersion);
        var dek = new byte[32];
        var env = KeyEnvelopeCrypto.Seal("sk-test", dek, "https://api.deepseek.com/v1", "deepseek-chat");
        Assert.Equal(2, env.Version);
        Assert.NotNull(env.KeyId);
        Assert.Equal("sk-test", KeyEnvelopeCrypto.Open(env, dek));
    }
}
