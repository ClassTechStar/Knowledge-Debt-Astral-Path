// 多厂商模型预设金样 runner（shared/model-presets.js）
// 与 C# tests/AstralPath.Core.Tests/ModelProviderPresetsTests.cs 共用 eval/golden/model-presets.json
// 用法：node scripts/model_presets_runner.js    退出码 0 = ALL GREEN
const fs = require("fs");
const path = require("path");
const P = require(path.join(__dirname, "..", "shared", "model-presets.js"));
const golden = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "eval", "golden", "model-presets.json"), "utf8"));

const fails = [];
function ok(cond, label) { if (!cond) fails.push(label); }
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${label}: got=${JSON.stringify(a)} expect=${JSON.stringify(b)}`); }

eq(P.PRESETS.length, golden.presets.length, "preset count");
for (let i = 0; i < golden.presets.length; i++) {
  const g = golden.presets[i], a = P.PRESETS[i];
  eq([a.id, a.name, a.base, a.models, a.defaultModel, a.keyHelpUrl],
    [g.id, g.name, g.base, g.models, g.defaultModel, g.keyHelpUrl], `preset ${g.id}`);
}
ok(P.allHttps(), "all builtin bases https");
ok(P.helpOk(), "all keyHelpUrl https");
eq(P.byId("deepseek").defaultModel, "deepseek-chat", "byId deepseek");
eq(P.byId("nope"), null, "byId unknown");
eq(P.matchByBase("https://api.deepseek.com/v1/"), "deepseek", "matchByBase deepseek");
eq(P.matchByBase("https://example.com/v1"), "custom", "matchByBase custom");
eq(P.matchByBase(""), "custom", "matchByBase empty");
ok(P.optionsHtml("glm").includes('value="glm" selected'), "optionsHtml selected");
// 默认仍是内置网关
eq(P.PRESETS[0].id, "mimo", "default gateway mimo");

if (fails.length) {
  console.log("FAILED: model-presets 金样不一致");
  for (const f of fails) console.log("  - " + f);
  process.exit(1);
}
console.log(`ALL GREEN · 模型预设金样一致（${golden.presets.length} 家厂商，默认内置网关）`);
