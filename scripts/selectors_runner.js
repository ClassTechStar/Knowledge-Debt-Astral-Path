// 派生状态纯函数用例（shared/selectors.js）：里程 / 目标 / 月历 / 成就 / 路径 / 断签保护
// 用法：node scripts/selectors_runner.js    退出码 0 = ALL GREEN
const path = require("path");
const S = require(path.join(__dirname, "..", "shared", "selectors.js"));

const fails = [];
function eq(actual, expect, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expect)) fails.push(`${label}: got=${JSON.stringify(actual)} expect=${JSON.stringify(expect)}`);
}
function ok(cond, label) { if (!cond) fails.push(label); }
function localNoon(y, m, d) { return new Date(y, m - 1, d, 12, 0, 0, 0).getTime(); }

// 1) 每日目标 clamp 10..40
eq(S.dailyGoal({}), 20, "goal default");
eq(S.dailyGoal({ dailyGoalMin: 5 }), 10, "goal min clamp");
eq(S.dailyGoal({ dailyGoalMin: 99 }), 40, "goal max clamp");
eq(S.dailyGoal({ dailyGoalMin: 30 }), 30, "goal set");

// 2) 当日进度 + 学途里程 + 目标进度
const plan = [
  { id: 1, day: 2, kp: "N01", min: 20, st: "done" },
  { id: 2, day: 2, kp: "N02", min: 15, st: "done" },
  { id: 3, day: 2, kp: "N03", min: 10, st: "todo" },
  { id: 4, day: 3, kp: "N04", min: 12, st: "todo" }
];
eq(S.dayProgress(plan, 2), { totalTasks: 3, doneTasks: 2, totalMin: 45, doneMin: 35 }, "dayProgress");
eq(S.mileage(plan, 2), { doneMin: 35, doneTasks: 2, points: 37, cells: 3 }, "mileage");
const gp = S.goalProgress({ dailyGoalMin: 30 }, plan, 2);
eq([gp.goalMin, gp.doneMin, gp.reached], [30, 35, true], "goalProgress reached");
ok(gp.ratio === 1, "goalProgress ratio clamp");
eq(S.goalProgress({ dailyGoalMin: 40 }, plan, 2).reached, false, "goalProgress not reached");

// 3) 打卡表（不可变）
const t1 = localNoon(2026, 12, 1), t2 = localNoon(2026, 12, 2);
const logs = [
  { kp: "N01", ok: true, conf: 4, ts: t1, qid: "Q001" },
  { kp: "N01", ok: false, conf: 3, ts: t1 + 1000, qid: "Q002" },
  { kp: "N02", ok: true, conf: 5, ts: t2, qid: "Q003" }
];
const ck = S.checkinsFromLogs(logs);
eq(ck["2026-12-01"], 2, "checkins count day1");
eq(ck["2026-12-02"], 1, "checkins count day2");
const prev = { "2026-12-01": 5, "2026-11-30": 1 };
const merged = S.mergeCheckins(prev, logs);
eq(merged["2026-12-01"], 5, "merge keeps max");
eq(merged["2026-11-30"], 1, "merge keeps old");
eq(prev["2026-12-02"], undefined, "merge immutable");

// 4) 月历 + 20 天勋章
const cal = S.monthCalendar(ck, 2026, 12);
eq(cal.days.length, 31, "dec days");
eq(cal.activeDays, 2, "dec active");
eq(cal.badge, false, "badge under 20");
const ck20 = {};
for (let d = 1; d <= 20; d++) ck20[`2026-11-${String(d).padStart(2, "0")}`] = 1;
eq(S.monthCalendar(ck20, 2026, 11).badge, true, "badge at 20");

// 5) 连续推进 + 断签保护（1 次/月）
const now = localNoon(2026, 12, 5);
const streakLogs = [
  { ts: localNoon(2026, 12, 2) }, { ts: localNoon(2026, 12, 3) },
  { ts: localNoon(2026, 12, 5) } // 缺 12-04，今天 12-05 有作答
];
const st1 = S.streakWithShield(streakLogs, now, {});
eq(st1.streak, 3, "shield bridges one gap");
eq(st1.usedShield, true, "shield used");
eq(st1.shieldYmd, "2026-12-04", "shield ymd");
const st2 = S.streakWithShield(streakLogs, now, { "2026-12": true });
eq(st2.streak, 1, "shield already used breaks at gap");
const st3 = S.streakWithShield([{ ts: localNoon(2026, 12, 4) }], now, {});
eq(st3.streak, 1, "yesterday counts before today ends");
eq(st3.activeToday, false, "activeToday false");

// 6) Brier + 练习轨隔离
const b = S.brier([{ ok: true, conf: 5 }, { ok: false, conf: 1 }]);
ok(Math.abs(b - 0.02) < 1e-9, "brier perfect calibration");
ok(Math.abs(S.brier([{ ok: true, conf: 3 }]) - 0.16) < 1e-9, "brier 3/5");
const mixed = [{ kp: "N01", ok: true, ts: t1 }, { kp: "N01", ok: false, ts: t1, track: "practice" }];
eq(S.saleLogs(mixed).length, 1, "saleLogs excludes practice");
eq(S.isPracticeLog(mixed[1]), true, "isPracticeLog");

