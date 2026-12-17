using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace AstralPath.Mcp;

/// <summary>
/// 变更类工具（mutating）的同意门槛：用户在 App「连接 AI 客户端」页生成一次性令牌，
/// 令牌明文只在生成时展示一次，本地只保存 SHA-256 哈希；吊销写 revoked_at，立即生效。
/// 与密钥信封 v2 的吊销语义一致（本地文件、可导出、随数据删除）。
/// </summary>
public sealed class McpConsentToken
{
    public string Id { get; set; } = "";
    public string Hash { get; set; } = "";
    public string Scope { get; set; } = "mutating";
    public string CreatedAt { get; set; } = "";
    public string? RevokedAt { get; set; }
}

public sealed class McpConsentFile
{
    public List<McpConsentToken> Tokens { get; set; } = new();
}

public enum ConsentOutcome
{
    Ok,
    Missing,
    Invalid,
    Revoked,
    ScopeMismatch,
}

public sealed record ConsentCheck(ConsentOutcome Outcome, string? TokenId = null)
{
    public bool Allowed => Outcome == ConsentOutcome.Ok;
}

public sealed class McpConsentStore
{
    private readonly string _path;
    private readonly object _gate = new();

    public McpConsentStore(string path)
    {
        _path = path;
    }

    public static string HashToken(string token)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

    public static string GenerateToken()
        => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .Replace('+', '-').Replace('/', '_').TrimEnd('=');

    /// <summary>生成新令牌并写入同意文件，返回明文（仅此一次可见）。</summary>
    public string Issue(string scope = "mutating")
    {
        lock (_gate)
        {
            var file = Load();
            var token = GenerateToken();
            file.Tokens.Add(new McpConsentToken
            {
                Id = "ct-" + Guid.NewGuid().ToString("N")[..8],
                Hash = HashToken(token),
                Scope = scope,
                CreatedAt = DateTime.UtcNow.ToString("o"),
            });
            Save(file);
            return token;
        }
    }

    /// <summary>按令牌明文或令牌 ID 吊销；已吊销/不存在返回 false。</summary>
    public bool Revoke(string tokenOrId)
    {
        lock (_gate)
        {
            var file = Load();
            var hash = HashToken(tokenOrId);
            var hit = file.Tokens.FirstOrDefault(t => t.Id == tokenOrId || t.Hash == hash);
            if (hit is null || hit.RevokedAt is not null) return false;
            hit.RevokedAt = DateTime.UtcNow.ToString("o");
            Save(file);
            return true;
        }
    }

    public ConsentCheck Check(string? token, string requiredScope = "mutating")
    {
        if (string.IsNullOrWhiteSpace(token)) return new ConsentCheck(ConsentOutcome.Missing);
        var file = Load();
        var hash = HashToken(token!);
        var hit = file.Tokens.FirstOrDefault(t => t.Hash == hash);
        if (hit is null) return new ConsentCheck(ConsentOutcome.Invalid);
        if (hit.RevokedAt is not null) return new ConsentCheck(ConsentOutcome.Revoked, hit.Id);
        if (!string.Equals(hit.Scope, requiredScope, StringComparison.Ordinal))
            return new ConsentCheck(ConsentOutcome.ScopeMismatch, hit.Id);
        return new ConsentCheck(ConsentOutcome.Ok, hit.Id);
    }

    private McpConsentFile Load()
    {
        if (!File.Exists(_path)) return new McpConsentFile();
        try
        {
            return JsonSerializer.Deserialize<McpConsentFile>(File.ReadAllText(_path), McpJson.Options)
                   ?? new McpConsentFile();
        }
        catch (JsonException)
        {
            return new McpConsentFile();
        }
    }

    private void Save(McpConsentFile file)
    {
        var dir = Path.GetDirectoryName(_path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var tmp = _path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(file, McpJson.Options));
        File.Move(tmp, _path, overwrite: true);
    }
}

/// <summary>本地审计日志：每次工具调用追加一行 JSON（工具名、时间、是否 consent、结果）。</summary>
public sealed class McpAuditLog
{
    private readonly string _path;
    private readonly object _gate = new();

    public McpAuditLog(string path)
    {
        _path = path;
    }

    public void Write(string tool, bool readOnly, string consent, string outcome, string? error = null)
    {
        var line = JsonSerializer.Serialize(new
        {
            ts = DateTime.UtcNow.ToString("o"),
            tool,
            read_only = readOnly,
            consent,
            outcome,
            error,
        }, McpJson.Options);
        lock (_gate)
        {
            var dir = Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.AppendAllText(_path, line + "\n", new UTF8Encoding(false));
        }
    }
}
