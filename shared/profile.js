/**
 * profile.js —— 画像页的月历与成就徽章墙（审计 §6 / §9）
 * ===========================================================
 * 纯渲染：数据由 shared/selectors.js 推导（月历来自 checkins，成就来自现有指标）。
 * 不显示「分数」，不出现「聪明/学霸/天才」类暗示性词汇（禁语由 selectors 门禁锁）。
 * 月历与成就也供教师（家长）只读视图复用：只读，不改任何状态。
 *
 * UMD：浏览器 window.APProfileUI；Node 可 require 做渲染冒烟。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APProfileUI = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function calendarHtml(cal) {
    if (!cal || !cal.days) return '<div class="empty">作答后自动生成月历</div>';
    var heads = ["日", "一", "二", "三", "四", "五", "六"].map(function (w) { return '<span class="cal-h">' + w + "</span>"; }).join("");
    var firstDow = new Date(cal.year, cal.month - 1, 1).getDay();
    var pad = "";
    for (var i = 0; i < firstDow; i++) pad += '<span class="cal-cell cal-pad"></span>';
    var cells = cal.days.map(function (d) {
      return '<span class="cal-cell' + (d.active ? " cal-on" : "") + '" title="' + esc(d.ymd) + " · 作答 " + d.count + ' 次">' + d.day + "</span>";
    }).join("");
    var badge = cal.badge ? '<div class="status ok" style="margin-top:8px">本月已打卡 ' + cal.activeDays + " 天 · 获得「月历满 20 天」勋章</div>"
      : '<div class="hint" style="margin-top:8px">' + cal.year + " 年 " + cal.month + " 月已打卡 " + cal.activeDays + " 天（满 20 天得勋章）</div>";
    return '<div class="cal-grid">' + heads + pad + cells + "</div>" + badge;
  }

  function badgesHtml(ach) {
    if (!ach || !ach.length) return '<div class="empty">暂无成就</div>';
    return '<div class="badge-wall">' + ach.map(function (a) {
      return '<div class="badge-card' + (a.earned ? " earned" : "") + '" data-ach="' + esc(a.id) + '">'
        + '<strong>' + esc(a.title) + "</strong>"
        + '<div class="hint">' + esc(a.desc) + "</div>"
        + '<div class="badge-prog">' + (a.earned ? "已达成" : esc(a.progress || "")) + "</div></div>";
    }).join("") + "</div>";
  }

  function summaryHtml(ach) {
    var list = ach || [];
    var got = list.filter(function (a) { return a.earned; }).length;
    return "已达成 " + got + " / " + list.length + " 项成就（全部由本地指标推导，不影响分数与销账）";
  }

  return { esc: esc, calendarHtml: calendarHtml, badgesHtml: badgesHtml, summaryHtml: summaryHtml };
});
