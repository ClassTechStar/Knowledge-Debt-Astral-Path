using System.Text;
using System.Text.Json;
using AstralPath.Core.Diagnostics;

namespace AstralPath.Api.Jobs;

/// <summary>作业存储契约：JobRunner 只依赖它，测试可换内存实现。</summary>
public interface IJobStore
{
    void Save(JobRecord record);
    JobRecord? TryGet(string id);
    IReadOnlyList<JobRecord> List();
}

/// <summary>
/// 文件作业库：每个作业一个 <c>{id}.json</c>，写盘走「临时文件 + 原子替换」。
/// 为什么不用 SQLite：Api.Core 没有 SQLite 依赖（Persistence 层是 Postgres/内存双模式），
/// 作业量是「几十个长任务」级，单文件原子替换足够，且崩在写一半只会留下旧的完整文件，
/// 不会出现半写 JSON（verify_jobs.py 的「取消后无半写文件」检查的就是这条）。
/// </summary>
public sealed class FileJobStore : IJobStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }, // 落盘用状态名（"cancelled"）而不是数字，便于排障与门禁断言
    };
    private readonly string _dir;
    private readonly object _gate = new();

    public FileJobStore(string directory)
    {
        _dir = directory;
        Directory.CreateDirectory(_dir);
    }

    public string DirectoryPath => _dir;

    public void Save(JobRecord record)
    {
        lock (_gate)
        {
            var path = PathFor(record.Id);
            if (path is null) return;
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(record, Json), new UTF8Encoding(false));
            MoveWithRetry(tmp, path);
        }
    }

    /// <summary>
    /// Windows 上「目标文件正被读」（快照 / 索引 / 杀毒）会让 File.Move 抛 UnauthorizedAccessException；
    /// 这是瞬时占用不是真冲突，短暂退避重试即可，不能让它把一次正常的进度落盘变成作业失败。
    /// </summary>
    private static void MoveWithRetry(string tmp, string path)
    {
        const int maxAttempts = 5;
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                File.Move(tmp, path, overwrite: true);
                return;
            }
            catch (Exception ex) when (attempt < maxAttempts && ex is IOException or UnauthorizedAccessException)
            {
                Thread.Sleep(20 * attempt);
            }
        }
    }

    public JobRecord? TryGet(string id)
    {
        var path = PathFor(id);
        if (path is null || !File.Exists(path)) return null;
        return Read(path);
    }

    public IReadOnlyList<JobRecord> List()
    {
        var result = new List<JobRecord>();
        if (!Directory.Exists(_dir)) return result;
        foreach (var file in Directory.EnumerateFiles(_dir, "*.json"))
        {
            var rec = Read(file);
            if (rec is not null) result.Add(rec);
        }
        return result;
    }

    private static JobRecord? Read(string path)
    {
        try
        {
            return JsonSerializer.Deserialize<JobRecord>(File.ReadAllText(path), Json);
        }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException)
        {
            // 单条记录损坏不该让整个作业列表/启动恢复崩掉：记一笔然后跳过
            Diag.Recover(ex, $"作业记录读取失败，已跳过：{Path.GetFileName(path)}");
            return null;
        }
    }

    /// <summary>只接受 [a-f0-9-] 的 id：路由里的 id 来自外部，必须挡掉路径穿越（../）。</summary>
    private string? PathFor(string? id)
    {
        if (string.IsNullOrEmpty(id) || id.Length > 64) return null;
        foreach (var ch in id)
        {
            var ok = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-';
            if (!ok) return null;
        }
        return Path.Combine(_dir, id + ".json");
    }
}
