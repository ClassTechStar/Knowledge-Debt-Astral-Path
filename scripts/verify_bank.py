# -*- coding: utf-8 -*-
"""题库校验（schema v3：六类题型 + Bloom 认知层标注）。
对题库 JSON 数组断言：
  ① 规模：题数 ≥ --min（销账要求累计 ≥3 次作答，题库太小会反复曝光同一题）；
  ② 结构：id 唯一、kp_id/stem 非空、difficulty ∈ {1,2,3}；
  ③ 题型：answer_kind 必须在 schema 枚举内（choice | multiple_choice | true_false |
     fill_blank | matching | ordering），每类至少 min_per_kind 题（默认 3）；
  ④ 判分结构（判分红线不能靠运气）：
     choice          options ≥2 且 correct_index 落在选项内
     multiple_choice options ≥2 且 correct 为 ≥2 个互异合法下标
     true_false      correct 为布尔
     fill_blank      answers 为非空字符串数组
     matching        pairs 为非空 [左, 右] 数组，左右各自不重复
     ordering        items 为 ≥2 个互异非空字符串
  ⑤ 可溯源：source 与 why 非空；
  ⑥ 只认已审核题：status / _pending 标记为 pending 的条目不得留在题库；
  ⑦ Bloom 认知层：bloom_level 必填且 ∈ {1,2,3,4}（Evaluate/Create 不进题库，
     一节课最高 Analyze=4），并输出各层分布供人工复核标注口径。
用法：python scripts/verify_bank.py <question_bank.json> [--min 100]
退出码：0 = 全绿；1 = 有缺口
"""
import json
import sys
from collections import Counter
from pathlib import Path

SCHEMA_FILE = Path(__file__).resolve().parent.parent / "eval" / "question_bank.schema.json"
DEFAULT_KINDS = ["choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering"]
DEFAULT_MIN_PER_KIND = 3
DEFAULT_BLOOM_LEVELS = {1: "Remember", 2: "Understand", 3: "Apply", 4: "Analyze"}


def load_schema():
    """读 schema：题型枚举、每类下限、版本号与 Bloom 层级枚举。"""
    if SCHEMA_FILE.exists():
        try:
            s = json.loads(SCHEMA_FILE.read_text(encoding="utf-8"))
            kinds = s.get("answer_kinds") or DEFAULT_KINDS
            blooms = {int(k): str(v) for k, v in (s.get("bloom_levels") or DEFAULT_BLOOM_LEVELS).items()}
            required = bool(s.get("bloom_level_required", True))
            return (kinds, int(s.get("min_per_kind", DEFAULT_MIN_PER_KIND)), int(s.get("schema", 2)),
                    blooms, required)
        except Exception as e:  # noqa: BLE001
            print(f"[BANK] schema 文件损坏：{e}")
            return DEFAULT_KINDS, DEFAULT_MIN_PER_KIND, 2, DEFAULT_BLOOM_LEVELS, True
    return DEFAULT_KINDS, DEFAULT_MIN_PER_KIND, 1, DEFAULT_BLOOM_LEVELS, True


def check_kind(q, tag, problems):
    """按题型校验判分结构；返回该题的 answer_kind。"""
    kind = q.get("answer_kind") or "choice"
    opts = q.get("options") or []
    if kind == "choice":
        ci = q.get("correct_index")
        if len(opts) < 2:
            problems.append(f"{tag} 选项不足 2 个")
        if not isinstance(ci, int) or not (0 <= ci < len(opts)):
            problems.append(f"{tag} correct_index 越界：{ci}（选项 {len(opts)} 个）")
    elif kind == "multiple_choice":
        cor = q.get("correct")
        if len(opts) < 2:
            problems.append(f"{tag} 选项不足 2 个")
        if (not isinstance(cor, list) or len(cor) < 2 or len(set(cor)) != len(cor)
                or any(not isinstance(i, int) or not (0 <= i < len(opts)) for i in cor)):
            problems.append(f"{tag} multiple_choice 的 correct 须为 ≥2 个互异合法下标：{cor}")
    elif kind == "true_false":
        if not isinstance(q.get("correct"), bool):
            problems.append(f"{tag} true_false 的 correct 须为布尔")
    elif kind == "fill_blank":
        ans = q.get("answers")
        if not isinstance(ans, list) or not ans or any(not str(a).strip() for a in ans):
            problems.append(f"{tag} fill_blank 缺非空 answers 数组")
    elif kind == "matching":
        pairs = q.get("pairs")
        if not isinstance(pairs, list) or not pairs:
            problems.append(f"{tag} matching 缺 pairs 数组")
        else:
            lefts, rights = [], []
            for p in pairs:
                if not isinstance(p, list) or len(p) != 2 or not str(p[0]).strip() or not str(p[1]).strip():
                    problems.append(f"{tag} matching 的 pairs 项须为 [左, 右] 非空：{p}")
                    continue
                lefts.append(str(p[0]).strip())
                rights.append(str(p[1]).strip())
            if len(set(lefts)) != len(lefts):
                problems.append(f"{tag} matching 左侧重复")
            if len(set(rights)) != len(rights):
                problems.append(f"{tag} matching 右侧重复")
    elif kind == "ordering":
        items = q.get("items")
        if (not isinstance(items, list) or len(items) < 2
                or any(not str(x).strip() for x in items) or len(set(items)) != len(items)):
            problems.append(f"{tag} ordering 的 items 须为 ≥2 个互异非空字符串")
    return kind


