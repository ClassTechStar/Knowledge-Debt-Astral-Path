# 发布说明模板（Release Notes Template）

> 用途：每次对外发布时，用本模板把「这一版到底改了什么」写清楚，发到 GitHub Releases / 应用内更新说明。
> 唯一草稿源是 `CHANGELOG.md` 的「## 未发布」小节；`scripts/gen_release_manifest.py` 会把它原样写进 `release/RELEASE_NOTES.md`。
> 四要素缺一不可：**用户能感知的变化 / 修复 / 已知问题 / 升级注意**。写不出来就说明这一版没东西可发。

## 标题

```
知债：星穹学途 vX.Y.Z
```

## 1. 用户能感知的变化（Changed / Added）

- 用「学生/老师/家长能感知到什么」描述，不写内部实现词。
- 例：`本地 MCP：桌面端启动参数加 --mcp 后，外部 AI 工具可只读查看诊断与计划（需一次性同意码才能写记录）。`

## 2. 修复（Fixed）

- 一条一个缺陷，写清「原来的错误表现 → 现在的表现」。
- 例：`修复 计划生成后当日任务不刷新 的问题：现在生成计划立即出现在今日列表。`

## 3. 已知问题（Known Issues）

- 诚实列出未解决、未覆盖或受限的场景（平台限制、未纳入本版、降级行为）。
- 例：`Web 端不提供本地 MCP（仅 Windows 桌面壳支持）。`

## 4. 升级注意（Upgrade Notes）

- 数据迁移 / 兼容性 / 需要用户操作的事项 / 回退方式。
- 例：`状态文件 schema 不变，旧数据直接可读；无需手动迁移。`

## 5. 校验信息（Verification）

- 版本号（与 `Directory.Build.props` 的 `<Version>` 一致）：
- 产物：`release/manifest.json` + `release/checksums.sha256`（`python scripts/verify_release_manifest.py` 校验）
- 门禁：`scripts/verify_all.ps1` 全绿（步数见 README §7）

## 发布检查清单

- [ ] `CHANGELOG.md` 的「## 未发布」已改为 `## vX.Y.Z · YYYY-MM-DD`，并新开空的「## 未发布」
- [ ] `Directory.Build.props` 的 `<Version>` 已递增（与发布说明一致）
- [ ] `python scripts/gen_release_manifest.py` 已生成 `release/RELEASE_NOTES.md`
- [ ] `python scripts/verify_release_manifest.py` ALL GREEN
- [ ] `pwsh -NoProfile -File scripts/verify_all.ps1` ALL GREEN
- [ ] 发布说明四要素齐全，且没有内部代号、密钥、路径等敏感信息
