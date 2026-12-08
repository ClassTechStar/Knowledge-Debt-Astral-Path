# -*- coding: utf-8 -*-
"""计划器跨端契约门禁（审计 P1-2）：JS 侧。

为什么需要：公式与销账都有跨端对拍，计划器没有——同一份债务输入，Web 端与
Windows 端若在装箱/延期上分叉，用户跨端切换会看到「计划变了」，而现有门禁
不会报警。

本门禁用 eval/golden/plan-cross.json 的同一组 fixture 驱动
`shared/plan-scheduler.js` 的 schedule()，断言**两端共享的硬不变量**：
  ① 任务落在 1..horizon 天
  ② 每日总时长 ≤ 日预算
  ③ 同一天同一 KP 不重复安排
  ④ 每条债边要么被计划覆盖，要么显式列入 deferred（不静默丢弃）
  ⑤ 确定性：同一输入两次求值结果一致
并钉住当前 JS 行为（条目数/延期数），行为变化必须显式更新金样。
C# 侧由 tests/AstralPath.Core.Tests/PlanCrossTests.cs 消费同一 fixture，
断言同一组不变量；两端算法不同，本门禁不承诺逐日逐条全等（见 _meta.not_claimed）。

用法：python scripts/verify_plan_cross.py      退出码 0=全绿 1=违约
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "eval" / "golden" / "plan-cross.json"
SCHEDULER = ROOT / "shared" / "plan-scheduler.js"
problems = []


def fail(msg):
    problems.append(msg)


def run_js(fixtures):
    probe = """
const fs=require('fs');
const path=require('path');
const APPlan=require(process.argv[2]);
const fx=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
function titleOf(f,id){const n=(f.nodes||[]).find(x=>x.id===id);return n?n.title:id;}
const out={};
for(const f of fx.fixtures){
  const T=id=>titleOf(f,id);
  const ctx={
    edges:(f.edges||[]).map(e=>({from:e.from,to:e.to,tg:!!e.tg})),
    nodes:(f.nodes||[]).map(n=>({id:n.id})),
    courseOf:()=>"",
    prereqs:kp=>(f.edges||[]).filter(e=>e.to===kp&&!e.tg).map(e=>e.from),
    label:(d,kind,r)=>kind+":"+r,
    why:(d,kind,r)=>"巩固「"+T(kind==="core"?d.from:d.to)+"」（先修："+T(d.from)+"）",
    titleOf:T
  };
  const r1=APPlan.schedule(f.debts,f.budget,{},ctx);
  const r2=APPlan.schedule(f.debts,f.budget,{},ctx);
  out[f.id]={items:r1.items,deferred:r1.deferred,deterministic:JSON.stringify(r1.items)===JSON.stringify(r2.items)};
}
process.stdout.write(JSON.stringify(out));
"""
    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "plan_probe.js"
        p.write_text(probe, encoding="utf-8")
        proc = subprocess.run(
            ["node", str(p), str(SCHEDULER), str(FIXTURE)],
            capture_output=True, text=True, shell=True,
        )
        if proc.returncode != 0:
            fail(f"node 求值失败：{(proc.stderr or '')[:500]}")
            return {}
        try:
            return json.loads(proc.stdout)
        except json.JSONDecodeError:
            fail(f"node 输出不是 JSON：{proc.stdout[:200]}")
            return {}


def main():
    solution = json.loads(FIXTURE.read_text(encoding="utf-8"))
    fixtures = solution["fixtures"]
    actual = run_js(fixtures)
    if not actual:
        print("FAILED: 计划器 JS 侧求值失败")
        for p in problems:
            print("  - " + p)
        return 1

    checked = 0
    for f in fixtures:
        fid = f["id"]
        budget, horizon = f["budget"], f["horizon"]
        got = actual.get(fid) or {}
        items, deferred = got.get("items") or [], got.get("deferred") or []

        if not got.get("deterministic"):
            fail(f"{fid}: 同一输入两次求值结果不一致（非确定性）")

        by_day = {}
        seen = set()
        for it in items:
            day, kp, minutes = it.get("day"), it.get("kp"), it.get("min") or 0
            if not isinstance(day, int) or day < 1 or day > horizon:
                fail(f"{fid}: 任务落在视野外 day={day}")
            by_day[day] = by_day.get(day, 0) + minutes
            key = (day, kp)
            if key in seen:
                fail(f"{fid}: 同一天重复安排 {kp}（day={day}）")
            seen.add(key)
        for day, minutes in by_day.items():
            if minutes > budget:
                fail(f"{fid}: D{day} 合计 {minutes}min 超出预算 {budget}min")

        # 覆盖或显式延期：不允许静默丢债
        covered = set()
        for it in items:
            if it.get("fromKp"):
                covered.add((it["fromKp"], it.get("kp")))
        deferred_keys = set()
        for d in deferred:
            deferred_keys.add((d.get("from"), d.get("to")))
        for d in f["debts"]:
            key = (d["from"], d["to"])
            hit = any(k[0] == key[0] and k[1] in (key[0], key[1]) for k in covered)
            if not hit and key not in deferred_keys:
                fail(f"{fid}: 债边 {key[0]}→{key[1]} 既未覆盖也未显式延期")

        exp = f.get("expect", {}).get("js", {})
        if exp.get("items"):
            if len(items) != exp["items"]:
                fail(f"{fid}: 条目数 {len(items)} ≠ 金样 {exp['items']}（行为变化需显式更新金样）")
        if "deferred" in exp and not exp.get("deferredMin"):
            if len(deferred) != exp["deferred"]:
                fail(f"{fid}: 延期数 {len(deferred)} ≠ 金样 {exp['deferred']}")
        if exp.get("deferredMin") and len(deferred) < exp["deferredMin"]:
            fail(f"{fid}: 延期数 {len(deferred)} < 下限 {exp['deferredMin']}")
        checked += 1

    print()
    if problems:
        print(f"计划器跨端契约 FAILED：{len(problems)} 项")
        for p in problems:
            print("  - " + p)
        return 1
    print(f"计划器跨端契约 ALL GREEN · {checked} 组 fixture：视野/日预算/去重/覆盖或延期/确定性均满足")
    return 0


if __name__ == "__main__":
    sys.exit(main())
