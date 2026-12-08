# -*- coding: utf-8 -*-
"""发布产物零内置密钥门禁（审计 P1-1 / 威胁模型 T8）。

背景：为了让评审零配置体验 AI，曾把一把可用的演示密钥（AES-GCM 密文）放进
公开分发的 HTML。运行时必须能解密，因此任何下载者都能还原明文——密钥泄露、
配额被盗刷、演示当场失效。修复后：源码与三端镜像一律 `window.__AP_EMBED__=null`，
开发/竞赛联调用 scripts/demo_key.py 临时注入，提交与发布前剥离。

三条断言：
  ① 四份页面（源 + Windows 壳 + Android 壳 + 自包含单文件）里 __AP_EMBED__ 不得含密文字段
  ② 联网检索开关默认关（mimoWebSearch 不得带 checked 属性）
  ③ 联网检索桥必须检查 __AP_CLOUD_OPTIN__（未显式同意出网时不发查询词）

用法：python scripts/verify_no_embedded_key.py      退出码 0=全绿 1=有密钥/默认开
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = [
    "deploy/monolith-web/index.html",
    "src/AstralPath.Monolith/Resources/index.html",
    "src/AstralPath.Native/app/src/main/assets/www/index.html",
    "deploy/monolith-web/astralpath-monolith.html",
]
EMBED_RX = re.compile(r"window\.__AP_EMBED__\s*=\s*([^;]*);", re.S)
problems = []


def fail(msg):
    problems.append(msg)


def main():
    checked = 0
    for rel in FILES:
        p = ROOT / rel
        if not p.exists():
            print(f"  SKIP {rel}（不存在）")
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        checked += 1

        m = EMBED_RX.search(text)
        if not m:
            fail(f"{rel} 缺少 __AP_EMBED__ 声明（应显式为 null）")
        else:
            body = m.group(1).strip()
            if body not in ("null", ""):
                if re.search(r'"(ct|p1|p2|iv)"\s*:', body):
                    fail(f"{rel} 的 __AP_EMBED__ 含密文信封（演示密钥不得随产物分发）")
                elif body != "null":
                    fail(f"{rel} 的 __AP_EMBED__ 不是 null（{body[:40]}…）")

        if re.search(r'id="mimoWebSearch"[^>]*\bchecked\b', text):
            fail(f"{rel} 的联网检索开关默认勾选（P2-6 要求默认关）")

        if "async function webSearchSnippets" in text and "__AP_CLOUD_OPTIN__!==true" not in text:
            fail(f"{rel} 的联网检索桥未检查 __AP_CLOUD_OPTIN__（未同意也会出网）")

        if not problems:
            print(f"  OK  {rel}  零密钥 / 联网默认关 / 授权粒度在位")

    print()
    if problems:
        print(f"零内置密钥门禁 FAILED：{len(problems)} 项")
        for p in problems:
            print("  - " + p)
        print("提示：本地联调注入后，提交前跑 `python scripts/demo_key.py --strip` 并同步三端镜像。")
        return 1
    print(f"零内置密钥门禁 ALL GREEN · {checked} 份页面均无演示密钥，联网检索默认关且受授权门禁约束")
    return 0


if __name__ == "__main__":
    sys.exit(main())
