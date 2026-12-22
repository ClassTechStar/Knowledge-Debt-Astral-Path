// 五级提示阶梯金样 runner（shared/hint-ladder.js）
// 与 C# tests/AstralPath.Core.Tests/HintLadderTests.cs 共用 eval/golden/hint-ladder.json
// 用法：node scripts/hint_ladder_runner.js
// 退出码：0 = ALL GREEN；1 = 阶梯与金样不一致
const fs = require("fs");
const path = require("path");
const ladder = require(path.join(__dirname, "..", "shared", "hint-ladder.js"));

const golden = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "eval", "golden", "hint-ladder.json"), "utf8")
);

const bad = [];
const cases = golden.cases || [];

// 派生断言用的轻量归一化：只用来查「1–4 级是否出现选项文本」，
// 正式的泄漏判定走模块自己的 leakCheck（两端同一套规则，避免两处实现漂移）
function norm(s) {
  if (s == null) return "";
  const folded = String(s)
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, " ")
    .toLowerCase();
  let out = "";
  for (const c of folded) {
    if (/\s/.test(c)) continue;
    if ("!?.,;:()[]{}<>\"'`、。，；：（）【】「」『』".indexOf(c) >= 0) continue;
    out += c;
  }
  return out;
}

// 题库里会被当成「选项」的全部文本：选项、匹配左右列、排序项、填空答案
function optionStrings(q) {
  const out = [];
  const opts = Array.isArray(q.options) ? q.options : Array.isArray(q.opts) ? q.opts : [];
  for (const o of opts) out.push(String(o));
  const pairs = Array.isArray(q.pairs) ? q.pairs : [];
  for (const p of pairs) {
    if (Array.isArray(p)) { out.push(String(p[0])); out.push(String(p[1])); }
  }
  const items = Array.isArray(q.items) ? q.items : [];
  for (const it of items) out.push(String(it));
  const answers = Array.isArray(q.answers) ? q.answers : [];
  for (const a of answers) out.push(String(a));
  return out;
}

function hasOptionText(text, q) {
  const t = norm(text);
  for (const s of optionStrings(q)) {
    const n = norm(s);
    if (n && t.indexOf(n) >= 0) return true;
  }
  return false;
}

for (const c of cases) {
  const exp = c.expect || {};
  if (c.type === "build") {
    const got = ladder.build(c.question, c.opts || {});
    const want = exp.length ? exp : c.expect || [];
    if (got.length !== want.length) {
      bad.push(`${c.id}: 级数 ${got.length} != ${want.length}`);
      continue;
    }
    for (let i = 0; i < want.length; i++) {
      const g = got[i], e = want[i];
      if (g.level !== e.level || g.kind !== e.kind || g.text !== e.text) {
        bad.push(
          `${c.id} L${e.level}: got(${g.level}/${g.kind}) ${JSON.stringify(g.text)}` +
          ` != expect(${e.level}/${e.kind}) ${JSON.stringify(e.text)}`
        );
      }
      // 反依赖硬约束：1–4 级既不得命中泄漏判定，也不得出现任何选项文本
      if (e.level <= 4) {
        const lc = ladder.leakCheck(g.text, c.question);
        if (lc.leak) bad.push(`${c.id} L${e.level}: 泄漏检查命中 ${lc.reason}`);
        if (hasOptionText(g.text, c.question)) bad.push(`${c.id} L${e.level}: 出现选项文本`);
      }
    }
  } else if (c.type === "leak") {
    const got = ladder.leakCheck(c.text, c.question);
    const wantLeak = exp.leak === true;
    const wantReason = exp.reason || "";
    if (got.leak !== wantLeak || got.reason !== wantReason) {
      bad.push(
        `${c.id}: got(leak=${got.leak}, reason=${JSON.stringify(got.reason)})` +
        ` != expect(leak=${wantLeak}, reason=${JSON.stringify(wantReason)})`
      );
    }
  } else if (c.type === "stall") {
    const got = ladder.stall(c.state, c.event);
    if (got.stall !== exp.stall || got.level !== exp.level) {
      bad.push(`${c.id}: got(${got.stall},${got.level}) != expect(${exp.stall},${exp.level})`);
    }
  } else if (c.type === "next") {
    const got = ladder.nextLevel(c.state, c.action);
    if (got.stall !== exp.stall || got.level !== exp.level) {
      bad.push(`${c.id}: got(${got.stall},${got.level}) != expect(${exp.stall},${exp.level})`);
    }
  } else {
    bad.push(`${c.id}: 未知 case 类型 ${c.type}`);
  }
}

if (bad.length) {
  console.log("FAILED: hint-ladder 金样不一致");
  for (const b of bad) console.log("  - " + b);
  process.exit(1);
}
console.log(`ALL GREEN · hint-ladder 金样一致（cases ${cases.length} 例）`);
