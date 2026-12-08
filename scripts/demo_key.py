# -*- coding: utf-8 -*-
"""演示密钥开发工具（审计 P1-1）：默认不入库，只在本地联调时临时注入。

用法：
    python scripts/demo_key.py --status                 # 查看当前状态
    python scripts/demo_key.py --inject envelope.json   # 注入（仅 dev，禁止提交）
    python scripts/demo_key.py --strip                  # 剥离（提交/发布前必须）
    python scripts/demo_key.py --template > envelope.json  # 输出信封格式说明

envelope.json 结构：{"v":1,"p1":"…","p2":"…","iv":"…","ct":"…"}（AES-256-GCM 密文）。
注入只改 deploy/monolith-web/index.html；需要壳镜像联调时再跑
`scripts/sync-monolith-html.ps1`。提交前请先 --strip 再同步，门禁
`scripts/verify_no_embedded_key.py` 会拦截带密文的产物。
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / "deploy" / "monolith-web" / "index.html"
RX = re.compile(r"window\.__AP_EMBED__\s*=\s*[^;]*;")
TEMPLATE = {
    "v": 1,
    "p1": "<base64 密钥分片 1>",
    "p2": "<base64 密钥分片 2>",
    "iv": "<base64 12 字节 IV>",
    "ct": "<base64 密文>",
}


def read_index():
    raw = INDEX.read_bytes()
    crlf = b"\r\n" in raw
    return raw.decode("utf-8").replace("\r\n", "\n"), crlf


def write_index(text, crlf):
    out = text.replace("\n", "\r\n") if crlf else text
    with open(INDEX, "w", encoding="utf-8", newline="") as f:
        f.write(out)


def current(text):
    m = RX.search(text)
    return m.group(0) if m else None


def strip(text):
    return RX.sub("window.__AP_EMBED__=null;", text)


def inject(text, env):
    for k in ("v", "p1", "iv", "ct"):
        if k not in env:
            raise SystemExit(f"信封缺少字段：{k}")
    body = json.dumps(env, ensure_ascii=False, separators=(",", ":"))
    if not RX.search(text):
        raise SystemExit("index.html 中找不到 __AP_EMBED__ 声明")
    return RX.sub("window.__AP_EMBED__=" + body + ";", text)


def main():
    args = sys.argv[1:]
    text, crlf = read_index()

    if "--status" in args or not args:
        cur = current(text)
        if cur and "ct" in cur:
            print("当前：已注入演示密钥（dev 状态）—— 提交/发布前请 --strip")
            return 0
        print("当前：未内置密钥（release 安全状态）")
        return 0

    if "--template" in args:
        print(json.dumps(TEMPLATE, ensure_ascii=False, indent=2))
        return 0

    if "--strip" in args:
        write_index(strip(text), crlf)
        print("已剥离：window.__AP_EMBED__=null（记得同步三端镜像）")
        return 0

    if "--inject" in args:
        i = args.index("--inject")
        if i + 1 >= len(args):
            raise SystemExit("用法：--inject envelope.json")
        env = json.loads(Path(args[i + 1]).read_text(encoding="utf-8"))
        write_index(inject(text, env), crlf)
        print("已注入演示密钥（仅限本地联调，禁止提交；提交前 --strip）")
        return 0

    raise SystemExit(__doc__)


if __name__ == "__main__":
    sys.exit(main())
