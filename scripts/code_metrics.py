# -*- coding: utf-8 -*-
"""代码度量采集：按函数粒度统计圈复杂度（分支数 + 1）与函数长度。

范围：src/**/*.cs 与 shared/**/*.js（排除 bin/obj/node_modules）。
做法：纯词法启发式（去注释/字符串后按函数签名定位 + 花括号配对），不依赖编译器，
      因此跨平台可跑、零额外依赖；同一份输入输出完全确定，适合做棘轮基线。

用法：
  python scripts/code_metrics.py                 # 打印汇总
  python scripts/code_metrics.py --json          # 打印明细 JSON
  python scripts/code_metrics.py --write-baseline  # 写 eval/code-metrics-baseline.json
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASELINE = ROOT / "eval" / "code-metrics-baseline.json"

CS_SCOPE = "src"
JS_SCOPE = "shared"
SKIP_DIRS = {"bin", "obj", "node_modules", ".git", "dist"}

CS_CONTROL = {
    "if", "for", "foreach", "while", "switch", "catch", "using", "lock", "fixed",
    "return", "new", "nameof", "typeof", "sizeof", "checked", "unchecked", "when",
    "delegate", "else", "do", "try", "finally",
}
JS_CONTROL = {
    "if", "for", "while", "switch", "catch", "with", "function", "return", "typeof",
    "new", "await", "yield", "else", "do", "try", "finally",
}

CS_DECISION_RE = re.compile(r"\b(if|for|foreach|while|case|catch)\b|&&|\|\||\?\?|\?(?!\.|\?|\[)")
JS_DECISION_RE = re.compile(r"\b(if|for|while|case|catch)\b|&&|\|\||\?\?")


def _blank(text: str) -> str:
    """把注释与字符串内容替换为空格（保留换行与长度，行号不漂移）。"""
    out = []
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if c == "/" and nxt == "/":
            j = text.find("\n", i)
            j = n if j < 0 else j
            out.append(" " * (j - i))
            i = j
        elif c == "/" and nxt == "*":
            j = text.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out.append("".join("\n" if ch == "\n" else " " for ch in text[i:j]))
            i = j
        elif c == '"' and text[i:i + 3] == '"""':
            j = text.find('"""', i + 3)
            j = n if j < 0 else j + 3
            out.append("".join("\n" if ch == "\n" else " " for ch in text[i:j]))
            i = j
        elif c == '"' or c == "'" or c == "`":
            quote = c
            j = i + 1
            while j < n:
                if text[j] == "\\":
                    j += 2
                    continue
                if text[j] == quote:
                    j += 1
                    break
                if text[j] == "\n" and quote != "`":
                    break
                j += 1
            out.append("".join("\n" if ch == "\n" else " " for ch in text[i:j]))
            i = j
        else:
            out.append(c)
            i += 1
    return "".join(out)


def _line_of(text: str, pos: int) -> int:
    return text.count("\n", 0, pos) + 1


def _match_brace(text: str, open_pos: int) -> int:
    """open_pos 指向 '{'，返回配对 '}' 的位置；找不到返回 -1。"""
    depth = 0
    i = open_pos
    n = len(text)
    while i < n:
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _end_of_arrow_body(text: str, start: int) -> int:
    """从 '=>' 之后找表达式体的结尾（深度 0 的 ';'）。"""
    depth = 0
    i = start
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0:
                return i
            depth -= 1
        elif ch == ";" and depth == 0:
            return i
        i += 1
    return n - 1


CS_SIG_RE = re.compile(r"(?P<name>[A-Za-z_]\w*)\s*\((?P<params>[^()]*)\)\s*(?P<tail>\{|=>|where\b)")
JS_FN_RE = re.compile(
    r"(?P<name>[A-Za-z_$][\w$]*)\s*(?:[:=]\s*(?:async\s+)?)?(?:function\s*)?"
    r"\((?P<params>[^()]*)\)\s*(?:=>)?\s*\{"
)


