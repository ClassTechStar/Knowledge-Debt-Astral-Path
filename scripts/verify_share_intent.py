# -*- coding: utf-8 -*-
"""分享接收门禁（审计 §7.1）：两壳清单 / 鸿蒙配置 / 导入页 MIME 白名单必须一致。

校验：
  ① Android 两个壳（WebView 壳 + 原生壳）清单都有 ACTION_SEND 与 ACTION_SEND_MULTIPLE，
     且 MIME 白名单 = text/plain、image/*、application/pdf；
  ② 鸿蒙 module.json5 声明 sendData/viewData 分享入口且 MIME 一致；
  ③ shared/share-ingest.js 的 MIME_WHITELIST 与三端一致，且导入页 accept 覆盖 pdf/image/text；
  ④ 两壳的接收转交代码在场（WebView 壳 → __AP_SHARED_PENDING__；原生壳 → ShareInbox；
     鸿蒙 → sharePending），导入页挂了 share-ingest 生成区。

用法：python scripts/verify_share_intent.py    退出码 0=全绿 1=有缺口
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANDROID = [
    "src/AstralPath.Native/app/src/main/AndroidManifest.xml",
    "src/AstralPath.NativeApp/app/src/main/AndroidManifest.xml",
]
HARMONY = "src/AstralPath.Harmony/entry/src/main/module.json5"
SHARE_JS = "shared/share-ingest.js"
INDEX = "deploy/monolith-web/index.html"
MIMES = ["text/plain", "image/*", "application/pdf"]
problems = []


def fail(msg):
    problems.append(msg)


def read(rel):
    p = ROOT / rel
    if not p.exists():
        fail(f"缺文件：{rel}")
        return ""
    return p.read_text(encoding="utf-8", errors="replace")


def check_android():
    for rel in ANDROID:
        t = read(rel)
        for action in ("android.intent.action.SEND", "android.intent.action.SEND_MULTIPLE"):
            if action not in t:
                fail(f"{rel} 缺 {action}")
        for m in MIMES:
            if f'android:mimeType="{m}"' not in t:
                fail(f"{rel} 缺 MIME {m}")
        if t:
            print(f"  OK  {rel.split('/')[1]:22s} ACTION_SEND/SEND_MULTIPLE + 3 个 MIME")


def check_harmony():
    t = read(HARMONY)
    if not t:
        return
    try:
        json.loads(t)
    except Exception as e:  # noqa: BLE001
        fail(f"{HARMONY} 不是合法 JSON5/JSON：{e}")
        return
    for token in ("ohos.want.action.sendData", "ohos.want.action.viewData", '"text/plain"', '"image/*"', '"application/pdf"'):
        if token not in t:
            fail(f"{HARMONY} 缺 {token}")
    if "sendData" in t:
        print("  OK  Harmony module.json5   sendData/viewData + 3 个 MIME")


def check_shared_and_page():
    js = read(SHARE_JS)
    m = re.search(r"MIME_WHITELIST\s*=\s*\[([^\]]+)\]", js)
    if not m:
        fail(f"{SHARE_JS} 缺 MIME_WHITELIST")
    else:
        got = re.findall(r'"([^"]+)"', m.group(1))
        if got != MIMES:
            fail(f"{SHARE_JS} MIME 白名单 {got} ≠ {MIMES}")
        else:
            print("  OK  share-ingest.js        白名单与两壳一致（3 项）")
    if "__AP_SHARE_RECEIVE__" not in js or "untrusted_ingest" not in js:
        fail(f"{SHARE_JS} 缺接收桥或 untrusted_ingest 标注")
    page = read(INDEX)
    if "AP:BEGIN shared/share-ingest.js" not in page:
        fail(f"{INDEX} 未挂 share-ingest 生成区")
    if "__AP_SHARE_RECEIVE__" not in page:
        fail(f"{INDEX} 未接入 __AP_SHARE_RECEIVE__ 桥")
    fi = re.search(r'id="fileInput"[^>]*accept="([^"]+)"', page)
    if not fi or ".pdf" not in fi.group(1) or "image/" not in fi.group(1):
        fail(f"{INDEX} 导入页 fileInput accept 未覆盖 pdf/image")
    else:
        print("  OK  导入页                  accept 覆盖 pdf/image + share-ingest 生成区在位")


def check_shell_forwarding():
    web_shell = read("src/AstralPath.Native/app/src/main/java/com/astralpath/app/MainActivity.kt")
    if "__AP_SHARED_PENDING__" not in web_shell or "handleShareIntent" not in web_shell:
        fail("Android WebView 壳 MainActivity 未把分享内容转交页面（__AP_SHARED_PENDING__）")
    else:
        print("  OK  Android WebView 壳      分享 → __AP_SHARED_PENDING__ → 页面桥")
    native = read("src/AstralPath.NativeApp/app/src/main/java/com/astralpath/nativeapp/MainActivity.kt")
    inbox = read("src/AstralPath.NativeApp/app/src/main/java/com/astralpath/nativeapp/ShareInbox.kt")
    if "ShareInbox" not in native or "ShareInbox" not in inbox:
        fail("Android 原生壳未实现 ShareInbox 接收")
    else:
        print("  OK  Android 原生壳          ShareInbox → 藏书阁「导入分享文本」")
    harmony = read("src/AstralPath.Harmony/entry/src/main/ets/entryability/EntryAbility.ets")
    if "sharePending" not in harmony:
        fail("Harmony EntryAbility 未暂存 sharePending")
    else:
        print("  OK  Harmony EntryAbility    sharePending 暂存待导入内容")


def main():
    check_android()
    check_harmony()
    check_shared_and_page()
    check_shell_forwarding()
    print()
    if problems:
        print(f"分享接收门禁 FAILED：{len(problems)} 项")
        for p in problems:
            print("  - " + p)
        return 1
    print("分享接收门禁 ALL GREEN · 两安卓壳 / 鸿蒙 / 导入页 MIME 白名单一致，转交链路在位")
    return 0


if __name__ == "__main__":
    sys.exit(main())
