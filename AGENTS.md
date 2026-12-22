# AGENTS · 仓库结构与协作约定

面向在本仓库工作的开发者与 AI 助手。改代码前先读这一页，能避开绝大多数返工。

## 维护契约与事实源优先级

- **事实源优先级**：冲突时按 `scripts/` 下实际执行的门禁脚本 > 本文件 > `README.md`。
  门禁脚本是「代码说了算」的那一层，文档与之矛盾时改文档、别去削弱门禁。
- **同提交更新**：改动仓库结构、目标框架、生成区、门禁脚本、公开数字口径、
  安全/验证链路（密钥、授权、脱敏、AI 路由、产物构建）时，必须在**同一次提交**里
  更新本文件与 `THREAT_MODEL.md` 对应条目。「改了代码、文档回头再说」= 未完成的改动。
- **嵌套规则**：子树级约定写进该子树的 `AGENTS.md`（`src/AstralPath.Harmony/`、
  `src/AstralPath.NativeApp/` 各一份）。根规则全库适用，子树规则只加增量。
- **新增文档前先问**：有没有旧文档可改。本仓库承重文档在根目录，`docs/` 已删除
  （ADR-0002 随措辞整改移除，其结论已收敛进本文件与 README §8）。

## UI 设计约束（四端统一）

- **唯一规范**：`scripts/verify_design_tokens.py`（Material Design 3 × Mochi Compose 的机器可判形式；
  独立设计规范文档已随仓库文档精简移除，门禁即事实源）。新建页面/组件前先读它，不凭感觉定圆角和动效。
- **形状**：只允许九档 `4/8/12/16/20/28/32/48/胶囊`；卡片 16、面板 28、外壳 32；
  容器内元素同心（内圆角 = 外圆角 − 内边距）。禁止 10/18/36 这类档间值。
- **动效**：只从八档取（page/present/pop/control/settle/bounce/press/fade），
  组件内不写数字；`prefers-reduced-motion` 必须立即完成。
- **色彩**：只用语义变量；品牌三色（章节蓝/词绿/债红）是业务语义色，不参与替换。
- **门禁**：`scripts/verify_design_tokens.py` 校验四端刻度一致，改 token 必须四端同提交。

## 仓库形状（Repo Shape）

| 目录 | 内容 | 约束 |
|---|---|---|
| `src/AstralPath.Core` | 纯函数域逻辑：公式 / 图 / OCR / 画像 / 销账 / 计划 / 智能体 | 不碰 DOM、不碰 IO；行为由金样（1e-6）锁定 |
| `src/AstralPath.Api`、`Api.Core` | ASP.NET Core（Web 与 Windows 共用） | — |
| `src/AstralPath.Api.Core/Jobs` | 作业系统（JobRunner / FileJobStore / OcrMaterialJobHandler） | 命名空间 `AstralPath.Api.Jobs`（别用 `AstralPath.Api.Core.*`，会遮蔽 `AstralPath.Core`）；门禁 `scripts/verify_jobs.py` |
| `src/AstralPath.Mcp` | 本地 MCP 服务器（stdio，`--mcp` 启动） | 只读 8 工具 + 变更 2 工具（需 consent_token）；无 set_cleared、不出网、调用写审计 |
| `src/AstralPath.Desktop`、`Monolith` | Windows 壳（WebView2） | 壳只做宿主：窗口 / 托盘 / OCR 桥，业务逻辑不进壳 |
| `src/AstralPath.Native` | Android 壳（Kotlin + WebView） | 同上 |
| `src/AstralPath.Shared` | Avalonia 视图层（Desktop.Tests 覆盖） | — |
| `shared/` | 前端共享逻辑源（唯一编辑点） | 见下「前端改动铁律」 |
| `deploy/monolith-web` | `index.html`（页面源）+ 单文件构建产物 | — |
| `contracts/`、`eval/` | OpenAPI 与金样 / 评测资产 | 公式金样只在 `eval/golden/`；`contracts/golden/` 只放 xss / redteam / ocr 三份契约，见其 README |
| `graph-packs/` | 内容包（`pack.json` 清单规范见包内 README） | — |
| `scripts/`、`tools/` | 门禁与构建脚本 / Python 工具链 | — |
| `attic/` | 停用代码档案馆 | 不参与构建；复活用 `git mv` 回原位 |
| `THREAT_MODEL.md` | 威胁模型（活文档，改验证逻辑必须同提交更新） | 由 `scripts/verify_threat_model.py` 校验 |

## 前端改动铁律

1. **唯一编辑点**：改 `shared/*.js` 或 `deploy/monolith-web/index.html`，然后跑
   `powershell -File scripts/sync-monolith-html.ps1` 同步到 Windows / Android 两份镜像。
   手改镜像 = 门禁必红。
