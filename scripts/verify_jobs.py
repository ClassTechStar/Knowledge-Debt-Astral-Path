# -*- coding: utf-8 -*-
"""作业系统门禁（S1）：静态契约 + 跑 Jobs 测试。

检查项：
  1. 关键文件存在：Jobs/JobRunner.cs、Jobs/JobStore.cs、Controllers/JobsController.cs、tests/JobsTests.cs
  2. 路由齐全：POST /v1/jobs、GET /v1/jobs/{id}、GET /v1/jobs/{id}/events、POST cancel、POST resume
  3. SSE 契约：text/event-stream、keep-alive 心跳、event: done 收尾
  4. 取消链：JobsController 不许有 fire-and-forget 的 Task.Run（取消必须走 CTS）
  5. 进度单调：JobRunner 有钳制（Math.Max(done, rec.Done)）
  6. 门禁登记：verify_all.ps1 有 jobs 步骤
  7. 跑 dotnet test --filter FullyQualifiedName~Jobs，必须全绿且 ≥ 11 条
     （含：进度单调、取消后无半写文件、杀进程后从检查点恢复不重跑、暂停需人工继续）

用法：python scripts/verify_jobs.py
退出码：0 = 通过；1 = 失败
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JOBS = ROOT / "src" / "AstralPath.Api.Core" / "Jobs"
CTRL = ROOT / "src" / "AstralPath.Api.Core" / "Controllers" / "JobsController.cs"
TESTS = ROOT / "tests" / "AstralPath.Api.Tests" / "JobsTests.cs"
ALL = ROOT / "scripts" / "verify_all.ps1"

MIN_TESTS = 11
problems = []


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""


def check_files():
    for p in [JOBS / "JobRunner.cs", JOBS / "JobStore.cs", JOBS / "JobModels.cs", JOBS / "OcrMaterialJobHandler.cs", CTRL, TESTS]:
        if not p.exists():
            problems.append(f"缺少文件：{p.relative_to(ROOT).as_posix()}")


def check_routes():
    text = read(CTRL)
    need = [
        ('[HttpPost("/v1/jobs")]', "提交作业路由"),
        ('[HttpGet("/v1/jobs/{id}")]', "查询作业路由"),
        ('[HttpGet("/v1/jobs/{id}/events")]', "SSE 进度路由"),
        ('[HttpPost("/v1/jobs/{id}/cancel")]', "取消路由"),
        ('[HttpPost("/v1/jobs/{id}/resume")]', "继续路由"),
    ]
    for token, label in need:
        if token not in text:
            problems.append(f"JobsController 缺少{label}：{token}")


def check_sse():
    text = read(CTRL)
    for token in ["text/event-stream", ": keep-alive", 'WriteSse("done"', 'WriteSse("progress"']:
        if token not in text:
            problems.append(f"SSE 契约缺失：{token}")
    if "X-Accel-Buffering" not in text:
        problems.append("SSE 缺 X-Accel-Buffering: no（反向代理会缓冲导致进度不动）")


def check_cancel_chain():
    text = read(CTRL)
    if re.search(r"\bTask\.Run\b", text):
        problems.append("JobsController 出现 Task.Run：作业执行必须经 JobRunner 队列与 CTS，禁止 fire-and-forget")


def check_monotonic():
    text = read(JOBS / "JobRunner.cs")
    if "Math.Max(done, rec.Done)" not in text:
        problems.append("JobRunner 缺少进度单调钳制（Math.Max(done, rec.Done)）")
    if "File.Move(tmp, path, overwrite: true)" not in read(JOBS / "JobStore.cs"):
        problems.append("FileJobStore 不是原子替换写（File.Move overwrite），可能出现半写文件")


def check_registered():
    text = read(ALL)
    if "verify_jobs.py" not in text:
        problems.append("verify_all.ps1 未登记 verify_jobs.py 步骤")


def _passed_count(out: str) -> int:
    """解析 dotnet test 的通过条数：verify_all 会把 CLI 切英文，单独跑时是中文，两种都要认。"""
    for pat in (r"通过\s*[:：]\s*(\d+)", r"Passed\s*[:：]\s*(\d+)"):
        m = re.search(pat, out)
        if m:
            return int(m.group(1))
    return len(re.findall(r"^\s*(?:通过|Passed)\s+\S+", out, re.M))


def run_tests():
    cmd = [
        "dotnet", "test", "tests/AstralPath.Api.Tests/AstralPath.Api.Tests.csproj",
        "-c", "Release", "--nologo", "--filter", "FullyQualifiedName~Jobs",
    ]
    proc = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = (proc.stdout or "") + (proc.stderr or "")
    passed = _passed_count(out)
    if proc.returncode != 0:
        tail = "\n".join(out.strip().splitlines()[-12:])
        problems.append(f"Jobs 测试失败（exit={proc.returncode}）：\n{tail}")
    elif passed < MIN_TESTS:
        problems.append(f"Jobs 测试只跑了 {passed} 条，期望 ≥ {MIN_TESTS}")
    return passed


def main():
    check_files()
    check_routes()
    check_sse()
    check_cancel_chain()
    check_monotonic()
    check_registered()
    passed = run_tests()
    if problems:
        print(f"作业系统门禁 FAILED：{len(problems)} 项")
        for p in problems:
            print(f"  - {p}")
        return 1
    print(f"作业系统门禁 ALL GREEN（Jobs 测试 {passed} 条通过）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