def _cs_functions(text: str):
    clean = _blank(text)
    found = []
    for m in CS_SIG_RE.finditer(clean):
        name = m.group("name")
        if name in CS_CONTROL:
            continue
        before = clean[max(0, m.start() - 160):m.start()]
        if re.search(r"\bnew\s+$", before) or before.rstrip().endswith("."):
            continue
        # 必须像定义：名字前同一行有类型标识（字母/泛型/数组/可空/指针）
        line_start = clean.rfind("\n", 0, m.start()) + 1
        prefix = clean[line_start:m.start()].strip()
        if not prefix or not re.search(r"[\w>\]\?\*]\s*$", prefix):
            continue
        tail = m.group("tail")
        if tail == "{":
            open_pos = m.end() - 1
            close_pos = _match_brace(clean, open_pos)
            if close_pos < 0:
                continue
            body = clean[open_pos:close_pos + 1]
            end_pos = close_pos
        else:
            arrow = clean.find("=>", m.end() - len(tail))
            if arrow < 0:
                continue
            body_start = arrow + 2
            if clean[body_start:].lstrip().startswith("{"):
                open_pos = clean.find("{", body_start)
                close_pos = _match_brace(clean, open_pos)
                if close_pos < 0:
                    continue
                body = clean[open_pos:close_pos + 1]
                end_pos = close_pos
            else:
                end_pos = _end_of_arrow_body(clean, body_start)
                body = clean[body_start:end_pos + 1]
        complexity = 1 + len(CS_DECISION_RE.findall(body))
        found.append({
            "name": name,
            "line": _line_of(clean, m.start()),
            "end_line": _line_of(clean, end_pos),
            "length": _line_of(clean, end_pos) - _line_of(clean, m.start()) + 1,
            "complexity": complexity,
        })
    return found


def _js_functions(text: str):
    clean = _blank(text)
    found = []
    for m in JS_FN_RE.finditer(clean):
        name = m.group("name")
        if name in JS_CONTROL:
            continue
        before = clean[max(0, m.start() - 60):m.start()]
        if before.rstrip().endswith("."):
            continue
        open_pos = m.end() - 1
        close_pos = _match_brace(clean, open_pos)
        if close_pos < 0:
            continue
        body = clean[open_pos:close_pos + 1]
        complexity = 1 + len(JS_DECISION_RE.findall(body))
        found.append({
            "name": name,
            "line": _line_of(clean, m.start()),
            "end_line": _line_of(clean, close_pos),
            "length": _line_of(clean, close_pos) - _line_of(clean, m.start()) + 1,
            "complexity": complexity,
        })
    return found


def _iter_files(suffix: str, scope: str):
    base = ROOT / scope
    if not base.exists():
        return
    for p in sorted(base.rglob("*" + suffix)):
        if any(part in SKIP_DIRS for part in p.parts):
            continue
        yield p


def collect():
    """返回 {"entries": {key: {...}}, "summary": {...}}。"""
    entries = {}
    files = 0
    for p in _iter_files(".cs", CS_SCOPE):
        files += 1
        rel = p.relative_to(ROOT).as_posix()
        for fn in _cs_functions(p.read_text(encoding="utf-8", errors="replace")):
            key = f"{rel}::{fn['name']}"
            n = 1
            while key in entries:
                n += 1
                key = f"{rel}::{fn['name']}#{n}"
            entries[key] = {"complexity": fn["complexity"], "length": fn["length"], "line": fn["line"]}
    for p in _iter_files(".js", JS_SCOPE):
        files += 1
        rel = p.relative_to(ROOT).as_posix()
        for fn in _js_functions(p.read_text(encoding="utf-8", errors="replace")):
            key = f"{rel}::{fn['name']}"
            n = 1
            while key in entries:
                n += 1
                key = f"{rel}::{fn['name']}#{n}"
            entries[key] = {"complexity": fn["complexity"], "length": fn["length"], "line": fn["line"]}
    summary = {
        "files": files,
        "functions": len(entries),
        "maxComplexity": max((e["complexity"] for e in entries.values()), default=0),
        "maxLength": max((e["length"] for e in entries.values()), default=0),
    }
    return {"entries": entries, "summary": summary}


def main() -> int:
    data = collect()
    if "--json" in sys.argv:
        print(json.dumps(data, ensure_ascii=False, indent=2))
        return 0
    if "--write-baseline" in sys.argv:
        BASELINE.parent.mkdir(parents=True, exist_ok=True)
        payload = {"schema": 1, "summary": data["summary"], "entries": data["entries"]}
        BASELINE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[code-metrics] baseline 已写入 {BASELINE.relative_to(ROOT)}："
              f"{data['summary']['functions']} 函数 / {data['summary']['files']} 文件")
        return 0
    s = data["summary"]
    print(f"[code-metrics] 文件 {s['files']} · 函数 {s['functions']} · "
          f"最大复杂度 {s['maxComplexity']} · 最大长度 {s['maxLength']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
