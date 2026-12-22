/**
 * selectors.js —— 派生状态纯函数（激励 / 月历 / 成就 / 路径）
 * ===========================================================
 * 约定（审计 §6 / §9）：
 *   · 所有激励数字都由现有指标推导（计划 items、作答 logs、sale 状态、候选题），不新增「AI 打分」；
 *   · 不扣心、不排行、不影响 scoreV2 / impactV2 / saleStep / cleared 口径；
 *   · 状态更新一律返回新对象（不原地改入参）；
 *   · 练习轨日志（track === "practice"）不计入销账公式，但计入「今日已推进」与月历。
 *
 * 状态字段（shared/store.js DEFAULTS 已登记）：
 *   S.plan / S.sale / S.logs / S.checkins / S.dailyGoalMin / S.candidates / S.streakShields
 *
 * UMD：浏览器 window.APSelectors；Node require("./shared/selectors.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APSelectors = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DAY = 86400000;
  var GOAL_MIN = 10, GOAL_MAX = 40, GOAL_DEFAULT = 20;
  var MILEAGE_CELL = 10;
  var MONTH_BADGE_DAYS = 20;

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(ts) { var d = new Date(ts); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function monthKey(ts) { var d = new Date(ts); return d.getFullYear() + "-" + pad(d.getMonth() + 1); }
  function startOfDay(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function isPracticeLog(l) { return !!l && l.track === "practice"; }
  function saleLogs(logs) { return (logs || []).filter(function (l) { return l && !isPracticeLog(l); }); }

  function dailyGoal(state) {
    var g = Number(state && state.dailyGoalMin);
    if (!isFinite(g) || g <= 0) g = GOAL_DEFAULT;
    return Math.max(GOAL_MIN, Math.min(GOAL_MAX, Math.round(g)));
  }

  /** 当日计划完成情况（done 以 st === "done" 计） */
  function dayProgress(plan, day) {
    var items = (plan || []).filter(function (i) { return i && i.day === day; });
    var doneMin = 0, doneTasks = 0, totalMin = 0;
    items.forEach(function (i) {
      var m = i.min || 0;
      totalMin += m;
      if (i.st === "done") { doneMin += m; doneTasks++; }
    });
    return { totalTasks: items.length, doneTasks: doneTasks, totalMin: totalMin, doneMin: doneMin };
  }

  /** 学途里程：当日完成分钟数 + 任务数之和，按 10 分钟 = 1 格（只统计已完成的） */
  function mileage(plan, day) {
    var p = dayProgress(plan, day);
    var points = p.doneMin + p.doneTasks;
    return { doneMin: p.doneMin, doneTasks: p.doneTasks, points: points, cells: Math.floor(points / MILEAGE_CELL) };
  }

  /** 每日目标进度（clamp 0..1） */
  function goalProgress(state, plan, day) {
    var goalMin = dailyGoal(state);
    var doneMin = dayProgress(plan, day).doneMin;
    return { goalMin: goalMin, doneMin: doneMin, ratio: Math.max(0, Math.min(1, doneMin / goalMin)), reached: doneMin >= goalMin };
  }

  /** 从作答日志推导打卡表（本地日期 → 当日作答次数），返回新对象 */
  function checkinsFromLogs(logs) {
    var out = {};
    (logs || []).forEach(function (l) {
      if (!l || !l.ts) return;
      var k = ymd(l.ts);
      out[k] = (out[k] || 0) + 1;
    });
    return out;
  }

  /** 合并历史打卡表与当前日志（幂等：同一天取较大值），返回新对象 */
  function mergeCheckins(checkins, logs) {
    var out = {};
    Object.keys(checkins || {}).forEach(function (k) { out[k] = checkins[k]; });
    var fromLogs = checkinsFromLogs(logs);
    Object.keys(fromLogs).forEach(function (k) {
      if (!out[k] || fromLogs[k] > out[k]) out[k] = fromLogs[k];
    });
    return out;
  }

  /** 月历：某年某月每天的打卡状态 + 满 20 天勋章 */
  function monthCalendar(checkins, year, month) {
    var daysInMonth = new Date(year, month, 0).getDate();
    var days = [], activeDays = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      var k = year + "-" + pad(month) + "-" + pad(d);
      var count = (checkins && checkins[k]) || 0;
      if (count > 0) activeDays++;
      days.push({ day: d, ymd: k, active: count > 0, count: count });
    }
    return { year: year, month: month, days: days, activeDays: activeDays, badge: activeDays >= MONTH_BADGE_DAYS };
  }

  /**
   * 连续推进（含「断签保护 1 次/月」，不改 plan-runtime 的公式）：
   * 从今天（今天未作答则从昨天）往回数连续有作答的天；遇到 1 天空缺且本月保护未用 → 桥接一次。
   */
  function streakWithShield(logs, now, shields) {
    var active = {};
    (logs || []).forEach(function (l) { if (l && l.ts) active[ymd(l.ts)] = 1; });
    var today = startOfDay(now || Date.now());
    var cur = active[ymd(today)] ? today : today - DAY;
    var mk = monthKey(now || Date.now());
    var used = !!(shields && shields[mk]);
    var streak = 0, shieldYmd = null, gap = 0, guard = 0;
    while (guard++ < 400) {
      var key = ymd(cur);
      if (active[key]) { streak++; gap = 0; cur -= DAY; continue; }
      if (gap === 0 && streak > 0 && !used) { used = true; shieldYmd = key; gap = 1; cur -= DAY; continue; }
      break;
    }
    return { streak: streak, usedShield: !!shieldYmd, shieldYmd: shieldYmd, month: mk, activeToday: !!active[ymd(today)] };
  }

  function brier(logs) {
    var list = logs || [];
    if (!list.length) return 1;
    var sum = 0;
    list.forEach(function (l) { var p = Math.max(1, Math.min(5, l.conf || 3)) / 5; sum += Math.pow(p - (l.ok ? 1 : 0), 2); });
    return sum / list.length;
  }

  function clearedCount(sale) {
    return Object.keys(sale || {}).filter(function (k) { return sale[k] && sale[k].status === "cleared"; }).length;
  }

  function cleanWeek(logs, now) {
    var base = startOfDay(now || Date.now());
    var daysHit = {}, qids = {}, dup = false, total = 0;
    (logs || []).forEach(function (l) {
      if (!l || !l.ts || l.ts < base - 6 * DAY || l.ts >= base + DAY) return;
      daysHit[ymd(l.ts)] = 1; total++;
      if (l.qid) { if (qids[l.qid]) dup = true; qids[l.qid] = 1; }
    });
    var days = Object.keys(daysHit).length;
    return { earned: days >= 7 && !dup && total >= 7, days: days, duplicated: dup };
  }

  function monthBadgeEarned(checkins) {
    var byMonth = {};
    Object.keys(checkins || {}).forEach(function (k) { if (checkins[k] > 0) byMonth[k.slice(0, 7)] = (byMonth[k.slice(0, 7)] || 0) + 1; });
    return Object.keys(byMonth).some(function (m) { return byMonth[m] >= MONTH_BADGE_DAYS; });
  }

  function planComplete(plan) {
    var items = plan || [];
    return items.length >= 14 && items.every(function (i) { return i && i.st === "done"; });
  }

  function goalHitOnce(plan, goalMin) {
    var byDay = {};
    (plan || []).forEach(function (i) { if (i && i.st === "done") byDay[i.day] = (byDay[i.day] || 0) + (i.min || 0); });
    return Object.keys(byDay).some(function (d) { return byDay[d] >= goalMin; });
  }

  /**
   * 12 个成就：全部由现有指标推导，只陈述行为事实（不含「聪明/学霸/天才」类词）。
   * @returns Array<{id,title,desc,earned,progress}>
   */
  function achievements(state, now) {
    var s = state || {};
    var logs = s.logs || [];
    var cleared = clearedCount(s.sale);
    var streak = streakWithShield(logs, now, s.streakShields).streak;
    var br = brier(saleLogs(logs));
    var practiceN = logs.filter(isPracticeLog).length;
    var cw = cleanWeek(logs, now);
    var accepted = (s.candidates || []).filter(function (c) { return c && c.status === "accepted"; }).length;
    var goalMin = dailyGoal(s);
    var defs = [
      ["first_clear", "首次销账", "第一次把一条知识债练到结清", cleared >= 1, cleared + "/1"],
      ["clear_5", "销账 5 条", "累计结清 5 条知识债", cleared >= 5, cleared + "/5"],
      ["clear_20", "销账 20 条", "累计结清 20 条知识债", cleared >= 20, cleared + "/20"],
      ["streak_7", "连续 7 天推进", "连续 7 天每天至少完成一次作答", streak >= 7, streak + "/7"],
      ["streak_30", "连续 30 天推进", "连续 30 天每天至少完成一次作答", streak >= 30, streak + "/30"],
      ["brier_015", "校准有度", "累计作答 ≥10 次且信心 Brier < 0.15", logs.length >= 10 && br < 0.15, logs.length + " 次 / Brier " + br.toFixed(3)],
      ["challenge_100", "星穹挑战 100 题", "在随机挑战练习轨累计作答 100 题", practiceN >= 100, practiceN + "/100"],
      ["plan_complete", "走完 14 天计划", "完整完成一次 14 天计划的全部任务", planComplete(s.plan), (s.plan || []).filter(function (i) { return i.st === "done"; }).length + "/" + (s.plan || []).length],
      ["clean_week", "一周不重题", "近 7 天每天有作答且没有重复曝光同一道题", cw.earned, cw.days + "/7 天"],
      ["candidate_review", "审核一批候选题", "在预览编辑页审核并收入至少 1 道候选题", accepted >= 1, accepted + " 题"],
      ["month_20", "月历满 20 天", "某个月历月累计打卡 20 天", monthBadgeEarned(s.checkins), "—"],
      ["goal_hit", "达成每日目标", "某天完成的任务分钟数达到每日目标", goalHitOnce(s.plan, goalMin), goalMin + " 分钟/日"]
    ];
    return defs.map(function (d) { return { id: d[0], title: d[1], desc: d[2], earned: !!d[3], progress: d[4] }; });
  }

  /** 路径视图节点：14 天，每天 done / current / open（不锁死，只给建议顺序） */
  function pathNodes(plan, day, horizon) {
    var h = horizon || 14, out = [];
    for (var d = 1; d <= h; d++) {
      var p = dayProgress(plan, d);
      var status = p.totalTasks > 0 && p.doneTasks >= p.totalTasks ? "done" : (d === day ? "current" : "open");
      out.push({ day: d, status: status, total: p.totalTasks, done: p.doneTasks, minutes: p.totalMin });
    }
    return out;
  }

  /**
   * 首答质量（方案 §12）：区分「一次答对」与「看提示后答对」。
   * 只读派生，不回写任何状态。
   * @param {Array} logs 作答日志（元素带 ok 与可选 hint 字段）
   * @returns {{answered:number, correct:number, firstTry:number, firstTryRate:number,
   *            hintedCorrect:number, hintedCorrectRate:number, hintDependence:number}}
   *   - firstTry：没用过提示就答对的次数
   *   - hintedCorrect：用过 ≥3 级提示后答对的次数（3 级以上才算「靠提示」）
   *   - hintDependence：hintedCorrect / correct，靠提示答对占全部答对的比例
   */
  function firstAnswerQuality(logs) {
    var list = (logs || []).filter(function (l) { return l && !isPracticeLog(l); });
    var correct = 0, firstTry = 0, hintedCorrect = 0;
    list.forEach(function (l) {
      if (!l.ok) return;
      correct++;
      var hint = Number(l.hint) || 0;
      if (hint <= 0) firstTry++;
      else if (hint >= 3) hintedCorrect++;
    });
    var rate = function (a, b) { return b > 0 ? a / b : 0; };
    return {
      answered: list.length,
      correct: correct,
      firstTry: firstTry,
      firstTryRate: rate(firstTry, correct),
      hintedCorrect: hintedCorrect,
      hintedCorrectRate: rate(hintedCorrect, correct),
      hintDependence: rate(hintedCorrect, correct)
    };
  }

  return {
    DAY_MS: DAY,
    GOAL_MIN: GOAL_MIN, GOAL_MAX: GOAL_MAX, GOAL_DEFAULT: GOAL_DEFAULT,
    MILEAGE_CELL: MILEAGE_CELL, MONTH_BADGE_DAYS: MONTH_BADGE_DAYS,
    ymd: ymd, monthKey: monthKey,
    isPracticeLog: isPracticeLog, saleLogs: saleLogs,
    dailyGoal: dailyGoal, dayProgress: dayProgress, mileage: mileage, goalProgress: goalProgress,
    checkinsFromLogs: checkinsFromLogs, mergeCheckins: mergeCheckins, monthCalendar: monthCalendar,
    streakWithShield: streakWithShield, brier: brier, achievements: achievements, pathNodes: pathNodes,
    firstAnswerQuality: firstAnswerQuality
  };
});
