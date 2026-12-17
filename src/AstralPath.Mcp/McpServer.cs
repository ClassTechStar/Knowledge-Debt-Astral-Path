using System.Text.Json;
using System.Text.Json.Nodes;

namespace AstralPath.Mcp;

/// <summary>
/// 本地 MCP 服务器（stdio，JSON-RPC 2.0，换行分隔）。
/// 只做协议编解码与分发：initialize / ping / tools/list / tools/call；
/// 工具实现全部在 McpToolHandler（纯 Core 调用），不监听 TCP、不出网。
/// </summary>
public sealed class McpServer
{
    public const string ServerName = "astralpath-local";
    public const string DefaultProtocolVersion = "2025-06-18";

    private readonly McpToolHandler _handler;
    private readonly string _serverVersion;

    public McpServer(McpToolHandler handler, string? serverVersion = null)
    {
        _handler = handler;
        _serverVersion = serverVersion
                          ?? typeof(McpServer).Assembly.GetName().Version?.ToString(3)
                          ?? "2.7.0";
    }

    public async Task<string?> HandleLineAsync(string line)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(line);
        }
        catch (JsonException)
        {
            return ErrorResponse(null, -32700, "Parse error");
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return ErrorResponse(null, -32600, "Invalid Request");

            var hasId = root.TryGetProperty("id", out var idEl);
            var method = root.TryGetProperty("method", out var mEl) && mEl.ValueKind == JsonValueKind.String
                ? mEl.GetString()
                : null;
            if (method is null) return null; // 客户端响应/无 method 的消息：忽略

            JsonElement? id = hasId ? idEl.Clone() : null;
            var isNotification = !hasId;

            switch (method)
            {
                case "initialize":
                    return isNotification ? null : ResultResponse(id, InitializeResult(root));
                case "notifications/initialized":
                    return null;
                case "ping":
                    return isNotification ? null : ResultResponse(id, new { });
                case "tools/list":
                    return isNotification ? null : ResultResponse(id, new { tools = McpToolCatalog.All.Select(ToWire) });
                case "tools/call":
                    return isNotification ? null : await HandleToolCallAsync(id, root);
                default:
                    return isNotification ? null : ErrorResponse(id, -32601, $"Method not found: {method}");
            }
        }
    }

    private async Task<string> HandleToolCallAsync(JsonElement? id, JsonElement root)
    {
        if (!root.TryGetProperty("params", out var p) || p.ValueKind != JsonValueKind.Object ||
            !p.TryGetProperty("name", out var nameEl) || nameEl.ValueKind != JsonValueKind.String)
            return ErrorResponse(id, -32602, "Invalid params: params.name is required");

        var name = nameEl.GetString() ?? "";
        JsonElement? args = null;
        if (p.TryGetProperty("arguments", out var aEl) && aEl.ValueKind != JsonValueKind.Null)
        {
            if (aEl.ValueKind != JsonValueKind.Object) return ErrorResponse(id, -32602, "Invalid params: arguments must be an object");
            args = aEl.Clone();
        }

        var result = await _handler.InvokeAsync(name, args);
        return ResultResponse(id, new
        {
            content = new[] { new { type = "text", text = result.Text } },
            isError = result.IsError,
        });
    }

    private object InitializeResult(JsonElement root)
    {
        var version = DefaultProtocolVersion;
        if (root.TryGetProperty("params", out var p) && p.ValueKind == JsonValueKind.Object &&
            p.TryGetProperty("protocolVersion", out var v) && v.ValueKind == JsonValueKind.String &&
            !string.IsNullOrWhiteSpace(v.GetString()))
            version = v.GetString()!;

        return new
        {
            protocolVersion = version,
            capabilities = new { tools = new { listChanged = false } },
            serverInfo = new { name = ServerName, version = _serverVersion },
            instructions = "知债：星穹学途 本地 MCP：只读工具直接调用；变更工具（build_plan / record_attempt）需在 App「连接 AI 客户端」页生成 consent_token。set_cleared 不存在，分数与销账只能由确定性公式计算。",
        };
    }

    private static object ToWire(McpToolDefinition t) => new
    {
        name = t.Name,
        description = t.Description,
        inputSchema = JsonSerializer.Deserialize<JsonElement>(t.InputSchema),
        annotations = new
        {
            readOnlyHint = t.ReadOnly,
            destructiveHint = false,
            idempotentHint = t.Idempotent,
            openWorldHint = false,
        },
    };

    private static string ResultResponse(JsonElement? id, object result)
    {
        var node = new JsonObject
        {
            ["jsonrpc"] = "2.0",
            ["id"] = id.HasValue ? JsonNode.Parse(id.Value.GetRawText()) : null,
            ["result"] = JsonSerializer.SerializeToNode(result, McpJson.ProtocolOptions),
        };
        return node.ToJsonString(McpJson.ProtocolOptions);
    }

    private static string ErrorResponse(JsonElement? id, int code, string message)
    {
        var node = new JsonObject
        {
            ["jsonrpc"] = "2.0",
            ["id"] = id.HasValue ? JsonNode.Parse(id.Value.GetRawText()) : null,
            ["error"] = new JsonObject { ["code"] = code, ["message"] = message },
        };
        return node.ToJsonString(McpJson.ProtocolOptions);
    }
}
