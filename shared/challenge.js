/**
 * challenge.js —— 星穹挑战（练习轨：跨知识点随机，10 题一局）
 * ===========================================================
 * 规则（审计 §5.2）：
 *   · 题目来源：当前教材题库跨知识点随机；复用 shared/question-exposure.js 的
 *     冷却/降温控制重复曝光（避免「重复曝光污染销账判定」的既有教训）；
 *   · 只从已审核题里抽（pending 候选题永不进入练习/销账）；
 *   · 记录进 S.practiceLogs（study_records，带 track="practice"），不进 S.logs、
 *     不进 mastery/sale 公式；但计入「今日已推进」与月历；
 *   · 离线题库，无 AI 调用；单局默认 10 题（低配场景可传 size=5）。
 *
 * UMD：浏览器 window.APChallenge；Node require("./shared/challenge.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APChallenge = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var SIZE = 10;

  function isReviewed(q) {
    if (!q || !q.id) return false;
    if (q.status === "pending" || q._pending) return false;
    return q.answer_kind != null || q.ci != null || q.correct_index != null;
  }

  function bankOf(book) {
    return ((book && (book.qs || book.questions)) || []).filter(isReviewed);
  }

  /**
   * 抽一局题目：跨知识点随机 + 曝光降温；返回题目数组（不重复）。
   * @param {object} book  当前教材
   * @param {object} state 业务状态（用 exposure 字段记录曝光）
   * @param {number} [size] 局内题数，默认 10
   * @param {function} [rng] 随机源，默认 Math.random
   */
  function pickQuestions(book, state, size, rng) {
    var n = size || SIZE;
    var pool = bankOf(book).slice();
    var picked = [];
    var exp = (typeof APExposure !== "undefined") ? APExposure :
      (typeof require === "function" && typeof module === "object" && module.exports ? require("./question-exposure.js") : null);
    while (pool.length && picked.length < n) {
      var q = exp ? exp.pick(pool, state, rng) : pool[Math.floor((rng || Math.random)() * pool.length)];
      if (!q) break;
      picked.push(q);
      pool = pool.filter(function (x) { return x.id !== q.id; });
    }
    return picked;
  }

  /** 开一局：写 S.challenge（返回新对象，不改入参） */
  function start(state, book, opts) {
    opts = opts || {};
    var qs = pickQuestions(book, state, opts.size || SIZE, opts.rng);
    if (!qs.length) return null;
    var ch = {
      id: "ch_" + Date.now().toString(36),
      qids: qs.map(function (q) { return q.id; }),
      idx: 0, answered: 0, correct: 0,
      startedAt: opts.now || Date.now(), done: false, track: "practice"
    };
    state.challenge = ch;
    return ch;
  }

  function currentQuestion(state, book) {
    var ch = state && state.challenge;
    if (!ch || ch.done) return null;
    var qid = ch.qids[ch.idx];
    var qs = bankOf(book);
    for (var i = 0; i < qs.length; i++) if (qs[i].id === qid) return qs[i];
    return null;
  }

  /** 记一次挑战作答：只写 practiceLogs（不进销账公式） */
  function answer(state, book, question, ok, ts) {
    var ch = state && state.challenge;
    if (!ch || ch.done || !question) return null;
    var at = ts || Date.now();
    state.practiceLogs = (state.practiceLogs || []).concat([{
      kp: question.kp || question.kp_id || "", ok: !!ok, conf: 3, ts: at,
      qid: question.id, track: "practice"
    }]);
    if (state.practiceLogs.length > 300) state.practiceLogs = state.practiceLogs.slice(-300);
    ch.answered++;
    if (ok) ch.correct++;
    ch.idx++;
    if (ch.idx >= ch.qids.length) ch.done = true;
    return { challenge: ch, finished: ch.done };
  }

  function summary(ch) {
    if (!ch) return { answered: 0, correct: 0, total: 0, acc: 0, done: false };
    var total = (ch.qids || []).length;
    return {
      answered: ch.answered || 0, correct: ch.correct || 0, total: total,
      acc: ch.answered ? ch.correct / ch.answered : 0, done: !!ch.done
    };
  }

  return { SIZE: SIZE, isReviewed: isReviewed, bankOf: bankOf, pickQuestions: pickQuestions, start: start, currentQuestion: currentQuestion, answer: answer, summary: summary };
});
