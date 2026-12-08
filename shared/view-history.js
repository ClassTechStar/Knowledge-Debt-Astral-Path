/**
 * view-history.js —— 视图导航与浏览器/安卓返回键的接线（审计 P2-4）
 * =========================================================================
 * 背景：页面用多个 <main id="p-*"> 切换 display，但没有 history 集成，
 * 用户在「知债→计划→今日」走三步后按返回键会直接退出应用。
 *
 * 约定：本模块只管「历史栈 + 方向」，不碰 DOM 渲染与页面状态；
 * 真正的视图切换仍由页面传入的 go() 完成。前进用 anim-r、后退用 anim-l，
 * 复用页面已有的 0.26s 动画基建，零新增样式。
 *
 * 失败降级：file:// 下部分浏览器禁止 pushState（origin 为 null），
 * 这里捕获异常并关闭历史集成，返回键退回浏览器默认行为，功能不受影响。
 *
 * UMD：浏览器 window.APViewHistory；Node 下可 require 做单测。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APViewHistory = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var _go = null,
    _order = [],
    _last = -1,
    _enabled = true,
    _current = "";

  function indexOf(view) {
    return _order.indexOf(String(view || ""));
  }

  /** 方向：仅用于入场动画，不改变导航语义 */
  function dir(view) {
    var i = indexOf(view);
    if (i < 0 || _last < 0 || i === _last) return null;
    return i > _last ? "anim-r" : "anim-l";
  }

  function safeState(view) {
    try {
      return { view: view, ap: 1 };
    } catch (e) {
      return null;
    }
  }

  /** 记录一次前进导航（同视图重复点击不产生新历史） */
  function push(view) {
    var v = String(view || "");
    var i = indexOf(v);
    if (i < 0) return;
    _last = i;
    if (!_enabled || v === _current) {
      _current = v;
      return;
    }
    try {
      window.history.pushState(safeState(v), "");
      _current = v;
    } catch (e) {
      _enabled = false;
    }
  }

  /** 替换当前历史项（首次进入或状态修复，不增加返回步数） */
  function replace(view) {
    var v = String(view || "");
    var i = indexOf(v);
    if (i < 0) return;
    _last = i;
    _current = v;
    if (!_enabled) return;
    try {
      window.history.replaceState(safeState(v), "");
    } catch (e) {
      _enabled = false;
    }
  }

  /**
   * 装配：绑定返回键、导航按钮与 [data-go] 入口。
   * @param {Function} go 页面视图切换函数，签名 go(view, opts)
   * @param {string[]} order 视图顺序（用于判断前进/后退方向）
   * @param {string} initial 首屏视图
   */
  function install(go, order, initial) {
    _go = typeof go === "function" ? go : null;
    _order = Array.isArray(order) ? order.slice() : [];
    if (!_go || !_order.length) return false;
    replace(initial || _order[0]);

    window.addEventListener("popstate", function (ev) {
      var v = ev && ev.state && ev.state.view;
      if (!v || indexOf(v) < 0) return;
      _current = "";
      _go(v, { history: true });
    });

    var nav = document.getElementById("nav");
    if (nav) {
      nav.onclick = function (e) {
        var b = e.target && e.target.closest ? e.target.closest("button[data-p]") : null;
        if (b) _go(b.dataset.p);
      };
    }
    document.querySelectorAll("[data-go]").forEach(function (b) {
      b.addEventListener("click", function () {
        _go(b.dataset.go);
      });
    });
    return true;
  }

  return {
    install: install,
    push: push,
    replace: replace,
    dir: dir,
    current: function () {
      return _current;
    },
    enabled: function () {
      return _enabled;
    }
  };
});
