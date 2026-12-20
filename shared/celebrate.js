/**
 * celebrate.js —— 庆祝动效（审计 §6）
 * ===========================================================
 * 销账 / 里程碑 / 勋章达成时的一次轻量动效 + 一句叙事；不弹窗打断，可关
 * （S.celebrate === false 或系统 prefers-reduced-motion 时静默）。
 * 动效只用既有八档令牌（--mo-pop / --mo-settle），不新增时长字面量。
 * 叙事经禁语与注入形态过滤（与 NarrativeGuard / APUntrusted 同口径）。
 *
 * UMD：浏览器 window.APCelebrate；Node 可 require（测试静默路径）。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APCelebrate = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var BANNED = ["太笨", "别学了", "智商", "放弃吧", "你不行", "学不会的", "没救了", "学霸", "天才"];
  var _last = 0;

  function safeText(s) {
    var t = String(s == null ? "" : s);
    for (var i = 0; i < BANNED.length; i++) if (t.indexOf(BANNED[i]) >= 0) return "";
    if (typeof APUntrusted !== "undefined" && APUntrusted.hasInjection && APUntrusted.hasInjection(t)) return "";
    return t.slice(0, 120);
  }

  function enabled(state) {
    if (state && state.celebrate === false) return false;
    try {
      if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    } catch (e) { /* 无 matchMedia 视为可动 */ }
    return true;
  }

  function show(title, msg) {
    if (typeof document === "undefined") return false;
    var layer = document.getElementById("celebrateLayer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "celebrateLayer";
      layer.className = "celebrate-layer";
      layer.setAttribute("role", "status");
      document.body.appendChild(layer);
    }
    layer.innerHTML = '<div class="celebrate-card"><strong>' + String(title || "达成").replace(/[<>&]/g, "") + "</strong>"
      + (msg ? '<div class="hint">' + String(msg).replace(/[<>&]/g, "") + "</div>" : "") + "</div>";
    layer.classList.remove("show");
    void layer.offsetWidth;
    layer.classList.add("show");
    setTimeout(function () { layer.classList.remove("show"); }, 1800);
    return true;
  }

  function maybe(state, kind, msg, now) {
    if (!enabled(state)) return false;
    var t = now || Date.now();
    if (t - _last < 800) return false; // 防连发打断
    _last = t;
    var text = safeText(msg);
    if (!text) return false;
    var titles = { sale: "知识债已结清", milestone: "连续推进达成", badge: "成就达成" };
    return show(titles[kind] || "达成", text);
  }

  return { BANNED: BANNED, safeText: safeText, enabled: enabled, show: show, maybe: maybe };
});
