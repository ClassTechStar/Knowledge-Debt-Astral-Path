// 星穹挑战用例（shared/challenge.js）：练习轨隔离、待审候选排除、曝光控制
// 用法：node scripts/challenge_runner.js    退出码 0 = ALL GREEN
const path = require("path");
const C = require(path.join(__dirname, "..", "shared", "challenge.js"));

const fails = [];
function ok(cond, label) { if (!cond) fails.push(label); }
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${label}: got=${JSON.stringify(a)} expect=${JSON.stringify(b)}`); }

const book = {
  id: "b1",
  qs: [
    { id: "Q1", kp: "N01", answer_kind: "choice", options: ["a", "b"], correct_index: 0 },
    { id: "Q2", kp: "N02", answer_kind: "choice", options: ["a", "b"], correct_index: 1 },
    { id: "Q3", kp: "N03", answer_kind: "true_false", correct: true },
    { id: "Q4", kp: "N04", answer_kind: "choice", options: ["a", "b"], correct_index: 0, status: "pending" },
    { id: "Q5", kp: "N05", answer_kind: "choice", options: ["a", "b"], correct_index: 0, _pending: true },
    { id: "C9", kp: "N06", stem: "缺题型字段", options: ["a", "b"] }
  ]
};
eq(C.bankOf(book).map((q) => q.id), ["Q1", "Q2", "Q3"], "bankOf filters pending/unreviewed");

const state = { exposure: {} };
let seed = 1;
const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const qs = C.pickQuestions(book, state, 2, rng);
eq(qs.length, 2, "pick size");
ok(new Set(qs.map((q) => q.id)).size === 2, "pick no duplicates");
ok(qs.every((q) => q.id !== "Q4" && q.id !== "Q5"), "pick excludes pending");
ok(Object.keys(state.exposure.shown || {}).length === 2, "exposure recorded");

const ch = C.start(state, book, { size: 2, rng, now: 1000 });
ok(ch && ch.qids.length === 2, "start creates challenge");
eq(state.logs, undefined, "start does not write sale logs");
const q0 = C.currentQuestion(state, book);
ok(q0 && q0.id === ch.qids[0], "currentQuestion first");
const r1 = C.answer(state, book, q0, true, 2000);
ok(r1 && !r1.finished, "first answer not finished");
eq(state.practiceLogs.length, 1, "practiceLogs length 1");
eq(state.practiceLogs[0].track, "practice", "practice track tag");
eq(state.practiceLogs[0].qid, q0.id, "practice log qid");
eq(state.sale, undefined, "practice does not touch sale");
const q1 = C.currentQuestion(state, book);
const r2 = C.answer(state, book, q1, false, 3000);
ok(r2 && r2.finished, "second answer finishes");
const sm = C.summary(state.challenge);
eq([sm.answered, sm.correct, sm.total, sm.done], [2, 1, 2, true], "summary");
ok(Math.abs(sm.acc - 0.5) < 1e-9, "summary acc");

const empty = C.start({}, { qs: [] }, {});
eq(empty, null, "start returns null on empty bank");

if (fails.length) {
  console.log("FAILED: challenge 用例未过");
  for (const f of fails) console.log("  - " + f);
  process.exit(1);
}
console.log("ALL GREEN · 星穹挑战用例通过（练习轨隔离 / 待审排除 / 曝光控制）");
