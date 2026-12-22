# 知债：星穹学途 · 一键验收（ALL GREEN / FAILED）
# 用法：powershell -File scripts\verify_all.ps1
#       powershell -File scripts\verify_all.ps1 -Json   # 机器可读结果（CI 断言用）
# 退出码：0 = ALL GREEN；非 0 = FAILED
param(
    [switch]$Json
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$failed = @()
$results = New-Object System.Collections.ArrayList

# 统一输出编码，并把 dotnet CLI 切英文，避免控制台中文乱码
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$env:DOTNET_CLI_UI_LANGUAGE = "en"
$env:DOTNET_NOLOGO = "1"

function Step($name, $cmd) {
    Write-Host "`n=== $name ===" -ForegroundColor Cyan
    & $cmd
    if ($LASTEXITCODE -ne 0) {
        $script:failed += $name
        [void]$script:results.Add([pscustomobject]@{ name = $name; status = "failed"; exit = $LASTEXITCODE })
    } else {
        [void]$script:results.Add([pscustomobject]@{ name = $name; status = "passed"; exit = 0 })
    }
}

# 跳过（例如没有连接设备）：不计入失败，但如实记录到结果里
function SkipStep($name, $reason) {
    Write-Host "`n=== $name ===" -ForegroundColor Cyan
    Write-Host "[SKIP] $reason" -ForegroundColor Yellow
    [void]$script:results.Add([pscustomobject]@{ name = $name; status = "skipped"; reason = $reason })
}

# 1) 常量对齐：JS 的 K 对象 ↔ C# 的 FormulaConstants.cs
Step "constants-K-vs-FormulaConstants" { python scripts/verify_constants.py }

# 1b) 公式常量生成区：index.html 的 K 必须由 C# 源生成，禁止两侧手工同步
if (Test-Path scripts/gen_formula_constants.py) {
    Step "formula-constants-generated" { python scripts/gen_formula_constants.py --check }
}

# 1b) 智能体意图登记表多方比对：tools/agent-intents.json ↔ index.html ↔ AgentRouter.cs
if (Test-Path scripts/verify_agent_intents.py) {
    Step "agent-intents-three-way" { python scripts/verify_agent_intents.py }
} else {
    Write-Host "[SKIP] scripts/verify_agent_intents.py 尚未生成" -ForegroundColor Yellow
}

# 2) 知识图包：无环 / 无悬空边 / 无重复边 / why 非空
if (Test-Path scripts/verify_graph.py) {
    Step "graph-pack" { python scripts/verify_graph.py graph-packs/astralpath-v2/graph_pack.json }
} else {
    Write-Host "[SKIP] scripts/verify_graph.py 尚未生成（P3 交付物）" -ForegroundColor Yellow
}

# 3) 题库：≥100 题 / correct_index 合法 / 可溯源
if (Test-Path scripts/verify_bank.py) {
    Step "question-bank" { python scripts/verify_bank.py eval/question_bank.json --min 100 }
} else {
    Write-Host "[SKIP] scripts/verify_bank.py 尚未生成（P3 交付物）" -ForegroundColor Yellow
}

# 4) .NET 测试（逐个项目，dotnet test 一次只能接一个）
#    Core 顺带采集覆盖率，供后面的阈值检查用
Step "test-Core"        { dotnet test tests/AstralPath.Core.Tests -c Release --collect:"XPlat Code Coverage" --results-directory ./artifacts/coverage }
Step "test-Persistence" { dotnet test tests/AstralPath.Persistence.Tests -c Release }
Step "test-Desktop"     { dotnet test tests/AstralPath.Desktop.Tests -c Release }
Step "test-Api"         { dotnet test tests/AstralPath.Api.Tests -c Release }
Step "test-Eval"        { dotnet test tests/AstralPath.Eval.Tests -c Release }
Step "test-Mcp"         { dotnet test tests/AstralPath.Mcp.Tests -c Release }
# （原 test-MobileCore 已随 Mobile.Offline 归档移除：其 84 个测试跑的是陈旧 Core 分叉，见 attic/）

# 4a) 覆盖率阈值：低于行/分支阈值就判红
if (Test-Path scripts/verify_coverage.py) {
    Step "coverage-gate" { python scripts/verify_coverage.py }
}

# 4b) README 数字只维护一份：意图/危机词/测试数 ↔ README 标记自动比对
Step "metrics-readme"   { python scripts/verify_metrics.py --check }

# 4c) 图谱质量：退化标题/空标题/父子同名/节点规模/md 一致性
if (Test-Path scripts/verify_graph_quality.py) {
    Step "graph-quality" { python scripts/verify_graph_quality.py --check }
    Step "kg-titles-clean" { python scripts/repair_kg_titles.py --check }
}

# 4d) 图谱性能预算：固定语料跑分章→构图，掉出预算就判红
if (Test-Path scripts/bench_kg.py) {
    Step "kg-perf" { python scripts/bench_kg.py --check }
}

# 4e) 内容包清单：graph-packs/*/pack.json 与数据一致（规范见 graph-packs/README.md）
if (Test-Path scripts/verify_pack_manifest.py) {
    Step "pack-manifest" { python scripts/verify_pack_manifest.py }
}

# 4e-2) 教材→图包金样：思维导图自动产包与已提交产物逐字一致（A4 管线回归）
if (Test-Path tools/mindmap_to_graphpack.py) {
    Step "mindmap-graphpack-golden" { python tools/mindmap_to_graphpack.py --check }
}

# 5) 三端 HTML 同源 + XSS 回归哨兵（统一由同步脚本提供）
Step "monolith-html-sync" { powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sync-monolith-html.ps1 -Check }

# 6b) 前端 JS 语法检查（独立脚本 + HTML 内联块）
if (Test-Path tools/check-js.js) {
    Step "check-js" { node tools/check-js.js }
}

# 6c) XSS 用例 + 直插点哨兵
if (Test-Path scripts/verify_xss.py) {
    Step "xss-cases" { python scripts/verify_xss.py }
}

# 6c-2) 红队对抗回归集（C1：536 条危机边界/改分/造边/注入/泄密语料，T12/T13/T14）
if (Test-Path scripts/redteam_runner.js) {
    Step "redteam-corpus" { node scripts/redteam_runner.js }
}

# 6d) 共享内核：常量块与 JSON 一致 + 和旧实现双跑比对行为等价
if (Test-Path scripts/gen-shared-core.js) {
    Step "shared-core-generated" { node scripts/gen-shared-core.js --check }
}
if (Test-Path scripts/verify_core.py) {
    Step "shared-core-equivalence" { python scripts/verify_core.py }
}

# 6d-2) 前端构建合并：index.html 的 AP 生成区与 shared/ 逐字一致
if (Test-Path scripts/gen_frontend_regions.py) {
    Step "frontend-regions" { python scripts/gen_frontend_regions.py --check }
}

# 6d-3) state 分片存储：用例 + 页面接入校验
if (Test-Path scripts/verify_store.py) {
    Step "store-shards" { python scripts/verify_store.py }
}

# 6f) 试卷结构化用例（第一个抽出去的边界：shared/exam.js）
if (Test-Path scripts/exam_runner.js) {
    Step "exam-golden" { node scripts/exam_runner.js }
}

# 6h) 教材文本/章节/关键词用例（第二个抽出去的边界：shared/kg-text.js）
if (Test-Path scripts/kg_text_runner.js) {
    Step "kg-text-golden" { node scripts/kg_text_runner.js }
}

# 6i) 智能体规则路由用例（第三个边界：shared/agent-router.js）
if (Test-Path scripts/agent_router_runner.js) {
    Step "agent-router-golden" { node scripts/agent_router_runner.js }
}

# 6j) 计划调度与 K1–K5 合约用例（第四个边界：shared/plan-scheduler.js）
if (Test-Path scripts/plan_scheduler_runner.js) {
    Step "plan-scheduler-golden" { node scripts/plan_scheduler_runner.js }
}

# 6j-1) 六类题型判题金样（题库 schema v2：shared/question-judge.js ↔ Core QuestionJudge）
if (Test-Path scripts/question_judge_runner.js) {
    Step "question-judge-golden" { node scripts/question_judge_runner.js }
}

# 6j-2) 严格 JSON 出题协议金样（shared/question-gen.js ↔ Core QuestionGenProtocol）
if (Test-Path scripts/question_gen_runner.js) {
    Step "question-gen-golden" { node scripts/question_gen_runner.js }
}

# 6j-3) 派生状态用例（里程/目标/月历/成就/路径/断签保护：shared/selectors.js）
if (Test-Path scripts/selectors_runner.js) {
    Step "selectors-golden" { node scripts/selectors_runner.js }
}

# 6j-4) 多厂商模型预设金样（shared/model-presets.js ↔ Core ModelProviderPresets）
if (Test-Path scripts/model_presets_runner.js) {
    Step "model-presets-golden" { node scripts/model_presets_runner.js }
}

# 6j-5) 候选题流程门禁（未审核候选不得进入练习/销账；含 candidate/challenge 隔离用例）
if (Test-Path scripts/verify_candidate_flow.py) {
    Step "candidate-flow" { python scripts/verify_candidate_flow.py }
}

# 6j-6) 分享接收门禁（两安卓壳 / 鸿蒙 / 导入页 MIME 白名单一致）
if (Test-Path scripts/verify_share_intent.py) {
    Step "share-intent" { python scripts/verify_share_intent.py }
}

# 6n-3) 第三轮（诊断链 / 提示阶梯 / Bloom 层级 / Rails 护栏 / 缓存纪律 / 图谱导出）
#      每项都是 JS 与 C# 共用同一份 eval/golden 金样，两端语义必须一致
if (Test-Path scripts/hint_ladder_runner.js) {
    Step "hint-ladder-golden" { node scripts/hint_ladder_runner.js }
}
if (Test-Path scripts/root_cause_runner.js) {
    Step "root-cause-golden" { node scripts/root_cause_runner.js }
}
if (Test-Path scripts/bloom_runner.js) {
    Step "bloom-golden" { node scripts/bloom_runner.js }
}
if (Test-Path scripts/rails_runner.js) {
    Step "rails-redteam" { node scripts/rails_runner.js }
}
if (Test-Path scripts/llm_cache_runner.js) {
    Step "llm-cache-golden" { node scripts/llm_cache_runner.js }
}
if (Test-Path scripts/graph_export_runner.js) {
    Step "graph-export-golden" { node scripts/graph_export_runner.js }
}
if (Test-Path scripts/verify_cache_keys.py) {
    Step "cache-keys" { python scripts/verify_cache_keys.py }
}

# 6j-2) 计划器跨端契约（审计 P1-2）：JS 与 C# 共用 plan-cross 金样，锁共享不变量
if (Test-Path scripts/verify_plan_cross.py) {
    Step "plan-cross-contract" { python scripts/verify_plan_cross.py }
}

# 6k) 通知队列与计划运行时用例（shared/notify.js、shared/plan-runtime.js）
if (Test-Path scripts/notify_runner.js) {
    Step "notify-golden" { node scripts/notify_runner.js }
}
if (Test-Path scripts/plan_runtime_runner.js) {
    Step "plan-runtime-golden" { node scripts/plan_runtime_runner.js }
}
if (Test-Path scripts/graph_cache_runner.js) {
    Step "graph-cache-golden" { node scripts/graph_cache_runner.js }
}
if (Test-Path scripts/learn_report_runner.js) {
    Step "learn-report-golden" { node scripts/learn_report_runner.js }
}

# 6k-2) 题目曝光控制与降温用例（shared/question-exposure.js）
if (Test-Path scripts/question_exposure_runner.js) {
    Step "question-exposure-golden" { node scripts/question_exposure_runner.js }
}

# 6k-3) 冷启动认知诊断用例（shared/cat-diagnosis.js）
if (Test-Path scripts/cat_diagnosis_runner.js) {
    Step "cat-diagnosis-golden" { node scripts/cat_diagnosis_runner.js }
}

# 6k-4) 计划导出日历用例（shared/plan-ics.js，RFC 5545）
if (Test-Path scripts/plan_ics_runner.js) {
    Step "plan-ics-golden" { node scripts/plan_ics_runner.js }
}

# 6g) 单文件内联 JS 规模上限（手写行数与页面副本数）
if (Test-Path scripts/verify_inline_js.py) {
    Step "inline-js" { python scripts/verify_inline_js.py --check }
}

# 6h) 分层架构三契约（Core 纯净 / API 不下探宿主 / 壳不做业务；思想来自 DeepTutor import-linter）
if (Test-Path scripts/verify_architecture.py) {
    Step "architecture" { python scripts/verify_architecture.py }
}

# 6i) CSS token 完整性（自引用/拼接损坏/未定义引用——rebase 曾引入循环引用且无门禁可查）
if (Test-Path scripts/verify_tokens.py) {
    Step "css-tokens" { python scripts/verify_tokens.py }
}

# 6j) 发布版本一致性（借鉴 VeriRandom 发布前 channel gate：单一事实源 + 防回潮）
if (Test-Path scripts/verify_release_version.py) {
    Step "release-version" { python scripts/verify_release_version.py }
}

# 6k) 威胁模型活文档（覆盖状态表、证据路径、日期化变更记录必须自洽）
if (Test-Path scripts/verify_threat_model.py) {
    Step "threat-model" { python scripts/verify_threat_model.py }
}

# 6l) 云调用出口守卫（威胁模型 T10：危机词/禁用词在唯一网络出口设卡，逐入口不漏）
if (Test-Path scripts/verify_cloud_consent.py) {
    Step "cloud-consent" { python scripts/verify_cloud_consent.py }
}

# 6l-2) 发布产物零内置密钥（审计 P1-1 / 威胁模型 T8）
if (Test-Path scripts/verify_no_embedded_key.py) {
    Step "no-embedded-key" { python scripts/verify_no_embedded_key.py }
}

# 6m) 模型输出守卫（威胁模型 T13：注入形态拦截 + 模型返回不回喂执行路径）
if (Test-Path scripts/verify_output_guard.py) {
    Step "output-guard" { python scripts/verify_output_guard.py }
}

# 6n) 发布清单（威胁模型 T19：产物哈希一致、无遗漏、版本对齐）
if (Test-Path scripts/verify_release_manifest.py) {
    Step "release-manifest" { python scripts/verify_release_manifest.py }
}

# 6o) 默认配置单一来源（借鉴 SidebarDiagnostics：新增状态字段零迁移脚本）
if (Test-Path scripts/verify_defaults.py) {
    Step "defaults-single-source" { python scripts/verify_defaults.py }
}

# 6p) Windows 壳 DPI 一致性（借鉴 SidebarDiagnostics 的显式 DPI 声明）
if (Test-Path scripts/verify_dpi.py) {
    Step "dpi-consistency" { python scripts/verify_dpi.py }
}

# 6q) 实时拍照链路（Web + Android WebView + HarmonyOS，保留上传与降级）
if (Test-Path scripts/verify_camera.py) {
    Step "camera-pipeline" { python scripts/verify_camera.py }
    Step "camera-golden" { node scripts/camera_runner.js }
}

# 6r) OCR 质量金样框架（CER + 结构正确率；格式校验，不编造质量数字）
if (Test-Path scripts/ocr_quality.py) {
    Step "ocr-quality" { python scripts/ocr_quality.py --check }
}

# 6s) traineddata 档位与版本（保持官方 fast 最新版；防误换 best 撑爆单文件预算）
if (Test-Path scripts/verify_traineddata.py) {
    Step "traineddata-tier" { python scripts/verify_traineddata.py }
}

# 6t) 宿主 RapidOCR 版本与脚本语法（3.9.3.dev16，含 v3.10.0 修复）
if (Test-Path scripts/verify_rapidocr.py) {
    Step "rapidocr" { python scripts/verify_rapidocr.py }
}

# 6t-2) 图标一致性（审计 §11：scripts/gen_icon.py 生成全部尺寸，防手工导出漂移）
if (Test-Path scripts/gen_icon.py) {
    Step "icon-files" { python scripts/gen_icon.py --check }
}

# 6u) 文档—代码一致性（迁移自 ReciteHelper 的文档漂移反面教材）
if (Test-Path scripts/verify_docs_consistency.py) {
    Step "docs-consistency" { python scripts/verify_docs_consistency.py }
}

# 6v) 测试项目布局纪律（迁移自 ReciteHelper 测试项目命名错位的反面教材）
if (Test-Path scripts/verify_test_layout.py) {
    Step "test-layout" { python scripts/verify_test_layout.py }
}

# 6v2) 复杂度棘轮：基线函数只许降不许涨，新函数硬上限 复杂度≤15 / 长度≤80
if (Test-Path scripts/verify_complexity_budget.py) {
    Step "complexity-budget" { python scripts/verify_complexity_budget.py }
}

# 6v3) 四端能力矩阵：每个「可用」标记都要有代码证据路径
if (Test-Path scripts/verify_capability_matrix.py) {
    Step "capability-matrix" { python scripts/verify_capability_matrix.py }
}

# 6v4) 作业系统（SSE 进度 / 取消 / 断点续跑 / 持久化）
if (Test-Path scripts/verify_jobs.py) {
    Step "jobs" { python scripts/verify_jobs.py }
}

# 6v5) CI 成本治理：路径过滤 + run-ci 标签 + 测试项目不漏跑
if (Test-Path scripts/verify_ci_paths.py) {
    Step "ci-paths" { python scripts/verify_ci_paths.py }
}

# 6w) 图谱结构三级校验（迁移自 knowledge-spaces validate_graph 分层法）
if (Test-Path scripts/verify_graph_structure.py) {
    Step "graph-structure" { python scripts/verify_graph_structure.py --check }
}
# 6x) 知识边置信度标尺（迁移自 knowledge-spaces evidence/confidence 语义）
if (Test-Path scripts/verify_confidence_scale.py) {
    Step "confidence-scale" { python scripts/verify_confidence_scale.py }
}

# 6y) 设计 token 一致性（MD3 × Mochi 对齐：四端形状/动效刻度）
if (Test-Path scripts/verify_design_tokens.py) {
    Step "design-tokens" { python scripts/verify_design_tokens.py }
}

# 6p-2) 交付体积预算（B4：产物与仓库大文件棘轮，防体积回弹）
if (Test-Path scripts/verify_size_budget.py) {
    Step "size-budget" { python scripts/verify_size_budget.py }
}

# 6e) 空 catch 检查：每个 catch 必须有记录或降级动作
if (Test-Path scripts/verify_no_empty_catch.py) {
    Step "no-empty-catch" { python scripts/verify_no_empty_catch.py }
}

# 7) 命名规范扫描（含旧名残留；脚本内置「政策声明语境」判定，
#    "禁止再使用旧名…"这种声明句不会误报，别再用朴素 Select-String 手写一遍）
if (Test-Path scripts/naming_consistency.py) {
    Step "naming" { python scripts/naming_consistency.py --check }
}

# 8) 代码风格检查：C# 走 dotnet format 的空白/换行检查，前端走 eslint
Step "dotnet-format" { dotnet format whitespace AstralPath.slnx --verify-no-changes --no-restore }
if (Test-Path node_modules/eslint) {
    Step "eslint" { npx --no-install eslint . }
} else {
    Write-Host "[SKIP] 未安装 eslint（npm ci 后可用）" -ForegroundColor Yellow
}

# 8b) 核心闭环 e2e（审计 P2-5）：作答→销账 / 计划→今日 / 导出→导入 / 课程包 / 返回键
#     需要 Playwright 浏览器；CI 的 browser smoke job 已全量跑 e2e，这里没有浏览器就跳过，
#     避免 build·test·verify job 因缺少 Chromium 误红。
$pwBrowsers = if ($env:PLAYWRIGHT_BROWSERS_PATH) { $env:PLAYWRIGHT_BROWSERS_PATH } else { Join-Path $env:LOCALAPPDATA 'ms-playwright' }
if ((Test-Path node_modules/@playwright/test) -and (Test-Path $pwBrowsers)) {
    Step "e2e-flows" { npx --no-install playwright test e2e/flows.spec.js e2e/deep-opt.spec.js e2e/smoke.spec.js e2e/hint-ladder.spec.js }
} else {
    Write-Host "[SKIP] 未安装 Playwright 浏览器（npm ci + npx playwright install 后可用；CI 由 browser smoke job 覆盖）" -ForegroundColor Yellow
}

# 9) 设备端手势回归（识网缩放/拖拽/点选）：有设备才跑，无设备跳过
#    鸿蒙：hdc 连到设备 → 跑 src/AstralPath.Harmony/scripts/verify-graph-gestures.ps1
#    安卓：adb 连到设备 → 跑 GraphGestureTest（UiAutomator 注入，含双指捏合）
$hdcCandidates = @(
    'C://Program Files\Huawei\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe',
    (Join-Path $env:LOCALAPPDATA 'OpenHarmony\Sdk\26.0.0\toolchains\hdc.exe')
)
$hdcExe = $hdcCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
$harmonyDevice = $false
if ($hdcExe) {
    $targets = (& $hdcExe list targets 2>$null) -join ' '
    $harmonyDevice = $targets -match '\d+\.\d+\.\d+\.\d+:\d+'
}
if ($harmonyDevice) {
    Step "harmony-graph-gestures" {
        & (Join-Path $PSScriptRoot '..\src\AstralPath.Harmony\scripts\verify-graph-gestures.ps1')
    }
} else {
    SkipStep "harmony-graph-gestures" "未连接鸿蒙设备/模拟器（hdc list targets 为空）"
}

$adbExe = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
$androidDevice = $false
if (Test-Path $adbExe) {
    $devs = (& $adbExe devices 2>$null) -join "`n"
    $androidDevice = $devs -match "\tdevice\s*$"
}
if ($androidDevice) {
    Step "android-graph-gestures" {
        Push-Location (Join-Path $root 'src\AstralPath.NativeApp')
        $env:JAVA_HOME = 'C://Program Files\Huawei\DevEco Studio\jbr'
        try {
            & 'C://Gradle//bin//gradle.bat' :app:connectedDebugAndroidTest `
                "-Pandroid.testInstrumentationRunnerArguments.class=com.astralpath.nativeapp.GraphGestureTest" `
                --console=plain
        } finally { Pop-Location }
    }
} else {
    SkipStep "android-graph-gestures" "未连接安卓设备/模拟器（adb devices 无 device）"
}

# 结论
Write-Host "`n" ("=" * 60)
if ($Json) {
    $summary = [pscustomobject]@{
        total  = $results.Count
        passed = @($results | Where-Object { $_.status -eq "passed" }).Count
        failed = $failed
        items  = $results
    }
    $summary | ConvertTo-Json -Depth 4
}
if ($failed.Count -eq 0) {
    Write-Host "ALL GREEN" -ForegroundColor Green
    exit 0
} else {
    Write-Host ("FAILED: " + ($failed -join ", ")) -ForegroundColor Red
    exit 1
}
