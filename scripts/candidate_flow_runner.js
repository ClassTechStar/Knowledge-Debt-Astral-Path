// 候选题流程用例（shared/candidates.js + shared/challenge.js 隔离）
// 用法：node scripts/candidate_flow_runner.js    退出码 0 = ALL GREEN
const path = require("path");
const C = require(path.join(__dirname, "..", "shared", "candidates.js"));
const CH = require(path.join(__dirname, "..", "shared", "challenge.js"));

const fails = [];
function ok(cond, label) { if (!cond) fails.push(label); }
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${label}: got=${JSON.stringify(a)} expect=${JSON.stringify(b)}`); }

const state = { candidates: [] };
// 加入合法候选题（来源 + 模型版本保留）
const c1 = C.add(state, { stem: "新题一", options: ["A", "B", "C", "D"], correct_index: 2, kp: "N01", why: "AI 出题" }, { source: "ai", model: "mimo-v2.6-pro", now: 100 });
const c2 = C.add(state, { stem: "新题二", answer_kind: "true_false", correct: true, kp: "N02" }, { source: "photo", model: "" , now: 200 });
ok(c1 && c1.status === "pending" && c1.source === "ai" && c1.model === "mimo-v2.6-pro", "add preserves source/model");
ok(c2 && c2.status === "pending" && c2.source === "photo", "add second");
// 非法候选题被拒
eq(C.add(state, { stem: "", kp: "N01" }, {}), null, "reject empty stem");
eq(C.add(state, { stem: "坏多选", answer_kind: "multiple_choice", options: ["A", "B"], correct: [0], kp: "N01" }, {}), null, "reject invalid multiple");
eq(C.stats(state).pending, 2, "pending count 2");

// 待审候选不进入练习/销账题库（book.qs 只收 accepted）
const book = { id: "b1", qs: [] };
ok(CH.bankOf(book).length === 0, "pending never in bank");

// 编辑：白名单字段 + 校验失败回滚
ok(C.edit(state, c1.id, { stem: "修改后的题干", difficulty: 3, status: "accepted" }) === true, "edit whitelisted");
eq(C.list(state, "pending").find((x) => x.id === c1.id).status, "pending", "edit cannot bypass review");
eq(C.edit(state, c1.id, { correct_index: 99 }), false, "edit invalid rolls back");
eq(C.list(state, "pending").find((x) => x.id === c1.id).stem, "修改后的题干", "failed edit keeps old value");

// 单条接受
const a1 = C.accept(state, c1.id, 500);
ok(a1 && a1.status === "accepted" && a1.reviewedAt === 500, "accept single");
eq(C.stats(state), { pending: 1, accepted: 1, total: 2 }, "stats after accept");

// 一键全收 → 只返回 pending 的合法题
const acc = C.acceptAll(state, 600);
eq(acc.length, 1, "acceptAll returns newly accepted");
eq(acc[0].id, c2.id, "acceptAll id");
const q = C.toQuestion(acc[0]);
ok(q._reviewed === true && q.status === "accepted" && q.answer_kind === "true_false", "toQuestion reviewed");
book.qs.push(q);
eq(CH.bankOf(book).length, 1, "accepted enters bank");

// 删除
eq(C.remove(state, c2.id), true, "remove");
eq(C.stats(state).total, 1, "total after remove");

if (fails.length) {
  console.log("FAILED: candidate-flow 用例未过");
  for (const f of fails) console.log("  - " + f);
  process.exit(1);
}
console.log("ALL GREEN · 候选题流程用例通过（pending 隔离 / 白名单编辑 / 审核入库）");
