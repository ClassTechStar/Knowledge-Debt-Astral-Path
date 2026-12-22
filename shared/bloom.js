/**
 * bloom.js —— Bloom 认知层标注与选题（层级维）
 * ===========================================================
 * 为什么要有这个模块：题库原先只有「难度 1~3」一维，同一知识点抽出来的题认知
 * 要求几乎一样——练的是「记住结论」，不是「会用、会拆」。上级方案（第三轮深度
 * 优化）§7.6/§9.1 要求题目标注 Bloom 认知层，并按「节点层 × 层级维 × 难度」
 * 三维选题；本模块只负责其中的「层级维」，节点层（知债 sale 权重）与难度维
 * 由页面侧组合，本模块不碰节点权重、不碰难度权重。
 *
 * 层级定义（Evaluate/Create 不进题库，一节课最高到 Analyze）：
 *   1 Remember   记忆：是什么 / 叫什么 / 属于哪一类 / 语法记号 / 枚举项
 *   2 Understand 理解：含义 / 作用 / 机制 / 规则陈述 / 为什么 / 表现
 *   3 Apply      应用：把规则落到具体对象或数值上算出来（运算、套公式、执行流程）
 *   4 Analyze    分析：排序、匹配、跨条目辨析、多选辨别
 *
 * 序列规则（§7.6）：
 *   · 一次不跳级：下一题层级 ≤ min(4, 该节点已做过的最高层级 + 1)；
 *   · Apply 卡住就留在 Apply 换情境，不自动升到 Analyze；
 *   · 最高层 4：Analyze 是题库天花板；
 *   · 「太简单/太难」是学习者的主动信号，允许在自动序列之上/之下再挪一格
 *     （仍钳在 1~4）；自动序列本身永远不跳级。
 *
 * 随机源可注入：页面传 Math.random，金样 runner 传定序随机，两端结果可复现。
 * UMD：浏览器 window.APBloom；Node require("./shared/bloom.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APBloom = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var LEVELS = { 1: "Remember", 2: "Understand", 3: "Apply", 4: "Analyze" };
  var MIN_LEVEL = 1;
  var MAX_LEVEL = 4;

  // bloom_level 缺失时的回退表：先看题型的典型认知要求；choice 因难度跨度大，
  // 再按 difficulty 细分（难度 1 记忆 / 2 理解 / 3 应用）。
  var KIND_FALLBACK = {
    multiple_choice: 4,  // 多选辨别：逐项判断「哪些属于/不属于」
    matching: 4,         // 匹配：把概念与所属类别配对
    ordering: 4,         // 排序：排出流程先后
    true_false: 2,       // 判断陈述：事实或机制陈述，需判断推理
    fill_blank: 1,       // 填空：直接填术语
    choice: 2,           // choice 缺难度时的保守默认（理解层）
  };

  /** 层级合法性：只认 1~4 的整数（数字或数字字符串）。 */
  function isLevel(v) {
    var n = typeof v === "string" ? Number(v) : v;
    return typeof n === "number" && isFinite(n) && Math.floor(n) === n && n >= MIN_LEVEL && n <= MAX_LEVEL;
  }

  /** 钳制到 1~4：越界取最近边界，非法值取下界（宁可给低层级）。 */
  function clampLevel(v) {
    var n = Math.round(Number(v));
    if (!isFinite(n) || n < MIN_LEVEL) return MIN_LEVEL;
    if (n > MAX_LEVEL) return MAX_LEVEL;
    return n;
  }

  /**
   * 题目的认知层：优先读题库标注的 bloom_level；
   * 缺失或非法时按题型与难度回退推断（choice 看 difficulty，其余看 answer_kind）。
   */
  function levelOf(question) {
    var q = question || {};
    if (isLevel(q.bloom_level)) return Number(q.bloom_level);
    var kind = q.answer_kind || "choice";
    if (kind === "choice") {
      var d = Number(q.difficulty);
      if (d === 1 || d === 2 || d === 3) return d;
      return KIND_FALLBACK.choice;
    }
    return KIND_FALLBACK[kind] != null ? KIND_FALLBACK[kind] : KIND_FALLBACK.choice;
  }

  /** 已做过的最高层级：current 可为数字或层级数组；没有历史返回 0。 */
  function maxDone(current) {
    if (current == null) return 0;
    var list = Array.isArray(current) ? current : [current];
    var h = 0;
    for (var i = 0; i < list.length; i++) {
      var v = Number(list[i]);
      if (isFinite(v) && Math.floor(v) === v && v > h) h = v;
    }
    if (h > MAX_LEVEL) h = MAX_LEVEL;
    return h < MIN_LEVEL ? 0 : h;
  }

  /**
   * 下一题该给的层级。
   * @param {number|number[]} current 该节点已做过的层级（数字取其本身，数组取最大值）
   * @param {object} [opts] {calibrate,stuck,tooEasy,tooHard}
   */
  function nextLevel(current, opts) {
    var o = opts || {};
    var h = maxDone(current);
    var base = h + 1;              // 不跳级：下一题 ≤ 已做最高层 + 1
    if (base > MAX_LEVEL) base = MAX_LEVEL;
    if (base < MIN_LEVEL) base = MIN_LEVEL;
    if (o.calibrate) return 2;     // 首次进入节点：Remember 探针后以 Understand 起步
    if (o.stuck) {
      // Apply 卡住：留在 Apply 换情境；已在 Analyze 则不降级。
      return h >= MAX_LEVEL ? MAX_LEVEL : Math.min(3, base);
    }
    var target = base;
    if (o.tooHard) target = target - 1;
    if (o.tooEasy) target = target + 1;
    return clampLevel(target);
  }

  /** 取某个认知层的题目。 */
  function filterByLevel(questions, level) {
    var list = Array.isArray(questions) ? questions : [];
    var lv = clampLevel(level);
    return list.filter(function (q) { return levelOf(q) === lv; });
  }

  /** 回退池：不高于目标层级的最高层里存在的题目（没有则空池）。 */
  function fallbackPool(list, target) {
    for (var lv = clampLevel(target); lv >= MIN_LEVEL; lv--) {
      var cand = filterByLevel(list, lv);
      if (cand.length) return cand;
    }
    return [];
  }

  /**
   * 选一题：优先 opts.level，缺省用 nextLevel 从 opts.history 推出；
   * 同层内按 opts.rng 随机（rng 可注入，默认 Math.random）；
   * 同层为空时回退到「不高于目标层级的最高层」，仍为空返回 null。
   */
  function pickFor(questions, opts) {
    var list = Array.isArray(questions) ? questions : [];
    if (!list.length) return null;
    var o = opts || {};
    var target = isLevel(o.level) ? Number(o.level) : nextLevel(o.history != null ? o.history : o.current, o);
    var pool = filterByLevel(list, target);
    if (!pool.length) pool = fallbackPool(list, target);
    if (!pool.length) return null;
    var rand = typeof o.rng === "function" ? o.rng : Math.random;
    var r = Number(rand());
    if (!isFinite(r) || r < 0) r = 0;
    if (r >= 1) r = 0.999999999;   // 防止 r=1 越界
    var idx = Math.floor(r * pool.length);
    if (idx < 0) idx = 0;
    if (idx >= pool.length) idx = pool.length - 1;
    return pool[idx];
  }

  /**
   * 层级序列是否合法：层级须在 1~4；不得跳级（level ≤ min(4, 最高已做 + 1)）；
   * Apply 刚做过就想升 Analyze 也算越级——必须先在 Apply 换过情境
   * （历史里连续出现过两次 Apply）才允许升到 Analyze。
   */
  function sequenceOk(history, level) {
    var lv = Number(level);
    if (!isLevel(lv)) return false;
    var list = Array.isArray(history) ? history : [];
    var h = 0;
    for (var i = 0; i < list.length; i++) {
      var v = Number(list[i]);
      if (isFinite(v) && Math.floor(v) === v && v > h) h = v;
    }
    if (h > MAX_LEVEL) h = MAX_LEVEL;
    if (lv > Math.min(MAX_LEVEL, h + 1)) return false;   // 跳级
    if (lv > 3 && list.length && Number(list[list.length - 1]) === 3) {
      var trail = 0;                                      // 末尾连续 Apply 的次数
      for (var j = list.length - 1; j >= 0 && Number(list[j]) === 3; j--) trail++;
      if (trail < 2) return false;                        // Apply 越级
    }
    return true;
  }

  return {
    LEVELS: LEVELS,
    MIN_LEVEL: MIN_LEVEL,
    MAX_LEVEL: MAX_LEVEL,
    levelOf: levelOf,
    nextLevel: nextLevel,
    filterByLevel: filterByLevel,
    pickFor: pickFor,
    sequenceOk: sequenceOk,
  };
});
