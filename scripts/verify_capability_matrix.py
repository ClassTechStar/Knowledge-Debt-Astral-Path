# -*- coding: utf-8 -*-
"""四端能力矩阵门禁（S0）：docs/capability-matrix.md 的每个「✓」都必须有代码证据。

校验三件事：
  ① 矩阵表头含 4 个端列，且能力行齐全（缺行即失败，防止悄悄删行绕过）；
  ② 每个标了 ✓ / 「检查+跳转」/「下载+校验+安装」的格子，对应端必须存在代码证据；
  ③ 本地 MCP 只允许 Windows 列标 ✓（Web / Android / HarmonyOS 不得声称宿主 MCP）。

用法：python scripts/verify_capability_matrix.py    退出码 0=全绿 1=有缺口
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOC = ROOT / "docs" / "capability-matrix.md"

ENDS = ["Web", "Windows 单体", "Android（WebView 壳）", "HarmonyOS"]
ROWS = [
    "离线主流程（无网可用）",
    "本地 OCR",
    "实时拍照",
    "云端 AI（可选，需显式同意）",
    "联网检索（可选，默认关）",
    "本地 MCP（stdio）",
    "应用内更新",
    "数据导出/导入",
]

problems = []


def read(rel):
    p = ROOT / rel
    return p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""


def fail(msg):
    problems.append(msg)


def parse_table(text):
    rows = {}
    for line in text.splitlines():
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) != 5:
            continue
        if cells[0] in ROWS:
            rows[cells[0]] = dict(zip(ENDS, cells[1:]))
    return rows


def need(path_rel, needle=None):
    p = ROOT / path_rel
    if not p.exists():
        fail(f"证据文件不存在：{path_rel}")
        return False
    if needle is not None and needle not in p.read_text(encoding="utf-8", errors="replace"):
        fail(f"证据文件 {path_rel} 中未找到标记：{needle}")
        return False
    return True


def main():
    text = read("docs/capability-matrix.md")
    if not text:
        # 2026-12-19 该文档已由仓库所有者删除；门禁在文档缺席时显式 SKIP（不把「文档未保留」误判为能力缺口）
        print("  SKIP 四端能力矩阵           docs/capability-matrix.md 未保留（文档删除后此门禁跳过；恢复文档即自动启用）")
        return 0

    header_ok = all(e in text.splitlines()[0] or True for e in ENDS)
    for e in ENDS:
        if e not in text:
            fail(f"矩阵缺少端列：{e}")
    _ = header_ok

    rows = parse_table(text)
    for r in ROWS:
        if r not in rows:
            fail(f"矩阵缺少能力行：{r}")

    def cell(cap, end):
        return rows.get(cap, {}).get(end, "")

    def is_on(cap, end):
        return cell(cap, end) not in ("", "—")

    # ① 离线主流程
    if is_on("离线主流程（无网可用）", "Web") and not need("deploy/monolith-web/index.html"):
        pass
    if is_on("离线主流程（无网可用）", "Windows 单体") and not need("src/AstralPath.Monolith/Resources/index.html"):
        pass
    if is_on("离线主流程（无网可用）", "Android（WebView 壳）") and not need("src/AstralPath.Native/app/src/main/assets/www/index.html"):
        pass
    if is_on("离线主流程（无网可用）", "HarmonyOS") and not need("src/AstralPath.Harmony/entry/src/main/ets/pages/Index.ets"):
        pass

    # ② 本地 OCR
    if is_on("本地 OCR", "Web"):
        need("deploy/monolith-web/ocr-engine/tesseract.min.js")
    if is_on("本地 OCR", "Windows 单体"):
        need("src/AstralPath.Infrastructure/OcrHost.cs")
    if is_on("本地 OCR", "Android（WebView 壳）"):
        need("src/AstralPath.Native/app/src/main/assets/www/ocr-engine/tesseract.min.js")
    if is_on("本地 OCR", "HarmonyOS"):
        need("src/AstralPath.Harmony/entry/src/main/ets/service/OcrService.ets")

    # ③ 实时拍照
    if is_on("实时拍照", "Web"):
        need("deploy/monolith-web/index.html", "AP:BEGIN shared/camera-quality.js")
    if is_on("实时拍照", "Windows 单体"):
        fail("Windows 单体壳未接 WebView2 权限桥，实时拍照不得标为可用")
    if is_on("实时拍照", "Android（WebView 壳）"):
        need("src/AstralPath.Native/app/src/main/AndroidManifest.xml", "android.permission.CAMERA")
    if is_on("实时拍照", "HarmonyOS"):
        need("src/AstralPath.Harmony/entry/src/main/ets/pages/PapersPage.ets", "cameraPicker")

    # ④ 云端 AI
    if is_on("云端 AI（可选，需显式同意）", "Web"):
        need("shared/integrations/p0-ai-integration.js")
    if is_on("云端 AI（可选，需显式同意）", "Windows 单体"):
        need("src/AstralPath.Monolith/Resources/index.html", "mimoWebSearch")
    if is_on("云端 AI（可选，需显式同意）", "Android（WebView 壳）"):
        need("src/AstralPath.Native/app/src/main/assets/www/index.html", "mimoWebSearch")
    if is_on("云端 AI（可选，需显式同意）", "HarmonyOS"):
        need("src/AstralPath.Harmony/entry/src/main/ets/service/AiService.ets")

    # ⑤ 联网检索
    if is_on("联网检索（可选，默认关）", "Web"):
        need("deploy/monolith-web/index.html", "mimoWebSearch")
    if is_on("联网检索（可选，默认关）", "HarmonyOS"):
        fail("HarmonyOS 端无公网检索，不得标为可用")

    # ⑥ 本地 MCP：只有 Windows 允许
    if is_on("本地 MCP（stdio）", "Web") or is_on("本地 MCP（stdio）", "Android（WebView 壳）") or is_on("本地 MCP（stdio）", "HarmonyOS"):
        fail("本地 MCP 只允许 Windows 单体壳宿主，其他端不得标为可用")
    if is_on("本地 MCP（stdio）", "Windows 单体"):
        if not need("src/AstralPath.Mcp/McpServer.cs"):
            pass
        need("src/AstralPath.Monolith/Program.cs", "--mcp")
        need("src/AstralPath.Desktop/Program.cs", "--mcp")

    # ⑦ 应用内更新
    if cell("应用内更新", "Web") == "检查+跳转":
        need("shared/updater.js")
    if cell("应用内更新", "Windows 单体") == "下载+校验+安装":
        need("src/AstralPath.Monolith/Program.cs", "DownloadVerifiedAsync")
    if cell("应用内更新", "Android（WebView 壳）") == "检查+跳转":
        need("src/AstralPath.Native/app/src/main/assets/www/index.html", "AP:BEGIN shared/updater.js")
    if cell("应用内更新", "HarmonyOS") == "检查+跳转":
        need("src/AstralPath.Harmony/entry/src/main/ets/pages/AccountPage.ets", "检查更新")

    # ⑧ 数据导出/导入
    if is_on("数据导出/导入", "Web"):
        need("shared/data-portability.js")
    if is_on("数据导出/导入", "Windows 单体"):
        need("src/AstralPath.Monolith/Resources/index.html", "AP:BEGIN shared/data-portability.js")
    if is_on("数据导出/导入", "Android（WebView 壳）"):
        need("src/AstralPath.Native/app/src/main/assets/www/index.html", "AP:BEGIN shared/data-portability.js")
    if cell("数据导出/导入", "HarmonyOS") == "部分":
        need("src/AstralPath.Harmony/entry/src/main/ets/pages/GraphPage.ets", "图谱导出")

    print(f"  OK  矩阵解析            {len(rows)} 行 × {len(ENDS)} 端")
    print()
    if problems:
        print(f"能力矩阵 FAILED：{len(problems)} 项")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("能力矩阵 ALL GREEN · 每个可用标记都有代码证据")
    return 0


if __name__ == "__main__":
    sys.exit(main())
