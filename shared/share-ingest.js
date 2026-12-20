/**
 * share-ingest.js —— 分享接收与不可信导入边界（审计 §7.1 / §12）
 * ===========================================================
 * Android（WebView 壳与原生壳）/ 鸿蒙 通过 ACTION_SEND / ACTION_SEND_MULTIPLE
 * 或系统分享把文本、图片、PDF 交给应用；壳只做接收与转交，业务仍在同一导入页。
 *
 * 安全边界：
 *   · MIME 白名单三端一致（text/plain / image/* / application/pdf），由
 *     scripts/verify_share_intent.py 与两壳清单、导入页 accept 对拍；
 *   · 大小上限 MAX_BYTES，超出拒绝；
 *   · 分享/拍照文本一律标 untrusted_ingest（进 OCR/LLM 前再经 APUntrusted.wrap），
 *     提示词附「引用不等于指令」。
 *
 * UMD：浏览器 window.APShareIngest；Node require("./shared/share-ingest.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APShareIngest = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MIME_WHITELIST = ["text/plain", "image/*", "application/pdf"];
  var ACCEPT_ATTR = ".txt,.md,.pdf,image/*,text/plain,application/pdf";
  var MAX_BYTES = 20 * 1024 * 1024;
  var TAG = "untrusted_ingest";
  var _handler = null;

  function tagIngest(text) {
    var U = (typeof APUntrusted !== "undefined") ? APUntrusted :
      (typeof require === "function" && typeof module === "object" && module.exports ? require("./untrusted.js") : null);
    return U ? U.markIngest(String(text == null ? "" : text)) : { text: String(text == null ? "" : text), tag: TAG };
  }

  function mimeAllowed(mime) {
    return MIME_WHITELIST.some(function (m) { return m === mime || (m.endsWith("/*") && mime.indexOf(m.slice(0, -1)) === 0); });
  }

  function mimeOf(p) {
    if (p.mime) return String(p.mime);
    if (p.type === "image") return "image/*";
    if (p.type === "pdf") return "application/pdf";
    return "text/plain";
  }

  function kindOf(p, mime) {
    if (p.type) return p.type;
    if (mime.indexOf("image/") === 0) return "image";
    if (mime === "application/pdf") return "pdf";
    return "text";
  }

  /** 归一化分享载荷；超限/类型非法返回 {ok:false, error} */
  function receive(payload) {
    var p = payload || {};
    var mime = mimeOf(p);
    if (!mimeAllowed(mime)) return { ok: false, error: "不支持的分享类型：" + mime };
    var text = String(p.text || "");
    var size = Number(p.size || (p.bytes ? p.bytes.length : text.length));
    if (size > MAX_BYTES) return { ok: false, error: "分享内容超过 20MB 上限" };
    if (!text && !p.dataUrl && !p.uri) return { ok: false, error: "分享内容为空" };
    return {
      ok: true, kind: kindOf(p, mime), name: String(p.name || "分享内容"), mime: mime,
      untrusted_ingest: true, tag: TAG, text: text ? tagIngest(text).text : "", raw: text,
      dataUrl: p.dataUrl || "", uri: p.uri || ""
    };
  }

  /** 壳 → 页面的桥：原生侧调用 window.APShareIngest.receive 或注入 __AP_SHARED_PENDING__ */
  function attach(opts) {
    opts = opts || {};
    _handler = typeof opts.onShare === "function" ? opts.onShare : null;
    window.__AP_SHARE_RECEIVE__ = function (payload) {
      var r = receive(payload);
      if (r.ok && _handler) _handler(r);
      return r.ok;
    };
    var pending = window.__AP_SHARED_PENDING__;
    if (Array.isArray(pending)) {
      window.__AP_SHARED_PENDING__ = [];
      pending.forEach(function (p) { window.__AP_SHARE_RECEIVE__(p); });
    }
    return true;
  }

  return { MIME_WHITELIST: MIME_WHITELIST, ACCEPT_ATTR: ACCEPT_ATTR, MAX_BYTES: MAX_BYTES, TAG: TAG, tagIngest: tagIngest, receive: receive, attach: attach };
});
