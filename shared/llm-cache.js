/**
 * llm-cache.js —— 模型调用缓存与缓存键纪律（第三轮 §14.4）
 * ===========================================================
 * 为什么要有这层：出题、抽图、链接候选三类调用每次都真的出网，
 * 同样的教材上下文反复问同一句，等于反复付钱、反复等、反复有失败机会。
 * 但「缓存键直接拼用户原文」是危险的：键会落进 localStorage，
 * 明文教材片段被抄进键里，等于把内容复制到另一处存储，还可能被导出。
 *
 * 纪律（键的构成）：
 *   键 = sha256(规范化(输入)) + 模型标识 + 提示版本 + 参数指纹
 * 键里**只有摘要与元数据**，没有用户明文；原始输入只以摘要形式参与。
 *
 * 缓存命中不重复出网：命中直接返回既有结果，并标记 fromCache 让 UI 能说「来自缓存」。
 * 缓存存在 ap:cache 分片（与学习状态分片分开），可整片清除；清缓存不动学习进度。
 *
 * 纯逻辑：哈希用 WebCrypto（浏览器与 Node 18+ 都有），不依赖 DOM、不直接碰 localStorage
 * （存储由调用方注入 ls，测试可用内存实现）。
 *
 * UMD：浏览器 window.APCache；Node require("./shared/llm-cache.js")（llm_cache_runner.js 测）。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APCache = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var CACHE_KEY = "ap:cache";
  var MAX_ENTRIES = 200;      // 上限：缓存是加速器不是档案，超了丢最旧的
  var KEY_PREFIX = "llmc1:";  // 版本前缀：提示版本或键算法变了就换前缀，旧条目自然失效

  /** 稳定序列化：对象键按字典序，保证同内容同键（JSON.stringify 的键序不保证）。 */
  function stableStringify(v) {
    if (v === null || v === undefined) return "null";
    if (typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
    var keys = Object.keys(v).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      if (v[keys[i]] === undefined) continue;
      parts.push(JSON.stringify(keys[i]) + ":" + stableStringify(v[keys[i]]));
    }
    return "{" + parts.join(",") + "}";
  }

  /** 取摘要：优先 WebCrypto；不可用时返回 null（调用方跳过缓存，不降级成弱哈希）。 */
  function digest(text) {
    var c = typeof globalThis !== "undefined" ? globalThis.crypto : null;
    if (!c || !c.subtle || typeof TextEncoder === "undefined") return Promise.resolve(null);
    try {
      return c.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buf) {
        var bytes = new Uint8Array(buf), out = "";
        for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
        return out;
      });
    } catch (e) {
      return Promise.resolve(null);   // 摘要不可用就当没有缓存能力，不静默用弱哈希
    }
  }

  /**
   * 算缓存键。
   * @param {object} spec {input:string, model:string, promptVersion:string, params:object}
   * @returns {Promise<string|null>} 形如 llmc1:<64位hex>:<model>:<promptVersion>:<params摘要>；
   *   摘要不可用时返回 null（调用方应跳过缓存）。
   */
  function keyOf(spec) {
    spec = spec || {};
    var input = String(spec.input == null ? "" : spec.input);
    var model = String(spec.model == null ? "" : spec.model);
    var pv = String(spec.promptVersion == null ? "" : spec.promptVersion);
    var params = spec.params == null ? "" : stableStringify(spec.params);
    // 摘要只覆盖输入本体；参数与版本直接进键但必须已规范化（不含自由文本）
    return digest(input).then(function (sum) {
      if (!sum) return null;
      return KEY_PREFIX + sum + ":" + model + ":" + pv + ":" + digestOfString(params);
    });
  }

  /** 短的确定性摘要（非密码学）：只用于模型/版本/参数这些低熵元数据。 */
  function digestOfString(s) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 + c + i, 0x85ebca6b) >>> 0;
    }
    return ("00000000" + h1.toString(16)).slice(-8) + ("00000000" + h2.toString(16)).slice(-8);
  }

  /** 读整片缓存；坏数据当空片（缓存坏了不该挡住学习）。 */
  function readAll(ls) {
    if (!ls) return {};
    try {
      var raw = ls.getItem(CACHE_KEY);
      if (raw == null) return {};
      var v = JSON.parse(raw);
      if (!v || typeof v !== "object" || Array.isArray(v)) return {};
      return v;
    } catch (e) {
      return {};
    }
  }

  /** 写整片缓存；超过上限丢最旧的。 */
  function writeAll(ls, obj) {
    if (!ls) return false;
    var keys = Object.keys(obj);
    if (keys.length > MAX_ENTRIES) {
      keys.sort(function (a, b) { return (obj[a].ts || 0) - (obj[b].ts || 0); });
      for (var i = 0; i < keys.length - MAX_ENTRIES; i++) delete obj[keys[i]];
    }
    try {
      ls.setItem(CACHE_KEY, JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;   // 配额满：缓存写不进去不影响主流程
    }
  }

  /** 读一条；未命中返回 null。 */
  function get(ls, key) {
    if (!key) return null;
    var all = readAll(ls);
    var hit = all[key];
    if (!hit) return null;
    hit.hits = (hit.hits || 0) + 1;
    hit.ts = Date.now();
    writeAll(ls, all);
    return { value: hit.value, fromCache: true, hits: hit.hits };
  }

  /** 写一条。 */
  function put(ls, key, value, now) {
    if (!key) return false;
    var all = readAll(ls);
    all[key] = { value: value, ts: now || Date.now(), hits: 1 };
    return writeAll(ls, all);
  }

  /** 整片清除（与学习进度无关）。 */
  function clear(ls) {
    if (!ls) return false;
    try { ls.removeItem(CACHE_KEY); return true; } catch (e) { return false; }
  }

  /** 缓存条目数（UI 展示用）。 */
  function size(ls) {
    return Object.keys(readAll(ls)).length;
  }

  /**
   * 带缓存的调用包装：命中不出网，未命中调用 produce 并写入。
   * @param {object} ls localStorage 或等价实现
   * @param {object} spec 缓存键规格
   * @param {function} produce 无参或接收 key 的异步函数，返回要缓存的值
   * @returns {Promise<{value:*, fromCache:boolean}>}
   */
  function wrap(ls, spec, produce) {
    return keyOf(spec).then(function (key) {
      if (key) {
        var hit = get(ls, key);
        if (hit) return { value: hit.value, fromCache: true };
      }
      return Promise.resolve(produce(key)).then(function (value) {
        if (key) put(ls, key, value);
        return { value: value, fromCache: false };
      });
    });
  }

  return {
    CACHE_KEY: CACHE_KEY,
    MAX_ENTRIES: MAX_ENTRIES,
    KEY_PREFIX: KEY_PREFIX,
    stableStringify: stableStringify,
    digestOfString: digestOfString,
    keyOf: keyOf,
    readAll: readAll,
    writeAll: writeAll,
    get: get,
    put: put,
    clear: clear,
    size: size,
    wrap: wrap
  };
});