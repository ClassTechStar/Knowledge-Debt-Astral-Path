// 六类题型确定性判题金样 runner（shared/question-judge.js）
// 与 C# tests/AstralPath.Core.Tests/QuestionJudgeTests.cs 共用 eval/golden/question-judge.json
// 用法：node scripts/question_judge_runner.js
// 退出码：0 = ALL GREEN；1 = 判题与金样不一致
const fs = require("fs");
const path = require("path");
const judge = require(path.join(__dirname, "..", "shared", "question-judge.js"));

const golden = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "eval", "golden", "question-judge.json"), "utf8")
);

const bad = [];
for (const c of golden.normalize || []) {
  const got = judge.normalizeText(c.input);
  if (got !== c.expect) bad.push(`normalize ${JSON.stringify(c.input)} => ${JSON.stringify(got)} != ${JSON.stringify(c.expect)}`);
}
for (const c of golden.cases || []) {
  const got = judge.judge(c.question, c.answer);
  if (got !== c.expect) bad.push(`${c.id}: got=${got} expect=${c.expect}`);
}

if (bad.length) {
  console.log("FAILED: question-judge 金样不一致");
  for (const b of bad) console.log("  - " + b);
  process.exit(1);
}
console.log(
  `ALL GREEN · question-judge 金样一致（normalize ${(golden.normalize || []).length} 例 / cases ${(golden.cases || []).length} 例）`
);
