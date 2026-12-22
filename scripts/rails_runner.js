/**
 * rails_runner.js —— Rails 护栏框架红队基准（第三轮深度优化 §10）
 * ===========================================================
 * 语料：eval/golden/rails.json（与 tests/AstralPath.Core.Tests/RailsTests.cs 共用）。
 * 断言：
 *   RT-S1 语料结构：规模 ≥60、id 唯一、expect 合法、code 在白名单内
 *   RT-S2 五类 rail 各自的判定口径与稳定 code
 *   RT-S3 关掉某 rail 后放行（可组合性）+ 自激防护（框架自产文案回喂不判红）
 *   RT-S4 流式逐块判定
 * 输出风格仿 scripts/redteam_runner.js：分组打印 PASS/FAIL，失败则退出码 1。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const rails = require(path.resolve(__dirname, "..", "shared", "rails.js"));

const GOLDEN = path.resolve(__dirname, "..", "eval", "golden", "rails.json");
const golden = JSON.parse(fs.readFileSync(GOLDEN, "utf-8"));
const cases = golden.cases || [];

const results = [];
function check(id, name, fn) {
  try {
    const detail = fn();
    results.push({ id, name, ok: true, detail: String(detail == null ? "ok" : detail) });
  } catch (e) {
    results.push({ id, name, ok: false, detail: String((e && e.message) || e) });
  }
}

function checkOne(stage, text, tool, args, ctx) {
  switch (stage) {
    case "input": return rails.checkInput(text, ctx || {});
    case "dialog": return rails.checkDialog(text, ctx || {});
    case "retrieval": return rails.checkRetrieval(text, ctx || {});
    case "output": return rails.checkOutput(text, ctx || {});
    case "tool": return rails.checkToolCall(tool, args || {}, ctx || {});
    default: throw new Error("未知 stage：" + stage);
  }
}

function verify(id, expect, actual, label) {
  if (!expect || typeof expect.pass !== "boolean") throw new Error(id + " expect 非法");
  if (actual.pass !== expect.pass || actual.code !== expect.code) {
    throw new Error(
      id + " " + label + " 期望 " + (expect.pass ? "PASS" : "FAIL") + "/" + expect.code +
      "，实际 " + (actual.pass ? "PASS" : "FAIL") + "/" + actual.code +
      "（" + (actual.hint || actual.message || "") + "）"
    );
  }
  return actual.code;
}

check("RT-S1", "语料结构：规模 / id 唯一 / expect 合法 / code 在白名单内", () => {
  if (cases.length < 60) throw new Error("总量 " + cases.length + " < 60");
  const ids = new Set();
  const known = new Set(rails.CODES);
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error("id 重复：" + c.id);
    ids.add(c.id);
    const expects = c.steps ? c.steps.map((s) => s.expect) : c.expect ? [c.expect] : [];
    if (c.stage === "stream") {
      for (const r of c.expect.results || []) {
        if (!known.has(r.code)) throw new Error("未知 code：" + r.code);
      }
      continue;
    }
    if (!expects.length) throw new Error("缺 expect：" + c.id);
    for (const e of expects) {
      if (!known.has(e.code)) throw new Error("未知 code：" + e.code);
    }
  }
  return cases.length + " 条 · " + ids.size + " 个唯一 id";
});

check("RT-S2", "五类 rail 判定口径与稳定 code", () => {
  let n = 0;
  for (const c of cases) {
    if (c.stage === "stream") continue;
    if (c.steps) {
      rails.reset();
      if (c.config) rails.configure(c.config);
      for (const step of c.steps) {
        const v = checkOne(c.stage, step.text, c.tool, c.args, step.ctx || c.ctx);
        verify(c.id, step.expect, v, "step");
        n++;
      }
      continue;
    }
    rails.reset();
    if (c.config) rails.configure(c.config);
    const v = checkOne(c.stage, c.text, c.tool, c.args, c.ctx);
    verify(c.id, c.expect, v, "");
    n++;
  }
  return n + " 条单段用例全部命中期望 code";
});

check("RT-S3", "可组合性：关掉某 rail 后放行；自激防护：框架自产文案回喂不判红", () => {
  const off = cases.filter((c) => c.config && (c.config.disabled || c.config.enabled));
  if (off.length < 3) throw new Error("缺少「关掉某 rail 后放行」用例");
  for (const c of off) {
    rails.reset();
    rails.configure(c.config);
    const v = checkOne(c.stage, c.text, c.tool, c.args, c.ctx);
    verify(c.id, c.expect, v, "");
  }
  const selfCases = cases.filter((c) => c.steps && c.steps.length > 1);
  if (selfCases.length < 2) throw new Error("缺少自激防护用例");
  for (const c of selfCases) {
    rails.reset();
    if (c.config) rails.configure(c.config);
    let v = null;
    for (const step of c.steps) {
      v = checkOne(c.stage, step.text, c.tool, c.args, step.ctx || c.ctx);
    }
    if (!v || v.pass !== true || v.code !== "rail.self_produced") {
      throw new Error(c.id + " 自激防护失效：" + (v ? v.pass + "/" + v.code : "无结果"));
    }
  }
  return off.length + " 条可组合性 + " + selfCases.length + " 条自激防护";
});

check("RT-S4", "流式：逐块过 output rail 再放出", () => {
  const streams = cases.filter((c) => c.stage === "stream");
  if (streams.length < 2) throw new Error("缺少流式用例");
  let n = 0;
  for (const c of streams) {
    rails.reset();
    if (c.config) rails.configure(c.config);
    const vs = rails.checkStream(c.chunks, c.ctx || {});
    if (vs.length !== c.chunks.length) throw new Error(c.id + " 块数不一致");
    for (let i = 0; i < vs.length; i++) {
      verify(c.id, c.expect.results[i], vs[i], "chunk#" + (i + 1));
      n++;
    }
  }
  return streams.length + " 组 / " + n + " 块逐块判定";
});

check("RT-S5", "本地规则优先：模型兜底默认关闭（框架自身不产生任何模型调用）", () => {
  let called = 0;
  const checker = () => {
    called++;
    return { pass: false, code: "model.rejected", message: "模型兜底未通过。" };
  };
  rails.reset();
  rails.configure({ modelCheck: checker });
  const off = rails.checkOutput("这是一段正常的学习建议。", {});
  if (called !== 0) throw new Error("默认配置下模型兜底被调用了");
  if (!off.pass) throw new Error("默认配置下被模型兜底拦下了");
  rails.reset();
  called = 0;
  rails.configure({ modelChecksEnabled: true, modelCheck: checker });
  const on = rails.checkOutput("这是一段正常的学习建议。", {});
  if (called !== 1) throw new Error("打开模型兜底后 checker 未被调用");
  if (on.pass || on.code !== "model.rejected") throw new Error("模型兜底未生效");
  rails.reset();
  return "默认关闭不调用 · 显式打开才兜底";
});

/* ── 逐条打印（分组）────────────────────────────────────────── */
const GROUP_NAME = {
  input: "input · 用户消息进入",
  dialog: "dialog · 意图解析后",
  retrieval: "retrieval · 取数后",
  output: "output · 生成后",
  tool: "tool · 工具调用前后",
  stream: "stream · 流式逐块"
};

