/**
 * diagnosis.js —— 错因链诊断与恢复路径
 * ===========================================================
 * 为什么要有这个模块：答错只说「为什么错」没有用——学生真正缺的那一环往往在更深的
 * 先修上。本模块沿先修边回溯出**错因链**（真正缺口在哪），
 * 再给出**恢复路径**（按什么顺序补、每步做几题）。
 *
 * 与 src/AstralPath.Core/Diagnosis/*.cs 同语义，共用 eval/golden/root-cause.json 金样
 * （scripts/root_cause_runner.js 与 tests/AstralPath.Core.Tests/RootCauseTests.cs 对拍）。
 *
 * 边方向约定（写死，别改）：
 *   edges = [{from, to}]，表示 to 依赖 from —— **from 是 to 的先修**（先学 from 再学 to）。
 *   与 shared/graph-cache.js 的先修表（pre[to] 收集 from）、Core 的 GraphTopology 一致。
 *   兼容别名 {from_kp, to_kp}（图包的另一种写法），规范写法仍是 {from, to}。
 *
 * 口径：
 *   掌握度 mastery 是 0..1 归一化值；不在表里视为 0（缺口）；越界钳到 [0,1]。
 *   status 分档：missing(<0.4) / weak(<0.7) / strong(其余)。
 *     阈值口径 0.4 / 0.7，见方案 §6.1（AdaptIQ 经验值），待集成方并入 FormulaConstants；
 *     此处两侧代码都用字面常量，不改 FormulaConstants.cs。
 *   BFS 沿「先修」方向回溯，深度上限 opts.depth（默认 2，限 1..3），visited 集合防环。
 *   根因 = 链上掌握度最低者；并列取深度更深者；再并列取 kp_id 字典序较小者。
 *
 * 恢复路径（方案 §6.2）：
 *   ≤5 步，每步 = 一个知识点 + 建议题数（1..3，越弱建议越多：missing=3 / weak=2 / strong=1）。
 *   分类序：先修已掌握 → 根因 → 链上其它弱点 → 原错题；
 *   但「每步的前修必须排在更早」是硬约束，所以最终顺序由前置序重排
 *   （已掌握的前修若本身依赖缺口，就排到缺口之后——先补地基再回看地基）。
 *   今日任务（方案 §6.6）：只推 1 步进今日，今日任务上限 3 条；
 *   opts.todayCount 表达今日已有任务数，≥3 时不推（todaySlots=0），不另起一套任务。
 *   路径只是推荐顺序：不改分数、不动销账。
 *
 * 叙事禁语以 src/AstralPath.Core/Formula/FormulaWeights.cs 的 BannedWords 为准，
 * 本模块的文案不触碰其中任何一条。
 *
 * UMD：浏览器 window.APDiagnosis，Node require("./shared/diagnosis.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APDiagnosis = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MISSING_AT = 0.4;   // 阈值口径 0.4 / 0.7，见方案 §6.1，待集成方并入 FormulaConstants
  var WEAK_AT = 0.7;
  var DEPTH_MIN = 1, DEPTH_MAX = 3, DEPTH_DEFAULT = 2;
  var MAX_STEPS = 5;      // 恢复路径步数硬上限（方案 §6.2）
  var DAILY_CAP = 3;      // 今日任务条数上限（方案 §6.6）

  /** 掌握度分档：missing(<0.4) / weak(<0.7) / strong(其余)。 */
  function statusOf(mastery) {
    if (mastery < MISSING_AT) return "missing";
    if (mastery < WEAK_AT) return "weak";
    return "strong";
  }

  /** 整数钳位；非法值回落到默认值。 */
  function clampInt(v, lo, hi, dflt) {
    var n = Math.trunc(Number(v));
    if (!isFinite(n)) return dflt;
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }

  /** 掌握度读取：缺失 / 非法一律视为 0（缺口），越界钳到 [0,1]。 */
  function masteryOf(mastery, id) {
    if (!mastery || typeof mastery !== "object") return 0;
    var v = mastery[id];
    if (typeof v !== "number" || !isFinite(v)) return 0;
    if (v < 0) return 0;
    if (v > 1) return 1;
    return v;
  }

  /**
   * 先修邻接表：prereqMap[to] = [from…]。
   * 规范写法 {from,to}；{from_kp,to_kp} 作为兼容别名。
   */
  function prereqMapOf(edges) {
    var map = {};
    (Array.isArray(edges) ? edges : []).forEach(function (e) {
      if (!e) return;
      var from = e.from != null ? e.from : e.from_kp;
      var to = e.to != null ? e.to : e.to_kp;
      if (from == null || to == null) return;
      from = String(from);
      to = String(to);
      if (!map[to]) map[to] = [];
      if (map[to].indexOf(from) < 0) map[to].push(from);
    });
    return map;
  }

  /** 链上排序：深度浅的在前；同深度按 kp_id 字典序（两端必须一致，故用码位序）。 */
  function cmpLink(a, b) {
    if (a.depth !== b.depth) return a.depth - b.depth;
    if (a.kpId === b.kpId) return 0;
    return a.kpId < b.kpId ? -1 : 1;
  }

  /**
   * BFS 回溯：从 kpId 出发沿先修方向走，深度上限 depth。
   * visited 在入队时打标，先修边成环时不会重复展开、也不会死循环。
   */
  function buildChain(kpId, prereqMap, mastery, depth) {
    var visited = {};
    visited[kpId] = 0;
    var queue = [kpId];
    var links = [];
    var head = 0;
    while (head < queue.length) {
      var cur = queue[head];
      head++;
      var d = visited[cur];
      var m = masteryOf(mastery, cur);
      links.push({ kpId: cur, mastery: m, status: statusOf(m), depth: d });
      if (d >= depth) continue;
      var ps = prereqMap[cur] || [];
      for (var i = 0; i < ps.length; i++) {
        var p = ps[i];
        if (Object.prototype.hasOwnProperty.call(visited, p)) continue;
        visited[p] = d + 1;
        queue.push(p);
      }
    }
    links.sort(cmpLink);
    return links;
  }

  /** 根因裁决：掌握度最低 → 深度更深 → kp_id 字典序较小。 */
  function pickRoot(links) {
    var best = links[0];
    for (var i = 1; i < links.length; i++) {
      var l = links[i];
      if (l.mastery < best.mastery) { best = l; continue; }
      if (l.mastery > best.mastery) continue;
      if (l.depth > best.depth) { best = l; continue; }
      if (l.depth === best.depth && l.kpId < best.kpId) best = l;
    }
    return best;
  }

  /** 链内直接先修表（只收链上节点），供恢复路径排前置序。 */
  function chainPrereqs(links, prereqMap) {
    var inChain = {};
    links.forEach(function (l) { inChain[l.kpId] = 1; });
    var out = {};
    links.forEach(function (l) {
      var ps = prereqMap[l.kpId] || [];
      out[l.kpId] = ps.filter(function (p) { return inChain[p] === 1; });
    });
    return out;
  }

  /**
   * 错因链诊断。
   * @param {string} kpId   错题所属知识点
   * @param {Array} edges   [{from,to}]，to 依赖 from（from 是先修）
   * @param {object} mastery {kpId: 0..1}
   * @param {object} [opts] {depth} 回溯深度（1..3，默认 2）
   * @returns {{kpId,rootCause,chain,status,prereqs}}
   */
  function rootCause(kpId, edges, mastery, opts) {
    opts = opts || {};
    var id = kpId == null ? "" : String(kpId);
    var depth = clampInt(opts.depth, DEPTH_MIN, DEPTH_MAX, DEPTH_DEFAULT);
    var prereqMap = prereqMapOf(edges);
    var links = buildChain(id, prereqMap, mastery, depth);
    var root = pickRoot(links);
    return {
      kpId: id,
      rootCause: { kpId: root.kpId, mastery: root.mastery, status: root.status },
      chain: links,
      status: root.status,
      prereqs: chainPrereqs(links, prereqMap)
    };
  }

  /** 同类内的排序：深的（更底层）先，同深度按 kp_id。 */
  function baseOrder(list) {
    return list.slice().sort(function (a, b) {
      if (a.depth !== b.depth) return b.depth - a.depth;
      if (a.kpId === b.kpId) return 0;
      return a.kpId < b.kpId ? -1 : 1;
    });
  }

  /**
   * 选出进入恢复路径的知识点（不含原错题，它永远收尾）。
   * 预算优先级：根因 → 其它弱点 → 已掌握（预算不够时先丢已掌握）。
   * 输出顺序：已掌握 → 根因 → 其它弱点（方案 §6.2 分类序，前置序在下一步重排）。
   */
  function selectKept(candidates, rootKp, budget) {
    var root = [], weakRaw = [], masteredRaw = [];
    candidates.forEach(function (l) {
      var id = String(l.kpId);
      if (id === rootKp) root.push(l);
      else if (l.status === "strong") masteredRaw.push(l);
      else weakRaw.push(l);
    });
    var weak = baseOrder(weakRaw);
    var mastered = baseOrder(masteredRaw);
    var kept = {};
    root.concat(weak, mastered).slice(0, Math.max(0, budget)).forEach(function (l) {
      kept[String(l.kpId)] = 1;
    });
    return mastered.concat(root, weak).filter(function (l) { return kept[String(l.kpId)] === 1; });
  }

  /**
   * 前置序重排：DFS 后序输出，保证「每步的先修都排在更早」（环内回边例外）。
   * 已掌握的前修若本身依赖链上缺口，会被自动挪到缺口之后。
   */
  function orderByPrerequisites(list, prereqs) {
    var byId = {};
    list.forEach(function (l) { byId[l.kpId] = l; });
    var visited = {};
    var out = [];
    function visit(l) {
      if (visited[l.kpId]) return;
      visited[l.kpId] = 1;
      var ps = (prereqs && prereqs[l.kpId]) || [];
      for (var i = 0; i < ps.length; i++) {
        if (byId[ps[i]]) visit(byId[ps[i]]);
      }
      out.push(l);
    }
    list.forEach(function (l) { visit(l); });
    return out;
  }

  /** 建议题数默认映射：越弱建议越多（missing=3 / weak=2 / strong=1）。 */
  function defaultQuestions(status) {
    if (status === "missing") return 3;
    if (status === "weak") return 2;
    return 1;
  }

  /** 建议题数：opts.questionsOf 可注入（函数或映射），结果钳到 1..3。 */
  function questionsFor(link, opts) {
    var of = opts.questionsOf;
    var q = null;
    if (typeof of === "function") q = of(link.kpId);
    else if (of && typeof of === "object") q = of[link.kpId];
    var n = Math.trunc(Number(q));
    if (q == null || !isFinite(n)) n = defaultQuestions(link.status);
    if (n < 1) n = 1;
    if (n > 3) n = 3;
    return n;
  }

  function stepOf(link, opts) {
    return {
      kpId: link.kpId,
      mastery: link.mastery,
      status: link.status,
      questions: questionsFor(link, opts)
    };
  }

  /** 今日只推 1 步：取路径里第一个非「已掌握」的步骤（真缺口），没有就取第 1 步。 */
  function pickToday(steps) {
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].status !== "strong") return [steps[i]];
    }
    return steps.length ? [steps[0]] : [];
  }

  /**
   * 恢复路径：≤maxSteps（默认 5，钳到 1..5）步。
   * opts: {maxSteps, todayCount, questionsOf}。
   * todayCount = 今日已有任务数（上限 3）；只推 1 步进今日，今日已满则不推。
   */
  function recoveryPath(diagnosis, opts) {
    opts = opts || {};
    var limit = clampInt(opts.maxSteps, 1, MAX_STEPS, MAX_STEPS);
    var todayCount = Math.max(0, Math.trunc(Number(opts.todayCount) || 0));
    if (!diagnosis || !Array.isArray(diagnosis.chain)) {
      return { steps: [], originalKpId: "", todaySlots: 0, todaySteps: [] };
    }
    var chain = diagnosis.chain;
    var origin = diagnosis.kpId == null ? "" : String(diagnosis.kpId);
    var rootKp = diagnosis.rootCause ? String(diagnosis.rootCause.kpId) : "";
    var candidates = chain.filter(function (l) { return String(l.kpId) !== origin; });
    var kept = selectKept(candidates, rootKp, limit - 1);
    var ordered = orderByPrerequisites(kept, diagnosis.prereqs || {});
    var steps = ordered.map(function (l) { return stepOf(l, opts); });
    var originLink = null;
    for (var i = 0; i < chain.length; i++) {
      if (String(chain[i].kpId) === origin) { originLink = chain[i]; break; }
    }
    if (originLink) steps.push(stepOf(originLink, opts));
    var slots = todayCount < DAILY_CAP ? 1 : 0;
    return {
      steps: steps,
      originalKpId: origin,
      todaySlots: slots,
      todaySteps: slots > 0 ? pickToday(steps) : []
    };
  }

  /** 叙事用：0..1 掌握度换算成 0..10（floor(x*10+0.5)，两端同为 IEEE754 双精度）。 */
  function toTen(mastery) {
    return Math.floor(mastery * 10 + 0.5);
  }

  /**
   * 找 Y（根因）的直接先修 Z：链上比 Y 深一层的节点里掌握度最低者
   * （并列取更深、再并列取 kp_id 较小）；找不到就没有「而 Y 依赖 Z」子句。
   */
  function findPrereqOf(chain, y) {
    var target = null;
    for (var i = 0; i < chain.length; i++) {
      if (String(chain[i].kpId) === y) { target = chain[i]; break; }
    }
    if (!target) return null;
    var best = null;
    for (var j = 0; j < chain.length; j++) {
      var l = chain[j];
      if (l.depth !== target.depth + 1) continue;
      if (!best) { best = l; continue; }
      if (l.mastery < best.mastery) { best = l; continue; }
      if (l.mastery > best.mastery) continue;
      if (l.depth > best.depth) { best = l; continue; }
      if (l.depth === best.depth && l.kpId < best.kpId) best = l;
    }
    return best;
  }

  /**
   * 一句中文叙事（方案 §6.1 模板口径）：
   * 「这道题需要 X；你更可能在 Y 上有缺口（Y 掌握度 a/10），而 Y 依赖 Z（b/10）。」
   * 根因即原题、或整条链都不弱时另有两套降级文案。
   */
  /**
   * 一句中文叙事（方案 §6.1 模板口径）。
   * opts.titleOf：知识点 ID → 展示名的映射函数。缺省时直接用 ID
   * （金样按 ID 断言；页面侧传标题映射，学习者看到的是概念名而不是 N01）。
   */
  function narrate(diagnosis, opts) {
    if (!diagnosis || !diagnosis.rootCause) return "";
    var nameOf = (opts && typeof opts.titleOf === "function") ? opts.titleOf : function (id) { return id; };
    var x = diagnosis.kpId == null ? "" : nameOf(String(diagnosis.kpId));
    var yId = String(diagnosis.rootCause.kpId);
    var y = nameOf(yId);
    var a = toTen(diagnosis.rootCause.mastery);
    var chain = Array.isArray(diagnosis.chain) ? diagnosis.chain : [];
    if (yId === x) {
      if (diagnosis.rootCause.status === "strong") {
        return "这道题需要 " + x + "；前置链的掌握度都在 " + a + "/10 以上，先回到 " + x + " 再确认一次。";
      }
      return "这道题需要 " + x + "；你在 " + x + " 上的掌握度是 " + a + "/10，先把这个基础补回来。";
    }
    var z = findPrereqOf(chain, yId);
    if (!z) {
      return "这道题需要 " + x + "；你更可能在 " + y + " 上有缺口（" + y + " 掌握度 " + a + "/10）。";
    }
    return "这道题需要 " + x + "；你更可能在 " + y + " 上有缺口（" + y + " 掌握度 " + a
      + "/10），而 " + y + " 依赖 " + nameOf(String(z.kpId)) + "（" + toTen(z.mastery) + "/10）。";
  }

  return {
    MISSING_AT: MISSING_AT,
    WEAK_AT: WEAK_AT,
    MAX_STEPS: MAX_STEPS,
    DAILY_CAP: DAILY_CAP,
    statusOf: statusOf,
    rootCause: rootCause,
    recoveryPath: recoveryPath,
    narrate: narrate
  };
});
