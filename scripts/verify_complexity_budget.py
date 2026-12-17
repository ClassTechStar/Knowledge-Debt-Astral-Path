# -*- coding: utf-8 -*-
"""复杂度棘轮门禁：函数复杂度 / 长度只许降不许涨。

规则（借鉴 Panache 的棘轮思路，锁的是"函数粒度"而不是文件总行数）：
  1. 基线 eval/code-metrics-baseline.json 里的每个函数：当前复杂度、长度都不得高于基线；
  2. 新增函数（不在基线里）：复杂度 ≤ HARD_COMPLEXITY 且长度 ≤ HARD_LENGTH；
  3. 删掉/改名函数不算违规（允许重构降复杂）。

用法：
  python scripts/verify_complexity_budget.py                 # 校验（CI / verify_all）
  python scripts/verify_complexity_budget.py --update        # 重写基线（只允许下降，拒绝回涨）
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import code_metrics  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BASELINE = ROOT / "eval" / "code-metrics-baseline.json"

HARD_COMPLEXITY = 15
HARD_LENGTH = 80


def compare(current: dict, baseline: dict):
    violations = []
    for key, base in baseline.items():
        cur = current.get(key)
        if cur is None:
            continue
        if cur["complexity"] > base["complexity"]:
            violations.append(
                f"{key}: 复杂度 {base['complexity']} → {cur['complexity']}（棘轮只许降不许涨）")
        if cur["length"] > base["length"]:
            violations.append(
                f"{key}: 长度 {base['length']} → {cur['length']}（棘轮只许降不许涨）")
    for key, cur in current.items():
        if key in baseline:
            continue
        if cur["complexity"] > HARD_COMPLEXITY:
            violations.append(f"{key}: 新增函数复杂度 {cur['complexity']} > 硬上限 {HARD_COMPLEXITY}")
        if cur["length"] > HARD_LENGTH:
            violations.append(f"{key}: 新增函数长度 {cur['length']} > 硬上限 {HARD_LENGTH}")
    return violations


def main() -> int:
    data = code_metrics.collect()
    current = data["entries"]
    if not BASELINE.exists():
        print(f"[ERROR] 缺少基线文件 {BASELINE.relative_to(ROOT)}：先跑 python scripts/code_metrics.py --write-baseline")
        return 1
    base_payload = json.loads(BASELINE.read_text(encoding="utf-8"))
    baseline = base_payload.get("entries", {})

    if "--update" in sys.argv:
        violations = compare(current, baseline)
        if violations:
            print(f"[complexity-budget] 拒绝回写基线：{len(violations)} 项指标上涨")
            for v in violations[:20]:
                print("  - " + v)
            return 1
        payload = {"schema": 1, "summary": data["summary"], "entries": current}
        BASELINE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[complexity-budget] 基线已收紧：{len(current)} 函数")
        return 0

    violations = compare(current, baseline)
    dropped = sum(1 for k in baseline if k not in current)
    print(f"[complexity-budget] 基线 {len(baseline)} 函数 · 当前 {len(current)} 函数 · "
          f"已删/改名 {dropped} · 违规 {len(violations)}")
    if violations:
        for v in violations[:30]:
            print("  - " + v)
        print("FAILED: 复杂度/长度超过棘轮基线")
        return 1
    print("ALL GREEN · 复杂度棘轮未回涨")
    return 0


if __name__ == "__main__":
    sys.exit(main())
