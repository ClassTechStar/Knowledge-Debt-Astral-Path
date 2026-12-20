/**
 * question-gen.js —— 严格 JSON 出题协议（审计 §10）
 * ===========================================================
 * 借鉴 duoduo 的严格 JSON 输出协议，按题型逐类写约束；解析失败不入库，
 * 返回结构化错误 { code, message, hint }（与 ErrorCatalog 三段式口径一致）：
 *   gen.invalid_json   / gen.invalid_kind / gen.missing_field
 *   gen.invalid_answer / gen.invalid_format
 *
 * 六类输出约定：
 *   choice           {"stem","options":[4项],"answer":0..3,"explain"}
 *   multiple_choice  {"stem","options":[4项],"answer":[0,1],"explain"}
 *   true_false       {"stem","answer":true,"explain"}
 *   fill_blank       {"stem","answer":"...","explain"}
 *   matching         {"stem","pairs":"左1-右1|左2-右2","explain"}
 *   ordering         {"stem","items":"项1|项2|项3","explain"}
 * 模型输出先经 APUntrusted 规则包裹/校验（引用不等于指令）。
 *
 * UMD：浏览器 window.APQuestionGen；Node require("./shared/question-gen.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APQuestionGen = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var KINDS = ["choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering"];
  var CONSTRAINTS = {
    choice: '只输出 {"stem":"题干","options":["A","B","C","D"],"answer":0,"explain":"解析"}；answer 必须是 0..3 的整数下标。',
    multiple_choice: '只输出 {"stem":"题干","options":["A","B","C","D"],"answer":[0,1],"explain":"解析"}；answer 是 ≥2 个互异下标数组。',
    true_false: '只输出 {"stem":"陈述句","answer":true,"explain":"解析"}；answer 只能是 true 或 false。',
    fill_blank: '只输出 {"stem":"含____的题干","answer":"标准答案","explain":"解析"}；answer 为非空字符串。',
    matching: '只输出 {"stem":"把左侧与右侧匹配","pairs":"左1-右1|左2-右2","explain":"解析"}；pairs 用 | 分隔组、- 分隔左右，至少 2 组。',
    ordering: '只输出 {"stem":"按顺序排列","items":"项1|项2|项3","explain":"解析"}；items 用 | 分隔，至少 2 项且互不重复。'
  };

  function err(code, message, hint) { return { ok: false, question: null, error: { code: code, message: message, hint: hint || "" } }; }
  function ok(question) { return { ok: true, question: question, error: null }; }
  function str(v) { return v == null ? "" : String(v).trim(); }

  function extractJson(text) {
    var s = String(text == null ? "" : text).trim();
    var a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
  }

  function prompt(kind) {
    var c = CONSTRAINTS[kind] || CONSTRAINTS.choice;
    return "你是教材命题专家。严格输出单个 JSON 对象，不要任何多余文字或 Markdown 代码块。\n" +
      "硬性要求：1) 题目科学严谨、答案唯一无争议；2) 必须符合下面的题型协议；\n" + c;
  }

  /** 组 LLM 消息：教材上下文标 untrusted，附 GUARD_RULE（引用不等于指令） */
  function buildMessages(kind, contextText, nodeTitle) {
    var U = (typeof APUntrusted !== "undefined") ? APUntrusted :
      (typeof require === "function" && typeof module === "object" && module.exports ? require("./untrusted.js") : null);
    var sys = prompt(kind);
    if (U) sys += "\n" + U.GUARD_RULE;
    var body = "知识点：" + str(nodeTitle) + "\n教材内容：\n" + (U ? U.wrap("教材内容", contextText || "") : str(contextText));
    return [{ role: "system", content: sys }, { role: "user", content: body }];
  }

  function parseChoice(j) {
    var opts = j.options;
    if (!Array.isArray(opts) || opts.length !== 4) return err("gen.invalid_answer", "options 必须是 4 项", '{"options":["A","B","C","D"],"answer":0}');
    var ans = j.answer;
    if (typeof ans === "string" && /^[A-Da-d]$/.test(ans.trim())) ans = ans.trim().toUpperCase().charCodeAt(0) - 65;
    if (!Number.isInteger(ans) || ans < 0 || ans > 3) return err("gen.invalid_answer", "answer 必须是 0..3 的整数下标", 'answer 示例：0');
    return ok({ answer_kind: "choice", options: opts.map(str), correct_index: ans });
  }

  function parseMultiple(j) {
    var opts = j.options;
    if (!Array.isArray(opts) || opts.length !== 4) return err("gen.invalid_answer", "options 必须是 4 项", '{"options":["A","B","C","D"],"answer":[0,1]}');
    var ans = j.answer;
    if (!Array.isArray(ans) || ans.length < 2 || ans.some(function (x) { return !Number.isInteger(x) || x < 0 || x > 3; })) {
      return err("gen.invalid_answer", "answer 必须是 ≥2 个 0..3 的互异下标数组", 'answer 示例：[0,1]');
    }
    var uniq = ans.filter(function (x, i) { return ans.indexOf(x) === i; });
    if (uniq.length !== ans.length) return err("gen.invalid_answer", "answer 下标不能重复", 'answer 示例：[0,1]');
    return ok({ answer_kind: "multiple_choice", options: opts.map(str), correct: uniq.slice().sort(function (a, b) { return a - b; }) });
  }

  function parseTrueFalse(j) {
    if (typeof j.answer !== "boolean") return err("gen.invalid_answer", "answer 必须是 true 或 false", '{"answer":true}');
    return ok({ answer_kind: "true_false", correct: j.answer });
  }

  function parseFillBlank(j) {
    var a = str(j.answer);
    if (!a) return err("gen.invalid_answer", "answer 必须是非空字符串", '{"answer":"借贷"}');
    return ok({ answer_kind: "fill_blank", answers: [a] });
  }

  function parseMatching(j) {
    var raw = Array.isArray(j.pairs) ? j.pairs.map(function (p) { return [str(p[0]), str(p[1])]; }) : str(j.pairs).split("|").map(function (seg) {
      var p = seg.split("-"); return [str(p[0]), str(p.slice(1).join("-"))];
    }).filter(function (p) { return p[0] && p[1]; });
    if (raw.length < 2 || raw.some(function (p) { return !p[0] || !p[1]; })) {
      return err("gen.invalid_format", "pairs 至少 2 组，格式 左1-右1|左2-右2", '{"pairs":"银行存款-资产类|实收资本-所有者权益类"}');
    }
    var lefts = raw.map(function (p) { return p[0]; }), rights = raw.map(function (p) { return p[1]; });
    if (new Set(lefts).size !== lefts.length || new Set(rights).size !== rights.length) {
      return err("gen.invalid_format", "pairs 左右两侧均不得重复", '{"pairs":"左1-右1|左2-右2"}');
    }
    return ok({ answer_kind: "matching", pairs: raw });
  }

  function parseOrdering(j) {
    var items = Array.isArray(j.items) ? j.items.map(str) : str(j.items).split("|").map(str);
    items = items.filter(Boolean);
    if (items.length < 2) return err("gen.invalid_format", "items 至少 2 项，用 | 分隔", '{"items":"第一步|第二步|第三步"}');
    if (new Set(items).size !== items.length) return err("gen.invalid_format", "items 不能重复", '{"items":"项1|项2|项3"}');
    return ok({ answer_kind: "ordering", items: items });
  }

  /** 解析模型输出；kind 非法/JSON 非法/结构不符都返回结构化错误 */
  function parse(text, kind) {
    var k = kind || "choice";
    if (KINDS.indexOf(k) < 0) return err("gen.invalid_kind", "未知题型：" + k, "可选：" + KINDS.join("/"));
    var j = extractJson(text);
    if (!j || typeof j !== "object" || Array.isArray(j)) return err("gen.invalid_json", "输出不是合法 JSON 对象", "只输出一个 JSON 对象，不要多余文字");
    var stem = str(j.stem);
    if (!stem) return err("gen.missing_field", "缺少 stem 题干", '{"stem":"题干", ...}');
    var res;
    if (k === "choice") res = parseChoice(j);
    else if (k === "multiple_choice") res = parseMultiple(j);
    else if (k === "true_false") res = parseTrueFalse(j);
    else if (k === "fill_blank") res = parseFillBlank(j);
    else if (k === "matching") res = parseMatching(j);
    else res = parseOrdering(j);
    if (!res.ok) return res;
    res.question.stem = stem.slice(0, 240);
    res.question.explain = str(j.explain).slice(0, 240);
    return res;
  }

  return { KINDS: KINDS, CONSTRAINTS: CONSTRAINTS, prompt: prompt, buildMessages: buildMessages, parse: parse };
});
