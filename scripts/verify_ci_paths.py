# -*- coding: utf-8 -*-
"""CI 成本治理门禁（S3b / 方案 §10.2）：路径过滤 + run-ci 标签门控 + 测试项目不漏跑。

检查项：
  1. ci.yml 有 changes 作业（dorny/paths-filter），并输出 gate / web / android 三个开关
  2. 全量 gate 与昂贵作业（android）都受 run-ci 标签或路径过滤约束
  3. 纯文档 PR 有 docs 作业兜底（不因路径过滤把文档门禁漏掉）
  4. tests/ 下每个测试项目都在 ci.yml 的 dotnet test 清单里（新增测试项目忘了接 CI = 门禁形同虚设）
  5. ci.yml 能被 YAML 解析（有 PyYAML 时）

用法：python scripts/verify_ci_paths.py
退出码：0 = 通过；1 = 失败
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CI = ROOT / ".github" / "workflows" / "ci.yml"
problems = []


def main():
    if not CI.exists():
        print("CI 路径过滤门禁 FAILED：缺少 .github/workflows/ci.yml")
        return 1
    text = CI.read_text(encoding="utf-8", errors="replace")

    for token in ["dorny/paths-filter", "outputs.gate", "outputs.web", "outputs.android", "'run-ci'", "  docs:"]:
        if token not in text:
            problems.append(f"ci.yml 缺少：{token}")

    if "needs: changes" not in text:
        problems.append("ci.yml 没有任何作业依赖 changes（路径过滤没接上）")

    # 测试项目不漏跑：tests/<Name>.csproj 必须在 ci.yml 的 dotnet test 清单里
    tests_dir = ROOT / "tests"
    if tests_dir.exists():
        for proj in sorted(tests_dir.glob("*/*.csproj")):
            rel = proj.relative_to(ROOT).as_posix()
            # ci.yml 里用目录形式（dotnet test tests/Xxx.Tests）或 csproj 形式都算接上了
            dir_form = f"dotnet test tests/{proj.parent.name}"
            if f"dotnet test {rel}" not in text and dir_form not in text:
                problems.append(f"ci.yml 的 dotnet test 清单漏了测试项目：{rel}")

    # YAML 可解析（可选依赖：没有 PyYAML 就跳过，不让门禁因环境缺库变红）
    try:
        import yaml  # type: ignore

        data = yaml.safe_load(text)
        jobs = data.get("jobs", {}) if isinstance(data, dict) else {}
        if "changes" not in jobs or "gate" not in jobs:
            problems.append("ci.yml 解析后缺 changes / gate 作业")
        gate = jobs.get("gate", {}) if isinstance(jobs, dict) else {}
        if gate.get("needs") != "changes":
            problems.append("gate 作业没有 needs: changes")
    except ImportError:
        pass
    except Exception as ex:  # noqa: BLE001 - YAML 语法错就是门禁失败
        problems.append(f"ci.yml YAML 解析失败：{ex}")

    if problems:
        print(f"CI 路径过滤门禁 FAILED：{len(problems)} 项")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("CI 路径过滤门禁 ALL GREEN")
    return 0


if __name__ == "__main__":
    sys.exit(main())
