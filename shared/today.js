/**
 * today.js —— 今日页的进度、模式切换与即时反馈面板（审计 §6 / §8）
 * ===========================================================
 * 纯渲染 + 轻量事件：所有数值来自 shared/selectors.js（不新增状态口径）。
 *   · 首页/今日页模式切换 segmented：计划 / 星穹挑战
 *   · 每日目标进度条 + 学途里程（10 分钟 = 1 格）
 *   · 即时反馈面板：答完底部上滑（correct/wrong + why + 下一步），不跳页
 *
 * UMD：浏览器 window.APTodayUI；Node 可 require 做渲染冒烟。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APTodayUI = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function modeSwitchHtml(mode) {
    var cur = mode === "challenge" ? "challenge" : "plan";
    return '<div class="seg" id="modeSeg" role="tablist">'
      + '<button type="button" role="tab" data-mode="plan" class="' + (cur === "plan" ? "on" : "") + '">计划</button>'
      + '<button type="button" role="tab" data-mode="challenge" class="' + (cur === "challenge" ? "on" : "") + '">星穹挑战</button></div>';
  }

  function goalHtml(goal, mile) {
    var pct = Math.round((goal && goal.ratio ? goal.ratio : 0) * 100);
    var cells = (mile && mile.cells) || 0;
    return '<div class="goal-row"><span>每日目标 ' + goal.goalMin + ' 分钟</span>'
      + '<b>' + goal.doneMin + " / " + goal.goalMin + (goal.reached ? " · 今日达标" : "") + "</b></div>"
      + '<div class="bar" id="goalBar"><i style="width:' + Math.max(0, Math.min(100, pct)) + '%"></i></div>'
      + '<div class="hint" id="mileageLine">学途里程 ' + cells + " 格（今日完成 " + (mile.doneMin || 0) + " 分钟 · " + (mile.doneTasks || 0) + " 项任务）</div>";
  }

  /**
   * 反馈面板内容。
   * panelOpts.hideWhy：答错走提示阶梯时置位——why 只在阶梯最后一级揭示，
   * 否则面板会绕过阶梯直接泄题（练习轨不置位，保持直给反馈）。
   */
  /** 答错走提示阶梯时（panelOpts.hideWhy）不取 why：why 只在阶梯最后一级揭示。 */
  function whyOf(q, hide) {
    if (hide || !q) return "";
    var w = q.why || q.explain || q._aiExplain;
    return w ? String(w) : "";
  }

  function feedbackHtml(ok, q, extra, panelOpts) {
    var why = whyOf(q, !!(panelOpts && panelOpts.hideWhy));
    return '<div class="fb-card ' + (ok ? "ok" : "err") + '">'
      + '<div class="row" style="justify-content:space-between"><strong>' + (ok ? "答对了" : "再想一想") + "</strong>"
      + '<button type="button" class="lnk" data-fb="close">收起</button></div>'
      + (why ? '<div class="hint" style="margin-top:4px">' + esc(why) + "</div>" : "")
      + (extra ? '<div class="fb-extra">' + extra + "</div>" : "")
      + '<div class="row" style="margin-top:8px"><button type="button" class="btn hard primary" data-fb="next">下一题</button>'
      + '<button type="button" class="lnk" data-fb="kp">再看一眼知识点</button></div></div>';
  }

  function challengeSummaryHtml(s) {
    if (!s) return "";
    if (s.done) {
      return '<div class="status ok">本局完成：' + s.answered + " 题 · 正确 " + s.correct + " 题 · 正确率 "
        + Math.round(s.acc * 100) + "%（练习轨，不计入销账公式）</div>";
    }
    return '<div class="hint">星穹挑战 · 第 ' + (s.answered + 1) + " / " + s.total + " 题 · 已对 " + s.correct + " 题（离线题库，不调用 AI）</div>";
  }

  return { esc: esc, modeSwitchHtml: modeSwitchHtml, goalHtml: goalHtml, feedbackHtml: feedbackHtml, challengeSummaryHtml: challengeSummaryHtml };
});
