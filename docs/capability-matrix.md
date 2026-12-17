# 四端能力矩阵

> 单一事实源：本表与 `src/AstralPath.Mcp` 的 `capabilities` 工具输出同口径（`docs/capability-matrix.md` ↔ `McpToolHandler.Capabilities`）。
> 门禁：`python scripts/verify_capability_matrix.py`（登记在 `scripts/verify_all.ps1`）。
> 更新约定：改能力状态必须同时改本表与校验脚本里的证据路径；不允许只改一边，也不允许写没有代码证据的「✓」。

| 能力 | Web | Windows 单体 | Android（WebView 壳） | HarmonyOS |
|---|---|---|---|---|
| 离线主流程（无网可用） | ✓ | ✓ | ✓ | ✓ |
| 本地 OCR | ✓ | ✓ | ✓ | ✓ |
| 实时拍照 | ✓ | — | ✓ | ✓ |
| 云端 AI（可选，需显式同意） | ✓ | ✓ | ✓ | ✓ |
| 联网检索（可选，默认关） | ✓ | ✓ | ✓ | — |
| 本地 MCP（stdio） | — | ✓ | — | — |
| 应用内更新 | 检查+跳转 | 下载+校验+安装 | 检查+跳转 | 检查+跳转 |
| 数据导出/导入 | ✓ | ✓ | ✓ | 部分 |

## 口径说明

- **Web**：`deploy/monolith-web/index.html` 自包含单文件（及 `scripts/sync-monolith-html.ps1` 同步的镜像）。
- **Windows 单体**：`src/AstralPath.Monolith`（单体版，同目录 `Resources/index.html`）；`src/AstralPath.Desktop` 为同页桌面壳，能力一致。
- **Android（WebView 壳）**：`src/AstralPath.Native`（`assets/www/index.html` + 内置 tesseract 引擎 + CAMERA 权限桥）。原生安卓 App `src/AstralPath.NativeApp` 是并行实现，能力以它自己的 README 为准，不并入本表。
- **HarmonyOS**：`src/AstralPath.Harmony`（ArkTS 原生实现，`OcrService.ets` / `AiService.ets` / `cameraPicker`）。
- **实时拍照**：Windows 壳未接 WebView2 权限桥（无 `PermissionRequested` 处理），标 —，不要写成 ✓。
- **本地 MCP**：仅桌面壳宿主 `--mcp` stdio 进程（`src/AstralPath.Mcp`，只读写 stdin/stdout，不监听端口、不出网）；Web / Android / HarmonyOS 不宿主 MCP。
- **联网检索**：HarmonyOS 端目前只有知识库内检索（`AgentPage.ets` 的 `kb.search`），无公网检索，标 —。
- **数据导出/导入**：HarmonyOS 仅图谱三元组导出（`GraphPage.ets`「图谱导出」），完整账户导出/导入为「部分」。
- **云端 AI / 联网检索**：可选增强，默认关，需在账户页显式同意后才出网；危机词与禁用词任何端都不出设备。

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-18 | 建立四端能力矩阵与校验脚本；Windows 端新增本地 MCP（stdio，10 工具，无 `set_cleared`）。 |
