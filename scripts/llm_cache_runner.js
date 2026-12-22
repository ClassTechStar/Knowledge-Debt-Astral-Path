// llm_cache_runner.js —— 缓存键纪律金样 runner（shared/llm-cache.js）
// 断言：键由摘要拼成（不含用户明文）、同输入同键、换模型/版本/参数换键、
//        命中不重复出网、缓存可整片清除。
// 输出机器可读 JSON（scripts/verify_cache_keys.py 消费）；退出码 0 = 全绿。
"use strict";
const path = require("path");
const cache = require(path.join(__dirname, "..", "shared", "llm-cache.js"));

const checks = [];
// 断言可能是异步的（keyOf 走 WebCrypto），必须 await——否则异步断言里的失败
// 会被吞成「通过」，门禁就成了假绿。
async function check(id, name, fn) {
  try {
    const detail = await fn();
    checks.push({ id, name, ok: true, detail: String(detail == null ? "ok" : detail) });
  } catch (e) {
    checks.push({ id, name, ok: false, detail: String((e && e.message) || e) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 内存 localStorage 替身：够用且不碰真存储。 */
function memLs() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _raw: m
  };
}

// 教材片段当输入：门禁要证明它不出现在键里
const SECRET = "这是教材里的敏感原文片段ABCDEF";
const SPEC = { input: SECRET, model: "mimo-x", promptVersion: "pv1", params: { temp: 0.6, n: 1 } };

(async function main() {
  const key = await cache.keyOf(SPEC);

  await check("CK-01", "键可计算且带版本前缀", () => {
    assert(typeof key === "string" && key.length > 0, "keyOf 返回空");
    assert(key.indexOf(cache.KEY_PREFIX) === 0, "键缺版本前缀：" + key);
    return key.slice(0, 24) + "…";
  });

  await check("CK-02", "键不含用户原文（长片段）", () => {
    assert(key.indexOf(SECRET) < 0, "键里出现了输入原文：" + key);
    return "ok";
  });

  await check("CK-03", "键不含用户原文的任意 6 字以上片段", () => {
    for (let i = 0; i + 6 <= SECRET.length; i++) {
      const frag = SECRET.slice(i, i + 6);
      assert(key.indexOf(frag) < 0, "键里出现了原文片段：" + frag);
    }
    return "ok";
  });

  await check("CK-04", "同输入同键（可命中）", async () => {
    const k2 = await cache.keyOf(SPEC);
    assert(k2 === key, "同输入算出不同键");
    return "ok";
  });

  await check("CK-05", "换模型换键", async () => {
    const k2 = await cache.keyOf(Object.assign({}, SPEC, { model: "mimo-y" }));
    assert(k2 !== key, "换模型后键没变");
    return "ok";
  });

  await check("CK-06", "换提示版本换键", async () => {
    const k2 = await cache.keyOf(Object.assign({}, SPEC, { promptVersion: "pv2" }));
    assert(k2 !== key, "换提示版本后键没变");
    return "ok";
  });

  await check("CK-07", "换参数换键", async () => {
    const k2 = await cache.keyOf(Object.assign({}, SPEC, { params: { temp: 0.9, n: 1 } }));
    assert(k2 !== key, "换参数后键没变");
    return "ok";
  });

  await check("CK-08", "参数键序无关（同内容同键）", async () => {
    const a = await cache.keyOf({ input: "x", model: "m", promptVersion: "v", params: { a: 1, b: 2 } });
    const b = await cache.keyOf({ input: "x", model: "m", promptVersion: "v", params: { b: 2, a: 1 } });
    assert(a === b, "参数键序影响了键");
    return "ok";
  });

  await check("CK-09", "命中不重复出网", async () => {
    const ls = memLs();
    let calls = 0;
    const produce = async () => { calls++; return "生成结果"; };
    const r1 = await cache.wrap(ls, SPEC, produce);
    const r2 = await cache.wrap(ls, SPEC, produce);
    assert(calls === 1, "出网次数应为 1，实际 " + calls);
    assert(r1.fromCache === false && r2.fromCache === true, "fromCache 标记不对");
    assert(r2.value === "生成结果", "命中返回值不对");
    return "ok";
  });

  await check("CK-10", "缓存可整片清除且不影响其它分片", () => {
    const ls = memLs();
    ls.setItem("ap:answers", "{\"mastery\":{}}");
    cache.put(ls, "k1", "v1");
    assert(cache.size(ls) === 1, "缓存条目数不对");
    cache.clear(ls);
    assert(cache.size(ls) === 0, "清除后仍有条目");
    assert(ls.getItem("ap:answers") === "{\"mastery\":{}}", "清除缓存误删了学习状态");
    return "ok";
  });

  await check("CK-11", "坏缓存数据当空片（不挡学习）", () => {
    const ls = memLs();
    ls.setItem(cache.CACHE_KEY, "{不是 JSON");
    assert(cache.size(ls) === 0, "坏数据未被当空片");
    return "ok";
  });

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.filter((c) => !c.ok);
  for (const c of failed) console.error("FAIL " + c.id + " " + c.name + " — " + c.detail);
  console.log(JSON.stringify({ checks, passed, total: checks.length }));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error("runner 崩溃：" + ((e && e.message) || e));
  console.log(JSON.stringify({ checks, passed: 0, total: checks.length }));
  process.exit(1);
});