def main() -> int:
    args = sys.argv[1:]
    if not args:
        print("用法：python scripts/verify_bank.py <question_bank.json> [--min 100]")
        return 1
    path = Path(args[0])
    min_count = 100
    if "--min" in args:
        min_count = int(args[args.index("--min") + 1])
    if not path.exists():
        print(f"[BANK] 文件不存在：{path}")
        return 1
    try:
        qs = json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        print(f"[BANK] 不是合法 JSON：{e}")
        return 1
    if not isinstance(qs, list):
        print("[BANK] 题库应为 JSON 数组")
        return 1

    kinds_allowed, min_per_kind, schema_ver, bloom_levels, bloom_required = load_schema()
    problems = []
    if len(qs) < min_count:
        problems.append(f"题量不足：{len(qs)} < {min_count}")

    ids = set()
    kps = Counter()
    diffs = Counter()
    kinds = Counter()
    blooms = Counter()
    for i, q in enumerate(qs):
        tag = q.get("id") or f"#{i}"
        qid = q.get("id")
        if not qid:
            problems.append(f"{tag} 缺 id")
        elif qid in ids:
            problems.append(f"{tag} id 重复")
        ids.add(qid)
        if not str(q.get("kp_id") or "").strip():
            problems.append(f"{tag} 缺 kp_id")
        else:
            kps[q["kp_id"]] += 1
        if not str(q.get("stem") or "").strip():
            problems.append(f"{tag} 题干为空")
        d = q.get("difficulty")
        if d not in (1, 2, 3):
            problems.append(f"{tag} difficulty 非法：{d}")
        else:
            diffs[d] += 1
        kind = q.get("answer_kind") or "choice"
        if kind not in kinds_allowed:
            problems.append(f"{tag} answer_kind 非法：{kind}")
        else:
            kinds[check_kind(q, tag, problems)] += 1
        bl = q.get("bloom_level")
        if isinstance(bl, bool) or not isinstance(bl, int) or bl not in bloom_levels:
            if bloom_required:
                problems.append(f"{tag} bloom_level 非法或缺失：{bl}（须 ∈ {sorted(bloom_levels)}）")
        else:
            blooms[bl] += 1
        if str(q.get("status") or "accepted") != "accepted" or q.get("_pending"):
            problems.append(f"{tag} 处于未审核状态（pending 候选不得进入题库）")
        if not str(q.get("source") or "").strip() or not str(q.get("why") or "").strip():
            problems.append(f"{tag} 缺 source/why（不可溯源）")

    for k in kinds_allowed:
        if kinds[k] < min_per_kind:
            problems.append(f"题型 {k} 仅 {kinds[k]} 题 < 下限 {min_per_kind}")

    if problems:
        print("[BANK]")
        for p in problems[:20]:
            print("  - " + p)
        if len(problems) > 20:
            print(f"  … 共 {len(problems)} 项")
        print(f"FAILED: {path.name} 校验未过（{len(problems)} 项）")
        return 1
    per_kp = sorted(kps.values())
    kind_txt = " / ".join(f"{k}:{kinds[k]}" for k in kinds_allowed)
    bloom_txt = " / ".join(
        f"{lv}:{bloom_levels.get(lv, '?')}:{blooms[lv]}" for lv in sorted(bloom_levels)
    )
    print(
        f"ALL GREEN · {path.name}（schema v{schema_ver}）：{len(qs)} 题 / {len(kps)} 知识点"
        f"（每点 {per_kp[0]}~{per_kp[-1]} 题），难度 "
        + " / ".join(f"{d}:{diffs[d]}" for d in sorted(diffs))
        + f"，题型 {kind_txt}"
    )
    print(f"[BANK] Bloom 层级分布：{bloom_txt}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
