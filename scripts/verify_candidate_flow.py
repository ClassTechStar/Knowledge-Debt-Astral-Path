# -*- coding: utf-8 -*-
"""候选题流程门禁（审计 §7.3）：未审核候选不得进入练习 / 销账。

校验：
  ① shared/candidates.js 提供 pending/accepted 状态机与 acceptAll；待审默认 pending；
  ② shared/challenge.js 的 bankOf 过滤 pending/_pending（练习轨抽题排除未审核）；
  ③ shared/quiz-ui.js 不直接引用 candidates（渲染/判题只接收已入库题）；
  ④ 页面挂了 candidates / candidates-ui 生成区，AI 出题走候选题（window.aiQuiz 走 APCandidatesUI.aiGenerate，
     不再直接把 AI 题 push 进 book.qs），并有一键全收按钮；
  ⑤ verify_bank.py 拒绝 pending 题；
  ⑥ 运行 scripts/candidate_flow_runner.js 与 scripts/challenge_runner.js 的隔离用例。

用法：python scripts/verify_candidate_flow.py    退出码 0=全绿 1=有缺口
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
problems = []


def fail(msg):
    problems.append(msg)


def read(rel):
    p = ROOT / rel
    if not p.exists():
        fail(f"缺文件：{rel}")
        return ""
    return p.read_text(encoding="utf-8", errors="replace")


def run_node(script):
    proc = subprocess.run(["node", str(ROOT / "scripts" / script)], capture_output=True, text=True, cwd=ROOT)
    if proc.returncode != 0:
        fail(f"{script} 未通过：{(proc.stdout + proc.stderr).strip()[:400]}")
    else:
        print(f"  OK  {script:26s} 隔离用例通过")


def main():
    cand = read("shared/candidates.js")
    for token in ('status: "pending"', "function acceptAll", "function toQuestion", "_reviewed: true"):
        if token not in cand:
            fail(f"shared/candidates.js 缺 {token}")
    if '"pending"' in cand and '"accepted"' in cand:
        print("  OK  candidates.js            pending → accepted 状态机 + 一键全收")

    ch = read("shared/challenge.js")
    if 'status === "pending"' not in ch or "_pending" not in ch:
        fail("shared/challenge.js 的 bankOf 未排除 pending 候选")
    else:
        print("  OK  challenge.js             练习轨抽题排除 pending/_pending")

    qui = read("shared/quiz-ui.js")
    if "candidates" in qui.lower():
        fail("shared/quiz-ui.js 不应直接引用 candidates（渲染/判题只接受已入库题）")
    else:
        print("  OK  quiz-ui.js               不接触候选题（未审核不可进入答题/销账）")

    # AI 辅助判（§12）：默认关、仅练习轨、结果标注「AI 判定」；销账轨永不读取
    sale_part = qui.split("function submitSale", 1)[1].split("function submit(", 1)[0] if "function submitSale" in qui else ""
    prac_part = qui.split("function submitPractice", 1)[1].split("function submitSale", 1)[0] if "function submitPractice" in qui else ""
    if "aiJudgeFill" in sale_part:
        fail("shared/quiz-ui.js 的销账轨（submitSale）不得调用 AI 判题")
    if "aiJudgeFill" not in prac_part or "AI 判定" not in qui:
        fail("shared/quiz-ui.js 的练习轨缺 AI 辅助判或「AI 判定」标注")
    if "aiJudgeFill: false" not in read("shared/store.js"):
        fail("shared/store.js 的 DEFAULTS 未把 aiJudgeFill 默认设为 false")
    print("  OK  AI 辅助判                默认关 / 仅练习轨 / 标注 AI 判定 / 销账轨不读取")

    page = read("deploy/monolith-web/index.html")
    for token in ("AP:BEGIN shared/candidates.js", "AP:BEGIN shared/candidates-ui.js", "btnCandAcceptAll", "btnCandOpen"):
        if token not in page:
            fail(f"页面缺 {token}")
    if "APCandidatesUI.aiGenerate" not in page and "APCandidatesUI.aiGenerate" not in read("shared/app-glue.js"):
        fail("AI 出题未走候选题流程（APCandidatesUI.aiGenerate）")
    if "APCandidates.add" not in read("shared/app-glue.js"):
        fail("演示模式 AI 出题未进入候选题")
    print("  OK  页面接线                 候选题生成 → 预览编辑 → 一键全收")

    vb = read("scripts/verify_bank.py")
    if "pending 候选不得进入题库" not in vb:
        fail("verify_bank.py 未拒绝 pending 题")
    else:
        print("  OK  verify_bank.py           只认已审核题")

    run_node("candidate_flow_runner.js")
    run_node("challenge_runner.js")

    print()
    if problems:
        print(f"候选题流程门禁 FAILED：{len(problems)} 项")
        for p in problems:
            print("  - " + p)
        return 1
    print("候选题流程门禁 ALL GREEN · 未审核候选被隔离在练习/销账之外，审核后才入库")
    return 0


if __name__ == "__main__":
    sys.exit(main())
