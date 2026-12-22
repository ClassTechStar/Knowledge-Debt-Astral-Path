# 知债：星穹学途（Knowledge Debt: Astral Path）

跨课程的知识债诊断与修复智能体。用确定性公式找出你欠了哪门课的先修债，用约束满足生成能做完的还债计划，由受约束智能体陪着销账，教育伦理的红线由代码守。

> 2026 iCAN AI / DuMate 竞赛实现，版本 2.7.0（contract-v2.2.0-algo-v2），支持 Windows 10/11、Android 8.0 以上与鸿蒙（原生 ArkUI）。
>
> 名称规范：全称「知债：星穹学途（Knowledge Debt: Astral Path）」，中文简称「知债：星穹学途」，代码标识 AstralPath。

---

## 目录

1. [产品简介](#1-产品简介)
2. [交付物](#2-交付物)
3. [快速开始](#3-快速开始)
4. [功能模块](#4-功能模块)
5. [核心公式](#5-核心公式)
6. [系统架构](#6-系统架构)
7. [测试与门禁](#7-测试与门禁)
8. [开发者指南](#8-开发者指南)
9. [四人分工](#9-四人分工)
10. [演示账号与伦理](#10-演示账号与伦理)
11. [变更记录](#11-变更记录)

---

## 1. 产品简介

多门课交叉学习时，卡住你的往往不是「这一章没听懂」，而是前面某门课的先修概念没打好。这就是知识债。

| 步骤 | 说明 | 类比 |
|---|---|---|
| 诊断 | 找出「会计等式到借贷记账法」这类红边 | 体检找病灶 |
| 计划 | 14 天补课表，每日不超过 40 分钟，按 0/2/6 天间隔复习 | 开药方 |
| 练习 | 真题加信心校准，按状态自适应选题 | 吃药复查 |
| 销账 | 连续 2 次达标且累计作答不少于 3 次即结清 | 痊愈出院 |

三端 UI 同源，Web、Windows 与 Android 共用同一套设计令牌与业务语义。无微服务单体版可以完全离线运行，数据只落在本机。

## 2. 交付物

| 产物 | 路径 | 说明 |
|---|---|---|
| Web 单体版 | `deploy/monolith-web/index.html` | 844,173 字节，浏览器直接打开，全部功能可用 |
| 自包含单文件 | `deploy/monolith-web/astralpath-monolith.html` | 33,731,819 字节（LF 规范形式  ；Windows CRLF 检出约 +16KB），OCR 与 ONNX 运行时全栈内联，零外部资源 |
| Windows 安装包 | `release/AstralPath-Monolith-Setup-2.7.0.exe` | WebView2 壳加载同一份 HTML，本机安装验收通过；二进制只挂 GitHub Release Assets，不进仓库 |
| Windows 便携版 | `release/AstralPath-Portable-2.7.0/`（及同名 zip） | 免安装解压即用，.NET 10 自包含 |
| Android APK | `release/AstralPath-Android-2.7.0-Store.apk` | WebView 同构加离线核心，versionCode 37，商店签名 |
| 题库 | `eval/question_bank.json` | 115 题（schema v2：choice 100 + 多选/判断/填空/匹配/排序各 3），覆盖 34 个知识点，难度 1:26 / 2:61 / 3:28 |
| 图包 | `graph-packs/astralpath-v2/graph_pack.json` | 34 节点 74 边，先修 50 条加迁移缺口 24 条，无环，涉及三门课 |
| 教材思维导图 | 不入库（本地保留） | 教材提取物属版权方专有权利，见 `DATA_SOURCES.md`；仓库内置自撰合成样例 `eval/kg-fixtures/` 供门禁与产图包演示 |
| 工具链 | `tools/*.py` | OCR、章节、构图、思维导图全链路；输入目录用 `ASTRALPATH_PDF_DIR` 指定 |
| 数据来源 | `DATA_SOURCES.md` | 哪些数据不入库、如何本地再生成、提交前自检 |
| 威胁模型 | `THREAT_MODEL.md` | 活文档，覆盖状态表与证据路径，`verify_threat_model.py` 门禁校验 |

## 3. 快速开始

### 3.1 单体版（零依赖，推荐）

```powershell
# Web：双击打开
deploy\monolith-web\index.html

# Windows：安装包或便携版
release\AstralPath-Monolith-Setup-2.7.0.exe
# 或者解压 release\AstralPath-Portable-2.7.0.zip 后运行 AstralPath.Monolith.exe
```

起点、藏书阁、识网、知债、今日、智能体、画像、账户各页的计算都在本机完成，数据存 localStorage，可以导出 JSON。

### 3.2 Android

安装 `release/AstralPath-Android-2.7.0-Store.apk`，商店签名。没有电脑、没有 adb 也能离线使用核心功能。

### 3.3 源码构建

```powershell
# 环境：.NET 10 · Android workload · JDK 17 · Gradle
dotnet test tests/AstralPath.Core.Tests -c Release
dotnet test tests/AstralPath.Persistence.Tests -c Release
dotnet test tests/AstralPath.Desktop.Tests -c Release
dotnet test tests/AstralPath.Api.Tests -c Release
dotnet test tests/AstralPath.Eval.Tests -c Release
```

`dotnet test` 一次只能接一个项目。

### 3.4 导入自己的课程包（可选）

应用内置示例课程，真实课程可以用本地工具链离线生成后导入，全程不联网、不上传：

1. 准备你合法持有的 PDF（目录用环境变量 `ASTRALPATH_PDF_DIR` 指定），版权数据不入库；
2. 跑 OCR/章节管线抽文本与章节：`python tools/ocr_pipeline.py`（扫描版自动走离线 OCR）；
3. 由思维导图生成图包：`python tools/mindmap_to_graphpack.py <mindmap.json> --pack-id my-course`；
4. 检查产出的 `graph-packs/my-course/graph_pack.json`：`nodes[].kp_id/title` 与 `edges[].from_kp/to_kp/edge_type` 必填；
5. 打开应用 →「藏书阁」→「导入课程包 JSON」选择该文件（可先点「下载模板」看最小示例），导入后在「识网」查看并按新图谱出题。

## 4. 功能模块

| 模块 | 做什么 |
|---|---|
| 起点 | 总览、快捷入口、资料数与开放债边统计；计划 / 星穹挑战模式切换；每日目标与学途里程 |
| 藏书阁 | PDF 与文本本机解析，转章节、关键词并出题；扫描版走离线 OCR；分享文本接收；待审核候选题入口 |
| 识网 | 知识图谱 DAG（TextRank、PMI、依赖句式），瓶颈与关键路径，分层布局 |
| 知债 | impact-v2 红边、What-if 模拟、14 天计划（K1 至 K5 合约）；列表 / 路径双视图（done / current / open） |
| 今日 | 每天不超过 3 项任务，真题（六类题型）、信心 1 至 5、确定性判题、即时反馈面板；星穹挑战练习轨 |
| 智能体 | 意图路由、危机转人工、敏感词脱敏、读真实学情；多厂商模型预设与严格 JSON 出题协议 |
| 试卷作业 | 拍照、截图、图片粘贴、文件导入，识别后自动结构化并生成知识点层级图谱；一键生成候选题预览 |
| 画像 | Brier 信心校准、风格五轴、k-匿名、opt-out；打卡月历（满 20 天勋章）与 12 项成就徽章墙 |
| 教师 | 只读学情视图，需学生授权，含薄弱热点、红边清单与近七日趋势 |
| 账户 | 登录、consent、数据导出/导入与重置；庆祝动效与长辈模式开关 |

### 4.1 学习循环深度优化（2026-12-20）

- **六类题型**：`choice / multiple_choice / true_false / fill_blank / matching / ordering`（题库 schema v2，115 题）；
  判题纯函数 `QuestionJudge`（Core + `shared/question-judge.js`）共用 `eval/golden/question-judge.json`，未知题型 fail-closed。
- **激励**：学途里程（完成分钟 + 任务数，10 分钟 1 格）、每日目标（10–40 分钟）、连续推进 + 断签保护 1 次/月、
  打卡月历与满 20 天勋章、12 项由现有指标推导的成就；全部只读派生（`shared/selectors.js`），不扣心、不改分数与销账。
- **星穹挑战（练习轨）**：跨知识点随机 10 题一局，复用曝光降温；记录进 `practiceLogs`（`track=practice`），不进销账公式。
- **导入体验**：Android/鸿蒙 `ACTION_SEND`/`ACTION_SEND_MULTIPLE` 分享接收（MIME 白名单 `text/plain`/`image/*`/`application/pdf`），
  分享/拍照文本标 `untrusted_ingest`；AI 出题/拍照出题先进候选题（pending），预览编辑页逐题改/删/重生成，「一键全收」才入库。
- **多厂商与出题协议**：内置 MiMo / 智谱 GLM / DeepSeek / Qwen / Moonshot / 自定义预设（默认 MiMo），密钥仍走 KeyEnvelope v2 与显式云授权；
  出题严格 JSON 协议（`shared/question-gen.js` + Core `QuestionGenProtocol`）解析失败返回 `code/message/hint` 且不入库。
- **UI**：硬底边主按钮令牌（4px 底边 + 50ms 按压）、即时反馈面板、计划路径视图、首页模式 segmented、长辈模式 1.4×、深色主题 token 覆盖。
- **安全与场景**：填空 AI 辅助判默认关、仅练习轨、结果标「AI 判定」，销账轨与 `SaleStateMachine` 永不读取；
  场景配置（`shared/scenarios.js`）支持标准 / 考前冲刺 / 课堂 / 通勤 / 家长只读 / 长辈低配，仅组合既有配置、不改公式与销账口径。

### 4.2 诊断链与护栏收拢（2026-12-22）

- **提示阶梯**：答错不再直给解析，先给第 1 级引导（「这题在问什么？你先试了哪条路？」），
  可逐级升级到「指位置 → 命名构造 → 给骨架 → 揭示答案 + 回述题」；第 1–4 级经泄漏自检，
  **不含正确答案 / 选项字母 / 关键数值**（`shared/hint-ladder.js` + Core `HintLadder`
  共用 `eval/golden/hint-ladder.json`）。
- **错因链与恢复路径**：答错时沿先修边回溯根因（深度 2、防环），给出可点击的错因链与 ≤5 步恢复路径，
  只推 1 步进今日任务；只讲「练什么」，不改分数与销账（`shared/diagnosis.js` + Core `Diagnosis/`）。
- **Bloom 认知层**：题库升 schema v3，115 题全部标注 `bloom_level`（1 Remember / 2 Understand / 3 Apply / 4 Analyze）；
  同一节点不跳级、Apply 卡住留在 Apply、层级上限 4。
- **Rails 护栏**：危机词 / 敏感词 / 注入 / 禁词 / 证据 / 工具参数收拢为 input / dialog / retrieval / output / tool 五类 rail，
  只检查不生成、本地规则优先（模型兜底默认关）、护栏不自激；红队基准 62 条（`scripts/rails_runner.js`）。
- **缓存纪律**：模型调用缓存键 = sha256(输入) + 模型 + 提示版本 + 参数指纹，**键里不含用户明文**
  （`scripts/verify_cache_keys.py`）；命中不重复出网，缓存可整片清除。
- **图谱本体与互操作**：图包带 `ontology.json` 关系类型与节点 kind 规范（旧自由文本边映射不到记 legacy 不判红）；
  导出层下沉 `shared/graph-export.js`，新增 GEXF / GraphML 导出供外部工具审图。

## 5. 核心公式

```text
score = min( 0.50·know + 0.30·retention + 0.20·prereqSupport , 0.55+0.45·min(prereq) )
know   = 0.85·Beta(成功,失败) + 0.15·(conf/5)
retention = exp(-age/S);  S = 2.5·(1+0.45·streak)·(1+0.25·ln(1+reps))

impact = 0.55 · σ((sf-0.55)·8) · σ((0.50-st)·8) · w · cross · (1+0.12·ln(1+下游)) · (1+0.08·ln(1+freq))
cross  = 1.0 | 1.15 (transfer_gap)；命中 freq>0 ∧ impact≥0.08

销账 ⇔ 近期连续 2 次达标 ∧ 累计 ≥3 次；Weighted=0.7·acc+0.3·(conf/5)≥0.65
```

实现位于 `src/AstralPath.Core/`，纯函数，1e-6 金样对拍。这几个数字只能由公式算出，LLM 不得改写；`cleared` 只能由 `SaleStateMachine` 写入。

## 6. 系统架构

```text
AstralPath.Core/          纯函数：公式 / 图 / OCR / 画像 / 销账 / 计划
AstralPath.Api/           ASP.NET Core（Web 与 Windows 共用）
AstralPath.Desktop/       WebView2 壳
AstralPath.Native/        Android WebView 壳（已上架）
AstralPath.NativeApp/     原生安卓端（Kotlin/View 体系，无 WebView；构建见其 README）
AstralPath.Monolith/      无微服务 Windows 壳（Setup-2.7.0）
AstralPath.Persistence/   Postgres（默认）+ memory 回退
tests/                    Core 114 · Persistence 8 · Desktop 50 · Api 70 · Eval 2（合计见 §7，由 scripts/verify_metrics.py 自动对拍）
```

> 已停用的历史方案（旧 Java 壳、Avalonia 壳、微服务空壳等）统一归档在 `attic/`，不参与构建，见 `attic/README.md`。

持久化默认走 PostgreSQL 加 pgvector（`Persistence:Mode=postgres`），连接串可用 `Persistence__ConnectionString` 覆盖，连不上且 `AllowMemoryFallback=true` 时降级到内存实现。

## 7. 测试与门禁

| 套件 | 通过 | 说明 |
|---|---|---|
| Core.Tests | <!-- metrics:tests-Core -->181<!-- /metrics:tests-Core -->/181 | score、impact、sale、计划、图谱、走读金样（1e-6）与画像、智能体 v3、六类判题与出题协议回归 |
| Persistence.Tests | <!-- metrics:tests-Persistence -->8<!-- /metrics:tests-Persistence -->/8 | Postgres 与 InMemory 双模式 |
| Desktop.Tests | <!-- metrics:tests-Desktop -->50<!-- /metrics:tests-Desktop -->/50 | Avalonia 原生 UI 绑定与导航 |
| Api.Tests | <!-- metrics:tests-Api -->83<!-- /metrics:tests-Api -->/83 | 上传、解析、诊断、计划、agent 与 P0/P1 回归 |
| Eval.Tests | <!-- metrics:tests-Eval -->10<!-- /metrics:tests-Eval -->/10 | 合成数据回归 + 模拟学习者评测 + 参数标定 |
| Mcp.Tests | <!-- metrics:tests-Mcp -->25<!-- /metrics:tests-Mcp -->/25 | 本地 MCP 协议、10 工具、同意门与审计日志 |
| 合计 | <!-- metrics:tests-Total -->357<!-- /metrics:tests-Total -->/357 | 零回归（原 MobileCore 84 例跑在陈旧 Core 分叉上，已随档移除） |

表中数字由 `scripts/verify_metrics.py` 从代码与登记表自动对拍（`<!-- metrics:* -->` 标记），漂移即 CI 红。

一键验收：

```powershell
pwsh -NoProfile -File scripts\verify_all.ps1     # <!-- metrics:gate-steps -->85<!-- /metrics:gate-steps --> 步 + 2 设备条件步 ALL GREEN
```

脚本覆盖常量对齐、公式常量生成区（`K` 由 `FormulaConstants.cs` 注入）、意图表六方对拍（<!-- metrics:agent-intents -->26<!-- /metrics:agent-intents --> 意图，危机词 <!-- metrics:crisis-words -->19<!-- /metrics:crisis-words --> 个）、公式跨语言对拍、前端脚本语法、XSS 黄金用例（14 例）、共享内核双跑等价、生成区一致性（45 区）、状态分片黄金用例（10 例）、试卷/教材文本/智能体路由/计划调度黄金用例（29 例）、第三轮新增的提示阶梯/错因链/Bloom 层级/Rails 红队/缓存键/图谱导出金样（JS 与 C# 共用同一份 fixture）、零空 catch（151 个 .cs 文件）、命名规范扫描、三端 HTML 同源、图谱性能预算、覆盖率阈值与 `dotnet format` / eslint 风格门禁。

持续集成在 `.github/workflows/ci.yml`，每次 push 与 PR 自动跑构建、测试与上述门禁；覆盖率已是硬门禁（行 ≥50% / 分支 ≥40%，低于阈值即红），另有两个独立作业：Android 打包验证与 Playwright 浏览器冒烟。首次启用时 CI 红了三处，均已修复：OcrHost 的 tessdata 兜底路径缺存在性检查、Windows runner 控制台 cp1252 导致中文输出崩溃、生成块比对未归一换行。

## 8. 开发者指南

```powershell
# 环境
dotnet --version        # ≥ 10
dotnet workload list    # android
java -version           # 17（打包 APK）

# 跑 API（可选全功能模式）
dotnet run --project src/AstralPath.Api --urls http://127.0.0.1:5190

# 打 Android APK（路径必须纯 ASCII，否则 AAPT2265）
$env:JAVA_HOME="C:\Temp\jdk-17"
& "C:\Gradle\bin\gradle.bat" -p src/AstralPath.Native assembleRelease
# 原生安卓端（无 WebView；独立 Gradle 工程，构建说明见 src/AstralPath.NativeApp/README.md）
& "C:\Gradle\bin\gradle.bat" -p src/AstralPath.NativeApp assembleDebug testDebugUnitTest

# 打 Windows 单体安装包
dotnet publish src/AstralPath.Monolith -c Release -r win-x64 --self-contained -o src/AstralPath.Monolith/publish
& "C:\Program Files\Inno Setup 7\ISCC.exe" src/AstralPath.Monolith/setup-monolith.iss
```

NuGet 报 `path1=null` 时，补齐 `PROGRAMDATA`、`PROGRAMFILES(X86)`、`ALLUSERSPROFILE` 三个环境变量，并设 `CheckEolWorkloads=false`。

前端共享代码的单一来源在 `shared/`，页面内联副本由 `python scripts/gen_frontend_regions.py` 刷进 `deploy/monolith-web/index.html` 的生成区，`--check` 是 CI 门禁。改完生成区要跑 `scripts/sync-monolith-html.ps1` 同步三端镜像，并重打 `scripts/build-single.py` 里的 `EXPECTED_MD5`（必须小写）。

单文件构建额外依赖 `deploy/monolith-web/ort-runtime/` 下的 `ort.min.js` 与 `ort-wasm-simd-threaded.wasm`（LFS 管理），构建脚本会把它们内联进产物，产物内不再出现任何外部 `src`/`href`。页面调试信息统一收在 `?debug=1` 隐藏面板，默认界面不显示工程术语。

前端门禁：`npm ci` 后 `npm run lint`（eslint），C# 侧 `dotnet format whitespace AstralPath.slnx --verify-no-changes`。

## 9. 四人分工

| 角色 | 负责 |
|---|---|
| P1 | 文案、禁词、危机词、隐私、演示脚本 |
| P2 | 公式、Core、API、金样 |
| P3 | 图包、题库、金样、工具链、验收脚本 |
| P4 | 单文件 UI、安卓壳、Windows 安装包 |

分工边界与交接方式由团队内部维护；仓库只保留可执行代码与门禁，不再附带一次性文档。

## 10. 演示账号与伦理

演示账号是 `demo@astralpath.local` / `demo123456`，另有 `demo-student-a`。

有三条红线：数字只能算出来，AI 不许改分；不发明先修边；`cleared` 只由状态机写入。

隐私上，教师侧做 k-匿名，样本少于 3 人一律抑制；危机域与敏感域不进画像；用户随时可以 opt-out（停展示），也可以 purge（画像数据彻底删除，删除彻底性有验证用例证明）。危机词命中时只做安抚与转人工，不评价学生。

AI 是可选增强、默认全本地：发布产物不内置任何密钥，未配置密钥时所有回答由本地公式生成；配置密钥只代表「有通道」，还要在账户页显式同意云端调用才会出网（默认关，fail-closed）。联网检索同样默认关，开启后查询词才会发往第三方搜索/百科；危机词与禁用词即使全开也一律不出设备。

## 11. 变更记录

每条变更的四要素（默认值 / 迁移影响 / 回滚 / 平台可用性）以本表为准（独立 CHANGELOG 文档已随仓库文档精简移除）；下表只保留近三版摘要。

**近三版摘要**
- 2.7.0（2026-12-20）：学习循环深度优化（六类题型 + 确定性判题、学途里程 / 每日目标 / 月历 / 12 成就、星穹挑战练习轨、计划路径视图、分享接收 + 拍照直入 + 候选题先看再存、多厂商模型预设 + 严格 JSON 出题协议）。
- 2.7.0（2026-12-18）：本地 MCP 服务器（10 工具 + 同意门 + 审计 + 不出网）、作业系统 JobRunner（SSE 进度 / 取消 / 断点续跑）、不可信内容边界（威胁模型 T24）、复杂度棘轮、CI 路径过滤 + `run-ci` 标签门控。
- 2.7.0（2026-12-09）：全链路审计修复（演示密钥出库、计划器跨端契约、Web 返回键、联网检索默认关）。

| 版本 | 日期 | 要点 |
|---|---|---|
| 2.7.0 深度优化（借鉴 Panache 方案） | 2026-12-18 | 按《知债星穹学途-深度优化方案》落地：① 本地 MCP 服务器 `src/AstralPath.Mcp`（stdio、10 工具、consent_token 门、审计日志、无 set_cleared、不出网，`tests/AstralPath.Mcp.Tests` 25 条，壳 `--mcp`）；② 作业系统 `src/AstralPath.Api.Core/Jobs`（`POST /v1/jobs`、`GET /v1/jobs/{id}/events` SSE 心跳、cancel / resume、FileJobStore 原子落盘、检查点续跑，`scripts/verify_jobs.py` + 11 条测试）；③ 不可信内容边界 `shared/untrusted.js`（UNTRUSTED 分隔包裹 + GUARD_RULE + 叙事引用闸，红队 RT-06）；④ 复杂度棘轮（`scripts/code_metrics.py` + 基线 + 门禁）；⑤ CI 路径过滤 + `run-ci` 标签 + docs 作业（`scripts/verify_ci_paths.py`）；⑥ CHANGELOG / 发布说明模板 / 能力矩阵 / 威胁模型 T24–T27 |
| 2.7.0 全链路审计修复 | 2026-12-09 | 按第三方全链路审计方案逐项落地：① 演示密钥出库（源码/三端镜像 `__AP_EMBED__=null`，新增 `scripts/demo_key.py` 与零密钥门禁）；② 计划器跨端契约（`eval/golden/plan-cross.json` + `verify_plan_cross.py` + C# `PlanCrossTests`，并修出 C# 计划器 K4 同日顺序缺陷）；③ README/交付物版本叙事对齐 2.7.0 并入门禁；④ Web 返回键接入 history（`shared/view-history.js`，前进/后退动画方向联动）；⑤ e2e 三条闭环链路 + 返回键（`e2e/flows.spec.js`）纳入 `verify_all`；⑥ 联网检索默认关、与云端授权同粒度并在威胁模型新增 T23；⑦ 课程包 JSON 导入入口与数据导入恢复（`shared/course-import.js` / `shared/data-portability.js`），销账进度提示说人话 |
| 2.7.0 更新与整治 | 2026-11-21 | 新增全端检查更新（更新源默认 GitHub Release）：Web 检查+跳转、Windows 壳应用内下载并核验 checksums.sha256 后经确认安装、安卓/鸿蒙检查+跳转发布页；页面 AI 味整治（token 化配色、间距栅格、圆角三档、渐变与 emoji 清零）；原生端（安卓/鸿蒙）像素级对齐 Web 设计基准并重构图谱交互；新增 T22 威胁条目与 verify_tokens 门禁 |
| 2.6.0 字体 | 2026-11-20 | 全项目 HTML 字体栈改用 MiSans 优先：项目实际字符集的 310KB 子集内联进单文件（离线可用），完整 8.2MB 字体外链兜底生僻字；子集生成脚本可复跑；单文件 33,481,690 字节仍在 35MB 预算内 |
| 2.6.0 OCR 引擎 | 2026-11-19 | 宿主 RapidOCR 3.9.2 → 3.9.3.dev16（本地仓库，含 v3.10.0 修复）；修复两处导致 OCR 脚本无法导入的语法笔误；新增版本与语法门禁；A/B 实测零回归 |
| 2.6.0 OCR 模型 | 2026-11-19 | 核查确认中文 traineddata 已是官方 fast 最新版；A/B 实测 fast CER 0.0000 优于 best 0.1395，且 best 体积超单文件余量，故保持 fast 并新增档位门禁防误换 |
| 2.6.0 OCR 引擎 | 2026-11-19 | 浏览器 OCR 引擎 tesseract.js 5.1.1 → 6.0.1、core 5.1.1 → 6.0.0（选 6.x 稳定线），训练数据保持 tessdata_fast 不变；内联补丁改跨版本通用正则；单文件产物 33,069,426 字节，全量门禁 ALL GREEN |
| 2.6.0 实时拍照 | 2026-11-17 | Web 端拍照改为连拍三帧选最清晰（2560px 上限）；Android WebView 补相机权限桥与 `image/*` 文件选择，鸿蒙原生相机路径保留；新增 OCR 质量度量框架（CER + 结构正确率）与四项黄金用例；实施计划见 `docs/实时拍照与OCR加速实施计划.md` |
| 2.6.0 工程化阶段八 | 2026-11-24 | 合规与可用性补课（对照外部审计方案逐条核验后实施）：① 版权数据出库——`kg-deep-test` / `ocr-ground-truth` / `ocr-full-compare` / `ocr-compare` 不再入库，新增合成 fixture `eval/kg-fixtures/` 与 `DATA_SOURCES.md`，两个图谱门禁支持 `ASTRALPATH_KG_DIR` 指向本地真实数据；② 个人绝对路径全仓清零（RUNBOOK、tools、tests、wiki、C# 运行时、归档脚本，含 `-Knowledge-Debt` 错拼输出目录）；③ 清理 `contracts/golden/` 5 份无消费方的 v1 重复金样（公式金样统一在 `eval/golden/`）；④ 新增计划导出 `.ics`（`shared/plan-ics.js`，RFC 5545，金样 9 例）；⑤ `verify_metrics` 增加门禁步数自动对拍 |
| 2.6.0 工程化阶段六 | 2026-11-17 | 教育有效性与内容管线补课：模拟学习者评测管线（合成 ACT-R 学习者 + impact-v2/随机/SM-2/BKT 四策略对比，Eval.Tests 2→7）；题目曝光控制与降温（`shared/question-exposure.js`，冷却防重复 + 权重降温 + 金样 9 例）；教材→图包一键生成（`tools/mindmap_to_graphpack.py` + 回归金样）；补齐两个一直空转的门禁（`verify_graph.py` / `verify_bank.py`，并修掉图包 7 条无 why 边）；opt-out 补彻底删除（purge）与删除彻底性验证（威胁模型 T21）；体积预算棘轮门禁；README 数字口径修复。验收脚本扩至 48 步 |
| 2.6.0 工程化阶段五 | 2026-11-13 | 借鉴 SidebarDiagnostics：状态默认值收敛到 `shared/store.js` 的 `DEFAULTS` 单一表（新增字段零迁移脚本，配黄金用例与门禁）；Windows 单体壳补 PerMonitorV2 DPI 声明并与 Desktop 壳对齐（配一致性门禁）。验收脚本扩至 47 步 |
| 2.6.0 工程化阶段四 | 2026-11-11 | 发布版本单一事实源（`Directory.Build.props` + `verify_release_version.py`）、威胁模型活文档（`THREAT_MODEL.md` + 门禁）、云调用显式同意与出口守卫、模型输出注入拦截、发布哈希清单与校验；新增 issue/PR 模板与两份端上子树约定；图谱测试自给自足（5 项断言真跑通过） |
| 2.6.0 工程化阶段三 | 2026-10-25 至 26 | 单文件产物零外部依赖（ORT 运行时内联）；公式常量改由 C# 源生成；覆盖率转为硬门禁；图谱性能预算、`dotnet format` 与 eslint 入 CI；教材文本、智能体路由与计划调度分别下沉 `shared/` 并建黄金用例；首页工程信息收进 `?debug=1` 调试面板 |
| 2.6.0 | 2026-10-17 | 版本号全量统一（前端、C# 程序集、gradle、iss、微服务 tag、文档口径）；双端安装包经 GitHub Release v2.6.0 发布；构建链加签名环境自动加载与 tessdata 自动保障，双端打包可零人工干预自愈 |
| 2.6.0 工程化阶段一 | 2026-10-18 | CI 流水线与静态门禁（脚本解析级检查、跨站脚本黄金用例、零空 catch）；前端共享代码收敛到 `shared/` 单一来源；编排意图对拍由三方扩到六方，26 意图一致 |
| 2.6.0 工程化阶段二 | 2026-10-18 至 19 | 密钥信封 v2（轮换与吊销）；本地状态五分片存储，旧数据自动迁移留底；意图路由器 479 行拆到 281 行；运行期诊断环形缓冲与 `/health/ready`；前端构建合并，生成区加一键构建 |
| 2.6.0 纯前端同步 | 2026-10-19 | 主仓库前端改造反向移植到纯前端源目录，两树的 `index.html` 与自包含单文件产物逐字节一致 |
| 2.6.0 CI 修复 | 2026-10-19 | 修 OcrHost tessdata 兜底存在性检查、Windows runner 强制 Python UTF-8、生成块比对归一换行，CI 恢复全绿 |
| 2.5.0 | 2026-10-10 至 15 | AI 计划官与债务解读，K1 至 K5 合约引擎；试卷作业错题直拍识别与多格式导入；教师只读学情视图与作业单互传；内置演示密钥；思维链流式呈现与垫题秒出 |
| 2.2.0 | 2026-09-25 至 28 | RapidOCR 生产管线接入，三端 MLP 抽样验收 12 本 PDF 通过，算法 v3 与画像、智能体 v3 落地，审计修复与重构落地，测试 235 项全绿 |
| 2.0.0-algo-v2 | 2026-09-24 | score-v2、impact-v2、sale-v2，图谱 v2，OCR v2，画像 v2，100 题库与 34 节点 74 边图包，Postgres 默认持久化，Avalonia 原生 UI，无微服务单体版 |
| 1.4.x 至 1.5.0 | 2026-09 | 智能体接真实学情，启动预热，上传分片，WebView 同构壳，商店签名 |

---

© 2026 知债：星穹学途四人团队