2. **生成区**：`shared/` 经 `scripts/gen_frontend_regions.py` 内联进页面
   `/* AP:BEGIN … DO NOT EDIT */` 标记内。标记内不要手改；新增共享模块时在
   `gen_frontend_regions.py` 的 REGIONS 登记，并在页面插入标记对后跑一次生成器。
3. **棘轮**：`scripts/verify_inline_js.py` 限制手写内联 JS 行数（只许降不许涨）。
   新逻辑一律进 `shared/`，页面里只留最少量胶水；每搬完一段就手动下调上限。
4. **XSS**：页面动态插值用 `esc()`；新 DOM 构建优先 `textContent/createElement`。

## 数字与文案

- 意图数 / 危机词 / 测试数等公开数字由 `scripts/verify_metrics.py` 从代码与
  `tools/agent-intents.json` 自动对拍（README 中 `<!-- metrics:* -->` 标记）。
  改了表或测试数后：先跑一次不带 `--check` 的 `verify_metrics.py` 回写 README，再提交。
- 用户可见文案不出现内部术语（版本号、接口地址、存储实现等）；工程排查信息进
  `?debug=1` 调试面板。

## 门禁与验证

```powershell
pwsh -NoProfile -File scripts/verify_all.ps1     # 全量（CI 同款，含 release-version 与 threat-model）
node scripts/store_runner.js                      # 单跑某个金样 runner
python scripts/verify_metrics.py                  # 数字回写
python scripts/build-single.py                    # 重建 17MB 单文件产物（会校验基座 md5）
```

约定：新增纯逻辑模块时，同时交付一个 `scripts/<name>_runner.js` 金样用例并在
`verify_all.ps1` 登记；改 C# 壳后至少 `dotnet build src/AstralPath.Monolith` 过一遍。

## 最小有用证据矩阵（改什么，跑什么）

| 改动类型 | 最小证据 |
|---|---|
| JS 常量/词表 | `verify_constants` + `verify_agent_intents`（词表还涉及鸿蒙方对拍） |
| shared/ 模块 | 对应 runner（如 `store_runner.js`）+ `check-js` + `frontend-regions` |
| 页面交互 | `npx playwright test`（演示链路两条） |
| 公式/调度 | `plan_scheduler_runner.js`（金样源在 shared，先改 JS 侧） |
| C# 逻辑 | `dotnet test`（对应套件）+ `dotnet format --verify` |
| C# 壳 | `dotnet build src/AstralPath.Monolith` + 手工冒烟 |
| 样式/HTML | `sync-monolith-html` md5 一致 + 单文件重建基线 |
| 公开数字 | `verify_metrics.py`（先回写 README 再提交） |
| 发布版本号 | `verify_release_version.py`（单一事实源是 `Directory.Build.props`；打包脚本开头也会拦） |
| 更新链路 | `updater_runner.js` + `verify_release_manifest.py`（T22/T19）+ 同提交更新 `THREAT_MODEL.md` |
| 威胁模型 / 安全链路 | `verify_threat_model.py` + 同提交更新 `THREAT_MODEL.md` |
| 默认配置 / DPI | `verify_defaults.py`、`verify_dpi.py`（新增状态字段 / 新增 Windows 壳时必跑） |
| 实时拍照 / OCR 质量 | `verify_camera.py`、`camera_runner.js`、`scripts/ocr_quality.py`（改动相机或 OCR 金样时必跑） |

## 架构地图（Architecture Map）

一句话说清每个子系统的职责。改动跨子系统时，先确认边界没被打破：

| 子系统 | 位置 | 职责一句话 |
|---|---|---|
| `AstralPath.Core` | `src/AstralPath.Core/` | 纯函数域逻辑：公式 / 图 / 判题 / 画像 / 销账状态机 / 护栏 / 诊断。**不碰 DOM、不碰 IO**（门禁 `verify_architecture.py`） |
| `AstralPath.Api`(+`.Core`) | `src/AstralPath.Api/`、`src/AstralPath.Api.Core/` | HTTP 端点与作业系统（SSE / 取消 / 续跑）；**不下探宿主** |
| `AstralPath.Contracts` | `src/AstralPath.Contracts/` | 跨端数据契约 |
| `AstralPath.Services` | `src/AstralPath.Services/` | 应用服务编排（不含公式） |
| `AstralPath.Persistence` / `.Infrastructure` | `src/AstralPath.Persistence/`、`src/AstralPath.Infrastructure/` | 落盘与外部设施适配 |
| `AstralPath.Graph` | `src/AstralPath.Graph/` | 图算法库（**Core 不得引用它**） |
| `AstralPath.Shared` | `src/AstralPath.Shared/` | Avalonia 视图层（Windows 桌面壳） |
| `AstralPath.Desktop` / `.Monolith` | `src/AstralPath.Desktop/`、`src/AstralPath.Monolith/` | Windows 壳（WebView2）；**只做宿主，不做业务** |
| `AstralPath.Native` / `.NativeApp` | `src/AstralPath.Native/`、`src/AstralPath.NativeApp/` | Android 壳（Kotlin + WebView） |
| `AstralPath.Harmony` | `src/AstralPath.Harmony/` | 鸿蒙壳（ArkTS） |
| `AstralPath.Mcp` | `src/AstralPath.Mcp/` | 本地 MCP 服务器（stdio）；只读 8 工具 + 变更 2 工具（需 `consent_token`） |
| 前端共享层 | `shared/` | **前端唯一编辑点**；页面副本由 `gen_frontend_regions.py` 刷入生成区 |
| 门禁 | `scripts/` | 一键验收 `verify_all.ps1`；每个门禁都是可执行断言，不是文档承诺 |

