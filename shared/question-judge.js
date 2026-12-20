/**
 * question-judge.js —— 六类题型确定性判题（题库 schema v2）
 * ===========================================================
 * 与 src/AstralPath.Core/Quiz/QuestionJudge.cs 同语义，共用
 * eval/golden/question-judge.json 金样（scripts/question_judge_runner.js 对拍）。
 * 判题只产出布尔结果：ScoreCalculator / 销账状态机不感知题型（口径不变）。
 *
 * 六类：
 *   choice           单选：answer 为选项下标
 *   multiple_choice  多选：集合相等（顺序与重复不影响）
 *   true_false       判断：answer 为布尔（或 "true"/"false" / 1/0）
 *   fill_blank       填空：规范化后与 answers 任一命中（同义答案列表）
 *   matching         匹配：左右映射相等（对象或 [左,右] 数组两种写法）
 *   ordering         排序：规范化后序列逐位相等
 * 未知题型一律判错（fail-closed）。
 *
 * UMD：浏览器 window.APQuestionJudge；Node require("./shared/question-judge.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APQuestionJudge = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var KINDS = ["choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering"];
  var KIND_LABEL = {
    choice: "单选", multiple_choice: "多选", true_false: "判断",
    fill_blank: "填空", matching: "匹配", ordering: "排序"
  };
  var TRAIL = /[。．.；;，,、！!？?\s]+$/;

  function kindOf(q) {
    return (q && q.answer_kind) || "choice";
  }

  function optionsOf(q) {
    return (q && (q.options || q.opts)) || [];
  }

  /** 文本规范化：全角转半角、小写、合并空白、去尾部标点 */
  function normalizeText(s) {
    if (s == null) return "";
    var out = "";
    for (var i = 0; i < String(s).length; i++) {
      var c = String(s).charCodeAt(i);
      if (c >= 0xFF01 && c <= 0xFF5E) c -= 0xFEE0;
      else if (c === 0x3000) c = 32;
      out += String.fromCharCode(c);
    }
    return out.replace(/\s+/g, " ").trim().toLowerCase().replace(TRAIL, "");
  }

  function toInt(v) {
    if (typeof v === "number" && isFinite(v)) return Math.trunc(v);
    if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return parseInt(v, 10);
    return null;
  }

  function intList(v) {
    if (!Array.isArray(v)) return null;
    var out = [];
    for (var i = 0; i < v.length; i++) {
      var n = toInt(v[i]);
      if (n == null) return null;
      out.push(n);
    }
    return out;
  }

  function sameSet(a, b) {
    if (!a || !b) return false;
    var ua = uniqSorted(a), ub = uniqSorted(b);
    if (ua.length !== ub.length) return false;
    for (var i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return false;
    return true;
  }

  function uniqSorted(arr) {
    var seen = {}, out = [];
    for (var i = 0; i < arr.length; i++) {
      if (!seen[arr[i]]) { seen[arr[i]] = 1; out.push(arr[i]); }
    }
    return out.sort(function (x, y) { return x - y; });
  }

  function judgeChoice(q, answer) {
    var ci = toInt(q.correct_index != null ? q.correct_index : q.ci);
    var a = toInt(answer);
    return ci != null && a != null && a === ci;
  }

  function judgeMultiple(q, answer) {
    var cor = intList(q.correct);
    var ans = intList(answer);
    return !!cor && !!ans && sameSet(cor, ans);
  }

  function judgeTrueFalse(q, answer) {
    var cor = q.correct != null ? q.correct : q.true_false;
    var want = typeof cor === "boolean" ? cor : null;
    if (want == null) return false;
    var got = answer;
    if (typeof got === "string") {
      var s = got.trim().toLowerCase();
      if (s === "true" || s === "1") got = true;
      else if (s === "false" || s === "0") got = false;
      else return false;
    } else if (got === 1 || got === 0) got = !!got;
    return typeof got === "boolean" && got === want;
  }

  function judgeFill(q, answer) {
    var list = Array.isArray(q.answers) ? q.answers : (q.answer != null ? [q.answer] : []);
    if (!list.length) return false;
    var got = normalizeText(answer);
    if (!got) return false;
    for (var i = 0; i < list.length; i++) {
      if (got === normalizeText(list[i])) return true;
    }
    return false;
  }

  function pairMap(v) {
    var out = {}, n = 0;
    if (Array.isArray(v)) {
      for (var i = 0; i < v.length; i++) {
        var p = v[i];
        if (!Array.isArray(p) || p.length !== 2) return null;
        out[normalizeText(p[0])] = normalizeText(p[1]);
        n++;
      }
      return n ? out : null;
    }
    if (v && typeof v === "object") {
      var keys = Object.keys(v);
      for (var j = 0; j < keys.length; j++) {
        out[normalizeText(keys[j])] = normalizeText(v[keys[j]]);
        n++;
      }
      return n ? out : null;
    }
    return null;
  }

  function judgeMatching(q, answer) {
    var want = pairMap(q.pairs || q.correct);
    var got = pairMap(answer);
    if (!want || !got) return false;
    var wk = Object.keys(want), gk = Object.keys(got);
    if (wk.length !== gk.length) return false;
    for (var i = 0; i < wk.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(got, wk[i])) return false;
      if (got[wk[i]] !== want[wk[i]]) return false;
    }
    return true;
  }

  function judgeOrdering(q, answer) {
    var want = Array.isArray(q.items) ? q.items : (Array.isArray(q.correct) ? q.correct : null);
    if (!want || want.length < 2 || !Array.isArray(answer)) return false;
    var ans = [];
    for (var i = 0; i < answer.length; i++) {
      var v = answer[i];
      if (typeof v === "number" && q.items && q.items[v] != null) v = q.items[v];
      ans.push(normalizeText(v));
    }
    if (ans.length !== want.length) return false;
    for (var j = 0; j < want.length; j++) {
      if (ans[j] !== normalizeText(want[j])) return false;
    }
    return true;
  }

  /** 判题入口：返回布尔；未知题型 fail-closed */
  function judge(q, answer) {
    if (!q) return false;
    switch (kindOf(q)) {
      case "choice": return judgeChoice(q, answer);
      case "multiple_choice": return judgeMultiple(q, answer);
      case "true_false": return judgeTrueFalse(q, answer);
      case "fill_blank": return judgeFill(q, answer);
      case "matching": return judgeMatching(q, answer);
      case "ordering": return judgeOrdering(q, answer);
      default: return false;
    }
  }

  return {
    KINDS: KINDS,
    KIND_LABEL: KIND_LABEL,
    kindOf: kindOf,
    optionsOf: optionsOf,
    normalizeText: normalizeText,
    judge: judge
  };
});
