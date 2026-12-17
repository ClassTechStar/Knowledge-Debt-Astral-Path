using System.Text;

namespace AstralPath.Mcp;

/// <summary>
/// stdio 宿主循环：由桌面壳（AstralPath.Monolith / AstralPath.Desktop）以 --mcp 启动。
/// 只读写 stdin/stdout（UTF-8，无 BOM），诊断信息写 stderr；不监听端口、不出网。
/// </summary>
public static class McpStdioHost
{
    public static int Run(McpPaths? paths = null)
    {
        var p = paths ?? McpPaths.Default();
        var server = new McpServer(new McpToolHandler(p));
        var utf8 = new UTF8Encoding(false);
        using var input = new StreamReader(Console.OpenStandardInput(), utf8);
        using var output = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true };
        return RunAsync(server, input, output).GetAwaiter().GetResult();
    }

    public static async Task<int> RunAsync(McpServer server, TextReader input, TextWriter output)
    {
        string? line;
        while ((line = await input.ReadLineAsync()) is not null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            string? response;
            try
            {
                response = await server.HandleLineAsync(line);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("[astralpath-mcp] " + ex.Message);
                continue;
            }
            if (response is null) continue;
            await output.WriteLineAsync(response);
            await output.FlushAsync();
        }
        return 0;
    }
}
