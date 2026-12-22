/**
 * hint-ladder.js —— 五级提示阶梯（反依赖反馈）
 * ===========================================================
 * 为什么：答错立刻亮「为什么」，等于把答案直接交出去——用户照抄就能过，
 * 诊断也就失去意义。改成阶梯：先探问、再指位置、再点名构造、再给骨架，
 * 最后才揭示答案并要求回述，把「自己想出来」的空间还给用户。
 *
 * 反依赖硬约束：1–4 级提示文本不得包含正确答案 / 选项字母 / 选项文本。
 * 这条约束不靠调用方自觉：build() 生成 1–4 级后一律过守卫（leakCheck +
 * 选项文本检查），命中就退回该级的安全文案，由模块自身兜底。
 *
 * 纯本地模板 + 题库字段（kp_title / stem / why），1–4 级不调用模型；
 * 只有第 5 级揭示答案与 why，并追加一道「回述题」把答案变回自己的话。
 *
 * 与 src/AstralPath.Core/Coach/HintLadder.cs 同语义，共用
 * eval/golden/hint-ladder.json 金样（scripts/hint_ladder_runner.js 对拍）。
 *
 * UMD：浏览器 window.APHintLadder；Node require("./shared/hint-ladder.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APHintLadder = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var LEVELS = 5;       // 阶梯级数：1 探问 → 2 指位 → 3 命名 → 4 骨架 → 5 揭示
  var MAX_STALL = 3;    // 停滞上限：连续 3 次无实质进展才升到第 3 级
  var HINT_CAP = 4;     // 「再给点」最多给到骨架级；第 5 级只能由揭示触发
  var QUOTE_LIMIT = 30; // 题干摘录上限：太长会把无关条件一起端出来
  var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  var CLAUSE_END = "。！？；!?;\r\n"; // 题干分句符
  // 归一化时要剔除的标点：中英文都算，保证「答案是 A。」与「答案是a」等价
  var PUNCT = " \t\u3000!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~\u2018\u2019\u201c\u201d\u2014\u2026\u00b7\u3001\u3002\u3008\u3009\u300a\u300b\u300c\u300d\u300e\u300f\u3010\u3011\u3014\u3015\u301c";

  var L1_TEXT = "你觉得这道题在问什么？你先试了哪条路？";
  var L2_GENERIC = "回到题干给出的条件，先判断这一句在约束什么——这个条件对应哪个知识点？";
  var L3_GENERIC = "这里要用这一知识点的定义来判断，先回忆它的要点。";
  var L5_TAIL = "回述一下：用自己的话说一遍为什么是这个答案？";
  var NO_UNIQUE = "这道题没有唯一答案，下面是判断要点。";
  // 兜底的兜底：连通用文案都可能撞上选项文本时，用这几句不含业务词的句子
  var NEUTRAL = [
    "先别急着下结论，把题干再读一遍。",
    "回到题干里找那句限制条件。",
    "先回忆这个知识点的定义要点。",
    "先拆解题目要求的两步，再自己填空。"
  ];

  // ── 归一化：比对答案文本与选项字母必须同口径，否则全角/大小写/空格能绕过检查 ──

  function foldWidth(s) {
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xFF01 && c <= 0xFF5E) c -= 0xFEE0;
      else if (c === 0x3000) c = 32;
      out += String.fromCharCode(c);
    }
    return out;
  }

  function stripPunct(s) {
    var out = "";
    for (var i = 0; i < s.length; i++) {
      if (PUNCT.indexOf(s.charAt(i)) < 0) out += s.charAt(i);
    }
    return out;
  }

  // 比对答案文本用：全角折半角、去空白、去标点、小写
  function normText(s) {
    if (s == null) return "";
    return stripPunct(foldWidth(String(s)).toLowerCase().replace(/\s+/g, ""));
  }

  // 比对选项字母用：保留标点，因为点号与冒号本身就是字母标记的判据
  function normMark(s) {
    if (s == null) return "";
    return foldWidth(String(s)).toLowerCase().replace(/\s+/g, "");
  }

  function hasNorm(hay, needle) {
    var n = normText(needle);
    if (!n) return false;
    return normText(hay).indexOf(n) >= 0;
  }

  // ── 题目取数：与题库 schema 对齐，缺字段一律降级为「没有」 ──

  function kindOf(q) {
    return (q && q.answer_kind) || "choice";
  }

  function optionsOf(q) {
    return (q && (q.options || q.opts)) || [];
  }

  function trimmed(v) {
    return v == null ? "" : String(v).trim();
  }

  function toIndex(v) {
    if (typeof v === "number" && isFinite(v)) return Math.trunc(v);
    if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return parseInt(v, 10);
    return -1;
  }

  function correctIndexOf(q) {
    if (!q) return -1;
    if (q.correct_index != null) return toIndex(q.correct_index);
    if (q.ci != null) return toIndex(q.ci);
    return -1;
  }

  function indexList(q, key) {
    var list = q ? q[key] : null, out = [], i, n;
    if (!Array.isArray(list)) return out;
    for (i = 0; i < list.length; i++) {
      n = toIndex(list[i]);
      if (n >= 0) out.push(n);
    }
    return out;
  }

  function stringList(q, key) {
    var list = q ? q[key] : null, out = [], i;
    if (!Array.isArray(list)) return out;
    for (i = 0; i < list.length; i++) out.push(String(list[i]));
    return out;
  }

  function pairList(q) {
    var list = q ? q.pairs : null, out = [], i;
    if (!Array.isArray(list)) return out;
    for (i = 0; i < list.length; i++) {
      if (Array.isArray(list[i])) {
        out.push(list[i].map(function (x) { return String(x); }));
      }
    }
    return out;
  }

  // 正确答案文本：单选/多选取选项文本，匹配取右列，排序取排序项
  function answerTexts(q) {
    var kind = kindOf(q), out = [], opts = optionsOf(q), i;
    if (kind === "choice") {
      var ci = correctIndexOf(q);
      if (ci >= 0 && ci < opts.length) out.push(String(opts[ci]));
    } else if (kind === "multiple_choice") {
      var cor = indexList(q, "correct");
      for (i = 0; i < cor.length; i++) {
        if (cor[i] < opts.length) out.push(String(opts[cor[i]]));
      }
    } else if (kind === "matching") {
      var pairs = pairList(q);
      for (i = 0; i < pairs.length; i++) {
        if (pairs[i].length === 2) out.push(pairs[i][1]);
      }
    } else if (kind === "ordering") {
      out = stringList(q, "items");
    }
    return out;
  }

  // fill_blank 的可接受答案串：单列一类，泄漏判定要区分「答案文本」与「答案值」
  function answerValues(q) {
    if (kindOf(q) !== "fill_blank") return [];
    if (q && Array.isArray(q.answers)) return stringList(q, "answers");
    var a = q ? q.answer : null;
    return a != null ? [String(a)] : [];
  }

  // 选项文本（含匹配左右列与排序项）：1–4 级连错误选项也不许出现，
  // 否则「排除法」提示会变成反向暗示
  function optionTexts(q) {
    var out = [], opts = optionsOf(q), i;
    for (i = 0; i < opts.length; i++) out.push(String(opts[i]));
    if (kindOf(q) === "matching") {
      var pairs = pairList(q);
      for (i = 0; i < pairs.length; i++) {
        if (pairs[i].length === 2) { out.push(pairs[i][0]); out.push(pairs[i][1]); }
      }
    }
    if (kindOf(q) === "ordering") {
      var items = stringList(q, "items");
      for (i = 0; i < items.length; i++) out.push(items[i]);
    }
    return out;
  }

  // 正确选项的字母标记（只有选择类题型有）
  function lettersOf(q) {
    var kind = kindOf(q), out = [], opts = optionsOf(q), i;
    if (kind === "choice") {
      var ci = correctIndexOf(q);
      if (ci >= 0 && ci < LETTERS.length && ci < opts.length) out.push(LETTERS.charAt(ci));
    } else if (kind === "multiple_choice") {
      var cor = indexList(q, "correct");
      for (i = 0; i < cor.length; i++) {
        if (cor[i] < LETTERS.length && cor[i] < opts.length) out.push(LETTERS.charAt(cor[i]));
      }
    }
    return out;
  }

  // ── 泄漏判定 ──

  // 字母标记两种形态都要认：「A.」这种点号形态，与「答案是A」「选 A」这种语境形态
  function hasLetterMark(text, letters) {
    var m = normMark(text), i, l;
    for (i = 0; i < letters.length; i++) {
      l = letters[i].toLowerCase();
      if (m.indexOf(l + ".") >= 0 || m.indexOf(l + "、") >= 0 || m.indexOf(l + ")") >= 0
        || m.indexOf(l + ":") >= 0 || m.indexOf(l + "：") >= 0) return true;
      if (new RegExp("(?:答案|选项|应选|应为|选)[是为:：]?" + l).test(m)) return true;
      if (new RegExp(l + "[是为]?(?:答案|正确选项|正确项)").test(m)) return true;
    }
    return false;
  }

  // 判定顺序固定：答案文本 → 选项字母 → 答案值，
  // 这样同一段文本永远得到同一个 reason，两端才能逐条对拍
  function leakReason(text, q) {
    var list = answerTexts(q), i;
    for (i = 0; i < list.length; i++) {
      if (hasNorm(text, list[i])) return "answer_text";
    }
    if (hasLetterMark(text, lettersOf(q))) return "option_letter";
    list = answerValues(q);
    for (i = 0; i < list.length; i++) {
      if (hasNorm(text, list[i])) return "answer_value";
    }
    return "";
  }

  // 守卫比 leakCheck 更严：1–4 级连「错误选项文本」也不许出现
  function guardReason(text, q) {
    var reason = leakReason(text, q);
    if (reason) return reason;
    var opts = optionTexts(q), i;
    for (i = 0; i < opts.length; i++) {
      if (hasNorm(text, opts[i])) return "option_text";
    }
    return "";
  }

  // ── 题干定位：分句后取「问句所在的那一句」 ──

  function truncate(s, limit) {
    return s.length > limit ? s.slice(0, limit - 1) + "…" : s;
  }

  // 为什么要分句：L2 要指「第几句」；整段复述会把无关条件一起端出来，泄漏面反而变大
  function clauseOf(stem) {
    var s = trimmed(stem), clauses = [], buf = "", i, ch, t, target;
    if (!s) return null;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (CLAUSE_END.indexOf(ch) >= 0) {
        t = buf.trim();
        if (t) clauses.push({ text: t, asked: ch === "？" || ch === "?" });
        buf = "";
      } else {
        buf += ch;
      }
    }
    t = buf.trim();
    if (t) clauses.push({ text: t, asked: false });
    if (!clauses.length) return null;
    target = clauses.length - 1;
    for (i = 0; i < clauses.length; i++) {
      if (clauses[i].asked) { target = i; break; }
    }
    return { index: target + 1, quote: truncate(clauses[target].text, QUOTE_LIMIT) };
  }

  // ── 五级文案 ──

  function locateText(q) {
    var clue = clauseOf(q ? q.stem : "");
    if (!clue) return L2_GENERIC;
    var head = clue.index === 1
      ? "看题干开头这句的条件「"
      : "看题干第 " + clue.index + " 句的条件「";
    return head + clue.quote + "」——这个条件对应哪个知识点？";
  }

  function nameText(q, opts) {
    var kp = trimmed(opts ? opts.kpTitle : "") || trimmed(q ? q.kp_id : "");
    if (!kp) return L3_GENERIC;
    return "这里要用「" + kp + "」的定义来判断，先回忆它的要点。";
  }

  // 两步骨架按题型给：题型决定「先想什么」，但绝不引用任何选项文本
  function stepsOf(kind) {
    if (kind === "choice") return ["先把明显不符合的排除", "在剩下的里逐条比对定义"];
    if (kind === "multiple_choice") return ["逐条判断每个选项是否成立并记下来", "把成立的项挑出来"];
    if (kind === "true_false") return ["把命题里的关键概念圈出来", "对照定义判断它是否成立"];
    if (kind === "fill_blank") return ["把定义里的要素列出来", "把空补上"];
    if (kind === "matching") return ["先看左边每一项属于哪一类", "把右边的类别依次对上"];
    if (kind === "ordering") return ["找出每一步的前置条件", "按条件排成一条先后链"];
    return ["把题目问的东西拆成要素", "按要素逐条核对再下结论"];
  }

  function skeletonText(kind) {
    var s = stepsOf(kind);
    return "第一步：" + s[0] + "；第二步：" + s[1] + "。你来填。";
  }

  function whySentence(q) {
    var w = trimmed(q ? q.why : "");
    return w ? w + "。" : "";
  }

  function revealChoice(q) {
    var opts = optionsOf(q), ci = correctIndexOf(q);
    return ci >= 0 && ci < opts.length ? "答案是「" + opts[ci] + "」。" : NO_UNIQUE;
  }

  function revealMultiple(q) {
    var opts = optionsOf(q), cor = indexList(q, "correct"), txt = [], i;
    for (i = 0; i < cor.length; i++) {
      if (cor[i] < opts.length) txt.push(String(opts[cor[i]]));
    }
    return txt.length ? "答案是「" + txt.join("、") + "」。" : NO_UNIQUE;
  }

  function revealBool(q) {
    var c = q && q.correct != null ? q.correct : (q ? q.true_false : null);
    if (typeof c === "boolean") return "答案是「" + (c ? "正确" : "错误") + "」。";
    return NO_UNIQUE;
  }

  function revealFill(q) {
    var vals = answerValues(q);
    return vals.length ? "答案是「" + vals[0] + "」。" : NO_UNIQUE;
  }

  function revealMatching(q) {
    var pairs = pairList(q), ps = [], i;
    for (i = 0; i < pairs.length; i++) {
      if (pairs[i].length === 2) ps.push(pairs[i][0] + "→" + pairs[i][1]);
    }
    return ps.length ? "答案是：" + ps.join("；") + "。" : NO_UNIQUE;
  }

  function revealOrdering(q) {
    var items = stringList(q, "items");
    return items.length ? "正确顺序是：" + items.join("→") + "。" : NO_UNIQUE;
  }

  function revealFree(q) {
    var c = trimmed(q ? q.correct : "");
    return c ? "答案是「" + c + "」。" : NO_UNIQUE;
  }

  // 第 5 级才允许泄漏：给答案 + why + 一句回述提问
  function revealText(q) {
    var kind = kindOf(q), head = NO_UNIQUE;
    if (kind === "choice") head = revealChoice(q);
    else if (kind === "multiple_choice") head = revealMultiple(q);
    else if (kind === "true_false") head = revealBool(q);
    else if (kind === "fill_blank") head = revealFill(q);
    else if (kind === "matching") head = revealMatching(q);
    else if (kind === "ordering") head = revealOrdering(q);
    else head = revealFree(q);
    return head + whySentence(q) + L5_TAIL;
  }

  // 守卫命中时的安全文案：先退到该级的通用版，再退到不含业务词的兜底版
  function safeFallback(index) {
    if (index === 1) return L2_GENERIC;
    if (index === 2) return L3_GENERIC;
    if (index === 3) return skeletonText("none");
    return L1_TEXT;
  }

  /**
   * build(question, opts) —— 五级提示全文
   * opts 可带 { kpTitle }（知识点标题，缺省退回 question.kp_id）
   */
  function build(question, opts) {
    var q = question || {}, o = opts || {};
    var kinds = ["probe", "locate", "name", "skeleton", "reveal"];
    var texts = [
      L1_TEXT,
      locateText(q),
      nameText(q, o),
      skeletonText(kindOf(q)),
      revealText(q)
    ];
    var out = [], i, text;
    for (i = 0; i < LEVELS; i++) {
      text = texts[i];
      // 1–4 级必须无泄漏：生成后自检，命中就换安全文案（模块自身兜底，不指望调用方）
      if (i < LEVELS - 1 && guardReason(text, q)) {
        text = safeFallback(i);
        if (guardReason(text, q)) text = NEUTRAL[i];
      }
      out.push({ level: i + 1, kind: kinds[i], text: text });
    }
    return out;
  }

  /** leakCheck(text, question) —— 泄漏判定；reason 为 answer_text / option_letter / answer_value / "" */
  function leakCheck(text, question) {
    var reason = leakReason(text, question || {});
    return { leak: reason !== "", reason: reason };
  }

  /**
   * stall(state, event) —— 停滞计数
   * 连续 blank/unknown/repeat 递增（上限 3），progress 清零；未知事件不改状态
   */
  function stall(state, event) {
    var s = state || { stall: 0, level: 0 };
    var type = event && typeof event === "object" ? event.type : event;
    if (type === "progress") return { stall: 0, level: s.level };
    if (type === "blank" || type === "unknown" || type === "repeat") {
      return { stall: Math.max(0, Math.min(s.stall + 1, MAX_STALL)), level: s.level };
    }
    return { stall: s.stall, level: s.level };
  }

  // 升级目标：停滞 1 次至少到第 2 级，停滞 2 次至少到第 3 级
  function wrongTarget(stallCount, cur) {
    // 骨架给完还错就直接揭示（§7「第 4 级后仍错」），否则用户会卡在第 4 级
    if (cur >= HINT_CAP) return LEVELS;
    if (stallCount >= 2) return 3;
    if (stallCount >= 1) return 2;
    return 1;
  }

  /**
   * nextLevel(state, action) —— 升级级数
   * 只往高处推：已达上限不再上升，也绝不回退；未知动作不改状态
   */
  function nextLevel(state, action) {
    var s = state || { stall: 0, level: 0 };
    var cur = Math.max(0, Math.min(s.level, LEVELS));
    var target = cur;
    if (action === "wrong") target = wrongTarget(s.stall, cur);
    else if (action === "hint") target = Math.min(cur + 1, HINT_CAP);
    else if (action === "more") target = HINT_CAP;
    else if (action === "giveup") target = LEVELS;
    return { stall: s.stall, level: Math.max(cur, Math.min(target, LEVELS)) };
  }

  return {
    LEVELS: LEVELS,
    build: build,
    leakCheck: leakCheck,
    stall: stall,
    nextLevel: nextLevel
  };
});
