/**
 * bloom_runner.js —— shared/bloom.js 金样 runner（verify_all / CI 调用）
 * 与 tests/AstralPath.Core.Tests/BloomLevelTests.cs 共用 eval/golden/bloom.json，
 * 保证 C# 与 Web 在 Bloom 层级标注与选题序列上同语义。
 * 退出码：0 = ALL GREEN；1 = 与金样不一致。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const bloom = require(path.join(__dirname, "..", "shared", "bloom.js"));

const golden = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "eval", "golden", "bloom.json"), "utf8")
);

/** 定序随机源：依次吐出给定序列，耗尽后恒 0（与 C# 侧同约定）。 */
function seq(values) {
  let i = 0;
  return () => (i < values.length ? values[i++] : 0);
}

function eq(a, b, what) {
  const sa = JSON.stringify(a);
  const sb = JSON.stringify(b);
  if (sa !== sb) throw new Error(`${what}：期望 ${sb}，实际 ${sa}`);
}

const bad = [];
const cases = golden.cases || [];
for (const c of cases) {
  try {
    switch (c.api) {
      case "levelOf":
        eq(bloom.levelOf(c.question), c.expect, `${c.id} levelOf`);
        break;
      case "nextLevel":
        eq(bloom.nextLevel(c.history || [], c.opts || {}), c.expect, `${c.id} nextLevel`);
        break;
      case "filterByLevel":
        eq(
          bloom.filterByLevel(c.questions || [], c.level).map((q) => q.id),
          c.expect,
          `${c.id} filterByLevel`
        );
        break;
      case "pickFor": {
        const opts = Object.assign({}, c.opts || {});
        if (Array.isArray(opts.rng)) opts.rng = seq(opts.rng);
        const picked = bloom.pickFor(c.questions || [], opts);
        eq(picked ? picked.id : null, c.expect, `${c.id} pickFor`);
        break;
      }
      case "sequenceOk":
        eq(bloom.sequenceOk(c.history || [], c.level), c.expect, `${c.id} sequenceOk`);
        break;
      default:
        throw new Error(`未知 api：${c.api}`);
    }
  } catch (e) {
    bad.push(`${c.id}: ${(e && e.message) || e}`);
  }
}

if (bad.length) {
  console.log(`FAILED: bloom 金样不一致（${bad.length}/${cases.length} 例不符）`);
  for (const b of bad) console.log("  - " + b);
  process.exit(1);
}
console.log(`ALL GREEN · bloom 金样一致（${cases.length} 例）`);