## 快速规则（Quick Rules）

跨端改动最容易踩的几条，写在这里，改代码前扫一眼：

1. **公共 API 稳定**：已发布的接口签名、端点路径与 JSON 字段是承诺。
   要改必须同提交更新 `contracts/openapi.yaml`、CHANGELOG 与 README 的对外口径。
2. **同步 / 异步对齐**：新方法要么全同步要么全异步，不要混着给；异步方法必须支持取消。
3. **响应不镜像密钥**：任何 HTTP / MCP 响应都不得回显密钥、令牌明文或信封内容。
4. **模块级 logger，不用 `print`**：C# 用注入的 `ILogger`；不要在库里直接 `Console.WriteLine`。
5. **避免导入时副作用**：模块加载不得发起网络请求、读写文件或启动后台线程；副作用放在显式入口方法里。
6. **不新建第二套真源**：公式、判题、护栏口径只在 Core 与 `shared/` 各存一份，靠共用金样对拍，不靠复制粘贴同步。
## 代码风格

- 中文注释，写「为什么」而不是「做了什么」。
- `catch` 不许为空：要么 `Diag.Recover(ex, …)`（C#），要么记录或显式降级（JS/Py）——
  `verify_no_empty_catch.py` 会拦。
- 命名遵循 `scripts/naming_consistency.py`（全称「知债：星穹学途」，代码标识 AstralPath）。

## 代码地图（短而稳定；代码移动时同提交更新本表）

