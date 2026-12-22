#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""缓存键纪律门禁（第三轮 §14.4：键 = sha(输入)+模型+提示版本+参数）。

背景：出题 / 抽图 / 链接候选三类模型调用要接缓存（借鉴 llmgraph 的 joblib.Memory）。
缓存键若直接拼用户原文，教材片段就会被抄进 localStorage 的键里——
既凭空多存一份教材内容，又可能被数据导出带出去。键里只该有摘要与元数据。

本门禁断言四件事：
  ① 键的构成是 sha256 摘要 + 模型 + 提示版本 + 参数指纹，不是明文拼接；
  ② 实际算出的键里**不含**输入原文的任何片段（含短片段，≥6 字）；
  ③ 同输入同键；换模型 / 换提示版本 / 换参数 → 换键（缓存不会串味）；
  ④ 缓存命中不重复出网（wrap 命中时 produce 不被调用），且缓存可整片清除。

第 ②③ 条由 scripts/llm_cache_runner.js 实跑验证，本脚本调用它并解析输出。

用法：
    python scripts/verify_cache_keys.py            # 校验
    python scripts/verify_cache_keys.py --json     # 机器可读
退出码：0 = 全绿；1 = 有缺口
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULE = ROOT / "shared" / "llm-cache.js"
RUNNER = ROOT / "scripts" / "llm_cache_runner.js"
problems: list[str] = []


def fail(msg: str) -> None:
    problems.append(msg)


def check_source() -> None:
    """静态检查：键必须由摘要拼成，不能把 spec.input 直接接进键。"""
    if not MODULE.exists():
        fail(f"缺 {MODULE.relative_to(ROOT)}")
        return
    text = MODULE.read_text(encoding="utf-8", errors="replace")

    if "sha-256" not in text.lower():
        fail("缓存键未使用 SHA-256 摘要（键里会出现用户明文）")
    if "KEY_PREFIX" not in text:
        fail("缓存键缺少版本前缀（KEY_PREFIX），提示版本变更时无法让旧条目失效")

    # 危险形态：把输入直接拼进键。
    # 窗口要够宽：keyOf 的实现里「取输入 → 摘要 → 拼键」隔着几行，
    # 窗口太窄会漏掉真正的拼接点（宁可多报也不要漏）。
    for pat, why in [
        (r"KEY_PREFIX\s*\+\s*input\b", "键直接拼接了原始输入"),
        (r"key\s*=\s*[^;\n]*\+\s*input\b", "键拼接了原始输入"),
        (r"KEY_PREFIX[^\n]{0,200}\+\s*spec\.input", "键拼接了 spec.input"),
        (r"keyOf[\s\S]{0,2000}?return[^;\n]{0,200}\+\s*spec\.input", "keyOf 返回值拼接了 spec.input"),
        (r"keyOf[\s\S]{0,2000}?return[^;\n]{0,200}\+\s*\binput\b", "keyOf 返回值拼接了输入原文"),
    ]:
        if re.search(pat, text):
            fail(f"缓存键纪律：{why}（{pat}）")

    # 键里必须带模型与提示版本，否则换模型会命中旧结果
    key_body = text[text.find("function keyOf"): text.find("function keyOf") + 1200] if "function keyOf" in text else ""
    if key_body:
        for field in ("model", "promptVersion"):
            if field not in key_body:
                fail(f"缓存键缺少 {field}（换模型/换提示版本会命中旧结果）")
    else:
        fail("找不到 keyOf 实现")


def run_runner() -> dict:
    if not RUNNER.exists():
        fail(f"缺 {RUNNER.relative_to(ROOT)}")
        return {}
    proc = subprocess.run(
        ["node", str(RUNNER)], capture_output=True, text=True, encoding="utf-8", cwd=str(ROOT)
    )
    if proc.returncode != 0:
        fail(f"缓存键 runner 执行失败：{(proc.stderr or '').strip()[:400]}")
        return {}
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        fail(f"缓存键 runner 输出不是 JSON：{proc.stdout[:200]}")
        return {}


def main() -> int:
    check_source()
    data = run_runner()

    for c in data.get("checks", []):
        if not c.get("ok"):
            fail(f"{c.get('id')} {c.get('name')}：{c.get('detail', '')}")

    passed = data.get("passed", 0)
    total = data.get("total", 0)
    if total == 0:
        fail("缓存键 runner 没有产出任何断言结果")

    if problems:
        print("[CACHE-KEYS]")
        for p in problems:
            print("  - " + p)
        print(f"FAILED: 缓存键纪律未过（{len(problems)} 项）")
        return 1
    print(f"ALL GREEN · 缓存键纪律：键含摘要不含明文、命中不出网、缓存可清（{passed}/{total} 条断言）")
    return 0


if __name__ == "__main__":
    if "--json" in sys.argv:
        print(json.dumps({"problems": problems}, ensure_ascii=False, indent=2))
        sys.exit(1 if problems else 0)
    sys.exit(main())