// 7) 12 个成就（全部由现有指标推导，禁语不得出现）
const rich = {
  plan: Array.from({ length: 14 }, (_, i) => ({ day: (i % 14) + 1, kp: "N01", min: 20, st: "done" })),
  sale: { N01: { status: "cleared" }, N02: { status: "cleared" }, N03: { status: "cleared" }, N04: { status: "cleared" }, N05: { status: "cleared" } },
  logs: Array.from({ length: 12 }, (_, i) => ({ kp: "N01", ok: true, conf: 5, ts: localNoon(2026, 12, 1 + (i % 7)), qid: "Q" + i }))
    .concat(Array.from({ length: 100 }, (_, i) => ({ kp: "N02", ok: i % 2 === 0, conf: i % 2 === 0 ? 5 : 1, ts: localNoon(2026, 12, 1 + (i % 7)), qid: "C" + i, track: "practice" })))
    .concat([{ kp: "N01", ok: true, conf: 4, ts: localNoon(2026, 12, 3), qid: "Q0" }]),
  candidates: [{ id: "c1", status: "accepted" }, { id: "c2", status: "pending" }],
  checkins: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`2026-12-${String(i + 1).padStart(2, "0")}`, 1])),
  dailyGoalMin: 20,
  streakShields: {}
};
const ach = S.achievements(rich, localNoon(2026, 12, 7));
eq(ach.length, 12, "achievement count");
const earned = ach.filter((a) => a.earned).map((a) => a.id);
for (const id of ["first_clear", "clear_5", "challenge_100", "plan_complete", "candidate_review", "month_20", "goal_hit", "brier_015"]) {
  ok(earned.includes(id), `achievement earned: ${id}`);
}
ok(!earned.includes("clean_week"), "clean_week should fail when qids repeat");
const banned = ["太笨", "别学了", "智商", "放弃吧", "你不行", "学不会的", "没救了", "学霸", "天才"];
const textAll = ach.map((a) => a.title + a.desc).join("|");
for (const w of banned) ok(!textAll.includes(w), `achievement banned word: ${w}`);

// 8) 路径视图三态（不锁死）
const pn = S.pathNodes(plan, 2, 14);
eq(pn.length, 14, "path length");
eq(pn[1].status, "current", "path current");
eq(pn[2].status, "open", "path open");
eq(pn[0].status, "open", "path empty day open");
const donePlan = [{ day: 1, kp: "N01", min: 10, st: "done" }];
eq(S.pathNodes(donePlan, 1, 14)[0].status, "done", "path done");

// 9) 场景化适配（§13）：配置组合不改公式与销账口径
const SC = require(path.join(__dirname, "..", "shared", "scenarios.js"));
eq(SC.PROFILES.length, 6, "scenario profiles");
eq(SC.challengeSize({ scenario: "standard" }), 10, "standard size");
eq(SC.challengeSize({ scenario: "lowend" }), 5, "lowend size 5");
eq(SC.challengeSize({ scenario: "standard", senior: true }), 5, "senior size 5");
eq(SC.motionOff({ scenario: "lowend" }), true, "lowend motion off");
eq(SC.motionOff({ scenario: "standard" }), false, "standard motion on");
eq(SC.canUseAi({ scenario: "commute" }), false, "commute no ai");
const bank = [{ id: "a", kp: "N01" }, { id: "b", kp: "N02" }];
eq(SC.filterQuestions(bank, { scenario: "exam", sale: { N01: { status: "cleared" } } }).map((q) => q.id), ["b"], "exam uncleared filter");
eq(SC.filterQuestions(bank, { scenario: "standard", sale: { N01: { status: "cleared" } } }).length, 2, "standard keeps all");
eq(SC.pathNodes([{ day: 1, status: "done" }, { day: 2, status: "open" }], { scenario: "exam" }).map((n) => n.day), [2, 1], "exam path open first");
eq(SC.pathNodes([{ day: 1, status: "done" }, { day: 2, status: "open" }], { scenario: "standard" }).map((n) => n.day), [1, 2], "standard path order");
ok(SC.optionsHtml("commute").includes('value="commute" selected'), "options html selected");

if (fails.length) {
  console.log("FAILED: selectors 用例未过");
  for (const f of fails) console.log("  - " + f);
  process.exit(1);
}
// N) 首答质量（方案 §12）：一次答对 vs 看提示后答对
const ql = [
  { kp: "N01", ok: true, conf: 4, ts: t1, hint: 0 },        // 一次答对
  { kp: "N01", ok: true, conf: 4, ts: t1 + 1000, hint: 3 },  // 3 级提示后答对
  { kp: "N02", ok: true, conf: 3, ts: t2, hint: 1 },        // 1 级提示（不算靠提示）
  { kp: "N02", ok: false, conf: 3, ts: t2 + 1000, hint: 4 }, // 答错不计
  { kp: "N03", ok: true, conf: 5, ts: t2 + 2000, hint: 5 }   // 5 级（揭示）后答对
];
const fq = S.firstAnswerQuality(ql);
eq(fq.answered, 4, "fq answered（练习轨与答错不计正确数）");
eq(fq.correct, 3, "fq correct");
eq(fq.firstTry, 1, "fq firstTry");
eq(fq.hintedCorrect, 2, "fq hintedCorrect（≥3 级）");
eq(fq.firstTryRate, 1 / 3, "fq firstTryRate");
eq(fq.hintedCorrectRate, 2 / 3, "fq hintedCorrectRate");
eq(fq.hintDependence, 2 / 3, "fq hintDependence");
// 练习轨不计入首答质量
eq(S.firstAnswerQuality(ql.concat([{ kp: "N04", ok: true, conf: 3, ts: t2, track: "practice" }])).answered, 4, "fq 练习轨排除");
// 无日志时全 0，不抛
eq(S.firstAnswerQuality([]).correct, 0, "fq 空输入");
eq(S.firstAnswerQuality(undefined).firstTryRate, 0, "fq undefined 输入");

console.log("ALL GREEN · selectors 用例全部通过（目标/里程/月历/成就/路径/断签保护/首答质量）");