| 关键符号 | 位置 | 角色 |
|---|---|---|
| `Version`（唯一事实源） | `Directory.Build.props` | 全仓版本号；csproj 不许再写死 |
| `esc()` / `safeRich()` / `sanitizeUrl()` | `shared/safe-dom.js` | DOM 注入防线；XSS 黄金用例的对拍对象 |
| MiSans 字体子集 | `assets/MiSans-subset.ttf`、`scripts/gen_font_subset.py` | 从项目字符集生成；改页面文字后重跑生成脚本并重建单文件 |
| `APStore` 分片存储 | `shared/store.js` | 五分片 + schema 版本 + 旧键迁移留底 |
| `APExposure` 曝光控制 | `shared/question-exposure.js` | 选题降温 + 冷却防重复；曝光计数挂状态 `exposure`（answers 分片） |
| `APCat` 冷启动诊断 | `shared/cat-diagnosis.js` | CAT 式信息量选题 + 停测；知识态从作答日志推导，零新增状态 |
| `APGraphCache` 图谱查询缓存 | `shared/graph-cache.js` | 按修订号缓存邻接表/标题/先修/得分/下游量，scanDebts 在此组装（公式件由页面注入）；`save() → invalidateDebts() → invalidate()` 统一失效，金样 GC-01…09 |
| 示例教材数据 | `shared/sample-book.js` | 演示链路唯一数据源；纯数据模块（省内联棘轮预算），经 `window.APSampleBook.book()` 供页面调用 |
| `APReport` 学习轨迹 | `shared/learn-report.js` | 近 7 天作答统计纯函数（从 S.logs 推导，零新增状态），金样 LR-01…05 |
| `APPlanIcs` 日历导出 | `shared/plan-ics.js` | 14 天计划 → .ics（RFC 5545，浮动本地时间 + 75 字节折行） |
| `DEFAULTS` / `withDefaults()` | `shared/store.js` | 状态默认值**单一来源**；新增状态字段只改此处，不写逐字段迁移脚本 |
| `CRISIS` 词表 / 意图路由 | `shared/core.js`、`shared/agent-router.js` | 危机最高优先级、授权前置、负例拦截 |
| 云调用与输出脱敏 | `shared/integrations/p2-ai-integration.js` | 离线/危机词/禁用词不走云；数字只引用系统上下文 |
| 内置演示密钥 | `deploy/monolith-web/index.html` 的 `__AP_EMBED__` / `__AP_REVOKED__` | AES-GCM 密文分片 + 吊销清单；明文不落文件 |
| 三镜像同步 | `scripts/sync-monolith-html.ps1` | Web/Windows/Android 三端同源 |
| 生成区 | `scripts/gen_frontend_regions.py` | `shared/` → 页面 `AP:BEGIN` 标记，禁手改 |
| 单文件产物基线 | `scripts/build-single.py` 的 `EXPECTED_MD5` | 改基座须重打基线 |
| 公式真源（C#） | `src/AstralPath.Core/` | 与 `shared/core.js` 双端对拍 |
| 分层契约 | `scripts/verify_architecture.py` | Core 纯净 / API 不下探宿主 / 壳不做业务 |
| 威胁模型 | `THREAT_MODEL.md` | 覆盖状态 + 证据路径 + 日期化变更记录 |
| 不可信内容边界 | `shared/untrusted.js` | 教材 / OCR 文本进 LLM 载荷前 `wrap()` 套 `<<<UNTRUSTED:…>>>`；system 拼 `GUARD_RULE`；叙事用 `hasInjection` 做引用闸（威胁模型 T24，红队 RT-06） |
| 作业系统 | `src/AstralPath.Api.Core/Jobs/JobRunner.cs`、`Controllers/JobsController.cs` | `POST /v1/jobs`、`GET /v1/jobs/{id}`、`GET /v1/jobs/{id}/events`（SSE）、cancel / resume；检查点续跑；落盘 `<数据目录>/jobs` |
| 本地 MCP 工具目录 | `src/AstralPath.Mcp/McpToolCatalog.cs`、`McpConsent.cs` | 10 工具固定清单 + consent_token 校验 + 审计日志（T25/T26） |
| 复杂度棘轮 | `scripts/code_metrics.py`、`eval/code-metrics-baseline.json` | 只许降不许涨；`scripts/verify_complexity_budget.py` 门禁 |
| 四端能力矩阵 | `scripts/verify_capability_matrix.py` | 文档 `docs/capability-matrix.md` 已移除；文档缺席时门禁显式 SKIP，恢复文档即自动启用 |
| 检查更新（Web/金样） | `shared/updater.js`、`scripts/updater_runner.js` | 更新源默认 GitHub Release；Web 只检查+跳转，纯函数金样 UP-01…UP-10 |
| 更新器（Windows 壳） | `src/AstralPath.Monolith/UpdateService.cs`、`src/AstralPath.Core/Updates/UpdateComparer.cs` | 应用内下载 Setup 并核验 checksums.sha256 后经确认安装；版本比较纯函数在 Core |
| 一键门禁 | `scripts/verify_all.ps1` | 本地与 CI 同款；新门禁必须在此登记 |
| 提示阶梯 | `shared/hint-ladder.js`、`src/AstralPath.Core/Coach/HintLadder.cs` | 五级提示阶梯；1–4 级不含答案（`leakCheck` 门禁），第 5 级揭示并附回述题；金样 `eval/golden/hint-ladder.json` |
| 首答质量 | `shared/selectors.js` 的 `firstAnswerQuality()` | 只读派生「一次答对 / ≥3 级提示后答对 / 靠提示占比」；数据来自作答日志的 `hint` 字段 |
| 错因链 / 恢复路径 | `shared/diagnosis.js`、`src/AstralPath.Core/Diagnosis/*` | 沿先修边 BFS（深 2）定位根因 + ≤5 步恢复路径；只讲「练什么」，不改分数与销账 |
| Rails 护栏 | `shared/rails.js`、`src/AstralPath.Core/Agent/Rails.cs` | input/dialog/retrieval/output/tool 五类 rail，只检查不生成；本地规则优先、模型兜底默认关；自激防护 |
| Bloom 认知层 | `shared/bloom.js`、`src/AstralPath.Core/Quiz/BloomLevel.cs` | 题库 `bloom_level` ∈ {1,2,3,4}；不跳级、Apply 卡住留在 Apply、层级上限 4 |
| 图谱导出 | `shared/graph-export.js` | 三元组/属性图/思维导图/大纲 + GEXF/GraphML 互操作导出（第三轮 §8.6） |
| 模型调用缓存 | `shared/llm-cache.js` | 缓存键 = sha256(输入)+模型+提示版本+参数指纹；键里无用户明文（`scripts/verify_cache_keys.py`） |
| 图包本体 | `graph-packs/*/ontology.json` | 关系类型与节点 kind 的枚举规范；旧自由文本边映射不到记 legacy 不判红 |
| AI 使用政策 | `AI_POLICY.md` | AI 辅助的披露、责任归属、内容红线与数据红线（见 `CONTRIBUTING.md` 引用） |

