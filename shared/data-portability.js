/**
 * data-portability.js —— 数据导入（与导出配对，审计走查第 10 步）
 * =========================================================================
 * 背景：页面一直有「导出数据」，却没有导入入口，换设备只能导出不能恢复。
 * 本模块只做三件事：读文件、校验结构、清掉原型污染键；合并与落盘交给页面
 * 已有的 migrate()/save()，避免出现第二套迁移逻辑。
 *
 * 安全边界：导入文件来自用户本机；仍按不可信输入处理——限制体积、拒绝
 * `__proto__` / `constructor` / `prototype` 键，防止合并时污染原型。
 *
 * UMD：浏览器 window.APDataPortability；Node 下可 require 做单测。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APDataPortability = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_BYTES = 20 * 1024 * 1024;
  var BAD_KEYS = { __proto__: 1, constructor: 1, prototype: 1 };

  /** 递归删除原型污染键（JSON.parse 后这些键是普通自有属性，合并时会触发 setter） */
  function sanitize(value, depth) {
    depth = depth || 0;
    if (depth > 40) return null;
    if (Array.isArray(value)) {
      return value.slice(0, 50000).map(function (v) {
        return sanitize(v, depth + 1);
      });
    }
    if (value && typeof value === "object") {
      var out = {};
      Object.keys(value).forEach(function (k) {
        if (BAD_KEYS[k]) return;
        out[k] = sanitize(value[k], depth + 1);
      });
      return out;
    }
    return value;
  }

  /**
   * 校验导入文本。
   * @returns {{ok:boolean, data:object|null, error:string}}
   */
  function validate(text) {
    var raw = String(text || "");
    if (raw.length > MAX_BYTES) return { ok: false, data: null, error: "文件超过 20MB，拒绝导入" };
    var obj;
    try {
      obj = JSON.parse(raw);
    } catch (e) {
      return { ok: false, data: null, error: "不是合法 JSON：" + (e.message || e) };
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { ok: false, data: null, error: "顶层必须是 JSON 对象" };
    }
    var hasBooks = Array.isArray(obj.books) && obj.books.length > 0;
    var hasLegacy = Array.isArray(obj.nodes) && obj.nodes.length > 0;
    if (!hasBooks && !hasLegacy) {
      return { ok: false, data: null, error: "缺少 books（或旧版 nodes），不像是本应用导出的数据" };
    }
    return { ok: true, data: sanitize(obj), error: "" };
  }

  /**
   * 装配导入入口：按钮 → 隐藏 file input → 校验 → 回调。
   * @param {{buttonId?:string, fileInputId?:string, onData?:Function, onError?:Function}} opts
   */
  function attach(opts) {
    opts = opts || {};
    var btn = document.getElementById(opts.buttonId || "btnImportData");
    var input = document.getElementById(opts.fileInputId || "dataFileInput");
    if (!btn || !input) return false;
    btn.onclick = function () {
      input.click();
    };
    input.onchange = function () {
      var f = this.files && this.files[0];
      this.value = "";
      if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        var out = validate(String(r.result || ""));
        if (!out.ok) {
          if (opts.onError) opts.onError(out.error);
          return;
        }
        // 导入会覆盖当前本机状态，属于破坏性操作，必须二次确认
        if (typeof window.confirm === "function" && !window.confirm("导入会覆盖当前本机数据，继续？")) return;
        if (opts.onData) opts.onData(out.data);
      };
      r.onerror = function () {
        if (opts.onError) opts.onError("读取文件失败");
      };
      r.readAsText(f);
    };
    return true;
  }

  return { validate: validate, attach: attach, sanitize: sanitize, MAX_BYTES: MAX_BYTES };
});
