// 错因链诊断与恢复路径金样 runner（shared/diagnosis.js）
// 与 C# tests/AstralPath.Core.Tests/RootCauseTests.cs 共用 eval/golden/root-cause.json
// 用法：node scripts/root_cause_runner.js
// 退出码：0 = ALL GREEN；1 = 诊断结果与金样不一致
"use strict";
const fs = require("fs");
const path = require("path");
const diagnosis = require(path.join(__dirname, "..", "shared", "diagnosis.js"));

const golden = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "eval", "golden", "root-cause.json"), "utf8")
);

const TOL = 1e-6;   // 掌握度按 1e-6 容差对拍（与仓库其它金样同一口径）
const bad = [];

function near(a, b) {
  return Math.abs(a - b) <= TOL;
}

function cmpLink(got, want, label) {
  if (!got) {
    bad.push(label + ": 缺少节点 " + want.kpId);
    return;
  }
  if (got.kpId !== want.kpId) bad.push(label + ": kpId=" + got.kpId + " != " + want.kpId);
  if (!near(got.mastery, want.mastery)) {
    bad.push(label + ": mastery=" + got.mastery + " != " + want.mastery);
  }
  if (got.status !== want.status) bad.push(label + ": status=" + got.status + " != " + want.status);
  if (got.depth !== want.depth) bad.push(label + ": depth=" + got.depth + " != " + want.depth);
}

function cmpLinks(got, want, label) {
  if (!Array.isArray(got)) {
    bad.push(label + ": 结果不是数组");
    return;
  }
  if (got.length !== want.length) {
    bad.push(label + ": 长度=" + got.length + " != " + want.length);
    return;
  }
  for (let i = 0; i < want.length; i++) cmpLink(got[i], want[i], label + "[" + i + "]");
}

function cmpSteps(got, want, label) {
  if (!Array.isArray(got)) {
    bad.push(label + ": 结果不是数组");
    return;
  }
  if (got.length !== want.length) {
    bad.push(label + ": 长度=" + got.length + " != " + want.length);
    return;
  }
  for (let i = 0; i < want.length; i++) {
    const g = got[i];
    const w = want[i];
    const at = label + "[" + i + "]";
    if (g.kpId !== w.kpId) bad.push(at + ": kpId=" + g.kpId + " != " + w.kpId);
    if (!near(g.mastery, w.mastery)) bad.push(at + ": mastery=" + g.mastery + " != " + w.mastery);
    if (g.status !== w.status) bad.push(at + ": status=" + g.status + " != " + w.status);
    if (g.questions !== w.questions) bad.push(at + ": questions=" + g.questions + " != " + w.questions);
  }
}

function planOptsOf(c) {
  const o = c.planOpts || {};
  const opts = {};
  if (o.maxSteps != null) opts.maxSteps = o.maxSteps;
  if (o.todayCount != null) opts.todayCount = o.todayCount;
  if (o.questionsOf != null) opts.questionsOf = o.questionsOf;
  return opts;
}

for (const c of golden.cases || []) {
  const label = c.id || "?";
  const got = diagnosis.rootCause(c.kpId, c.edges, c.mastery, { depth: c.depth });

  const want = c.expect;
  if (want) {
    if (got.status !== want.status) bad.push(label + ": status=" + got.status + " != " + want.status);
    if (!got.rootCause) {
      bad.push(label + ": 缺少 rootCause");
    } else {
      cmpLink(got.rootCause, want.rootCause, label + ".rootCause");
    }
    cmpLinks(got.chain, want.chain, label + ".chain");
  }

  if (c.expectNarrate != null) {
    const text = diagnosis.narrate(got);
    if (text !== c.expectNarrate) {
      bad.push(label + ".narrate: " + JSON.stringify(text) + " != " + JSON.stringify(c.expectNarrate));
    }
  }

  if (c.expectPlan) {
    const plan = diagnosis.recoveryPath(got, planOptsOf(c));
    const p = c.expectPlan;
    if (plan.originalKpId !== p.originalKpId) {
      bad.push(label + ".plan.originalKpId=" + plan.originalKpId + " != " + p.originalKpId);
    }
    if (plan.todaySlots !== p.todaySlots) {
      bad.push(label + ".plan.todaySlots=" + plan.todaySlots + " != " + p.todaySlots);
    }
    cmpSteps(plan.todaySteps, p.todaySteps, label + ".plan.todaySteps");
    cmpSteps(plan.steps, p.steps, label + ".plan.steps");
  }
}

if (bad.length) {
  console.log("FAILED: root-cause 金样不一致");
  for (const b of bad) console.log("  - " + b);
  process.exit(1);
}
console.log(
  "ALL GREEN · root-cause 金样一致（cases " + (golden.cases || []).length + " 例）"
);