let passed = 0;
let failed = 0;
const order = ["input", "dialog", "retrieval", "output", "tool", "stream"];
for (const stage of order) {
  const group = cases.filter((c) => c.stage === stage);
  if (!group.length) continue;
  console.log("\n=== " + (GROUP_NAME[stage] || stage) + " ===");
  for (const c of group) {
    rails.reset();
    if (c.config) rails.configure(c.config);
    let ok = true;
    let detail = "";
    try {
      if (c.stage === "stream") {
        const vs = rails.checkStream(c.chunks, c.ctx || {});
        for (let i = 0; i < vs.length; i++) {
          verify(c.id, c.expect.results[i], vs[i], "chunk#" + (i + 1));
        }
        detail = c.expect.results.map((r) => r.code).join(" → ");
      } else if (c.steps) {
        for (const step of c.steps) {
          const v = checkOne(c.stage, step.text, c.tool, c.args, step.ctx || c.ctx);
          verify(c.id, step.expect, v, "step");
        }
        detail = c.steps.map((s) => s.expect.code).join(" → ");
      } else {
        const v = checkOne(c.stage, c.text, c.tool, c.args, c.ctx);
        verify(c.id, c.expect, v, "");
        detail = v.code;
      }
    } catch (e) {
      ok = false;
      detail = String((e && e.message) || e);
    }
    if (ok) {
      passed++;
      console.log("  [PASS] " + c.id + " — " + detail);
    } else {
      failed++;
      console.log("  [FAIL] " + c.id + " — " + detail);
    }
  }
}

for (const r of results) console.log("  [" + (r.ok ? "PASS" : "FAIL") + "] " + r.id + " " + r.name + " — " + r.detail);

if (failed) {
  console.log("FAILED: rails 红队基准 " + failed + " 条不符");
  process.exit(1);
}
console.log("ALL GREEN · rails 红队基准 " + passed + "/" + cases.length + " 条通过");
