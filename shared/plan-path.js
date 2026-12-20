/**
 * plan-path.js —— 14 天计划路径视图（审计 §2.1 #2 / §8）
 * ===========================================================
 * 节点 = 天（1..14），三态 done / current / open；不锁死（知债允许跳任务，
 * 只给建议顺序），点击节点跳到对应天并加载练习。列表视图保留（planBox）。
 *
 * 状态来自 shared/selectors.js 的 pathNodes()（纯函数）。
 * UMD：浏览器 window.APPlanPath；Node 可 require 做渲染冒烟。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APPlanPath = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function render(nodes) {
    if (!nodes || !nodes.length) return '<div class="empty">尚未生成计划。点「生成 14 天计划」后这里会画出 14 天路径。</div>';
    return '<div class="path-grid">' + nodes.map(function (n) {
      var label = n.status === "done" ? "已完成" : (n.status === "current" ? "今天" : "待开始");
      return '<button type="button" class="path-node ' + esc(n.status) + '" data-path-day="' + n.day + '" title="第 ' + n.day + " 天 · " + label + '">'
        + '<span class="path-d">D' + n.day + "</span>"
        + '<span class="path-m">' + (n.total ? (n.done + "/" + n.total + " 项 · " + n.minutes + "min") : "无任务") + "</span>"
        + '<span class="path-s">' + label + "</span></button>";
    }).join("") + "</div>";
  }

  function bind(root, onPick) {
    if (!root) return false;
    root.querySelectorAll("[data-path-day]").forEach(function (b) {
      b.onclick = function () {
        var d = Number(b.getAttribute("data-path-day"));
        if (d >= 1 && d <= 14 && typeof onPick === "function") onPick(d);
      };
    });
    return true;
  }

  return { esc: esc, render: render, bind: bind };
});
