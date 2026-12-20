/**
 * candidates.js —— 候选题流程（先看再存，审计 §7.3）
 * ===========================================================
 * AI 出题 / 拍照识别 / 分享文本产出的题目先进入 candidate_questions（状态 pending），
 * 用户在预览编辑页逐题编辑、删除、重生成或一键全收；只有「全收」才把题写进题库。
 * 候选题保留来源（share / photo / text / ai）与生成模型版本，便于追溯。
 *
 * 硬约束：未审核（pending）的候选不得进入练习/销账——它们只存在 S.candidates，
 * 只有 accept/acceptAll 产出的 reviewed 题才会被页面追加到 book.qs。
 *
 * UMD：浏览器 window.APCandidates；Node require("./shared/candidates.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APCandidates = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var KINDS = ["choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering"];
  var EDITABLE = ["kp", "stem", "answer_kind", "options", "correct_index", "correct", "answers", "pairs", "items", "difficulty", "why", "source", "model"];

  function str(v) { return v == null ? "" : String(v).trim(); }

  function nextId(state) {
    var n = (state.candidates || []).length + 1;
    return "cand_" + Date.now().toString(36) + "_" + n;
  }

  function baseCandidate(q, meta, kind) {
    return {
      id: q.id && String(q.id).indexOf("cand_") === 0 ? q.id : (meta.id || null),
      kp: q.kp || q.kp_id || meta.kp || "",
      stem: str(q.stem),
      answer_kind: kind,
      difficulty: Number(q.difficulty || 2),
      why: str(q.why || meta.why || ""),
      source: str(meta.source || q.source || "ai"),
      model: str(meta.model || q.model || ""),
      status: "pending",
      createdAt: meta.now || Date.now()
    };
  }

  function copyKindFields(c, q, kind) {
    if (kind === "choice") {
      c.options = (q.options || q.opts || []).slice(0, 6).map(str);
      c.correct_index = q.correct_index != null ? q.correct_index : (q.ci != null ? q.ci : 0);
    } else if (kind === "multiple_choice") {
      c.options = (q.options || []).slice(0, 6).map(str);
      c.correct = (q.correct || []).slice();
    } else if (kind === "true_false") {
      c.correct = q.correct === true || q.correct === "true";
    } else if (kind === "fill_blank") {
      c.answers = (q.answers || (q.answer ? [q.answer] : [])).map(str);
    } else if (kind === "matching") {
      c.pairs = (q.pairs || []).map(function (p) { return [str(p[0]), str(p[1])]; });
    } else if (kind === "ordering") {
      c.items = (q.items || []).map(str);
    }
  }

  /** 从任意题形态归一成候选（保留来源与模型版本） */
  function normalize(q, meta) {
    meta = meta || {};
    q = q || {};
    var kind = q.answer_kind || "choice";
    var c = baseCandidate(q, meta, kind);
    copyKindFields(c, q, kind);
    var explain = q.explain || q._aiExplain;
    if (explain) c.explain = str(explain);
    return c;
  }

  function validateOptions(c) {
    if (!Array.isArray(c.options) || c.options.length < 2) return "选项不足 2 个";
    return "";
  }

  function validateChoice(c) {
    var err = validateOptions(c);
    if (err) return err;
    if (!Number.isInteger(c.correct_index) || c.correct_index < 0 || c.correct_index >= c.options.length) return "正确答案下标越界";
    return "";
  }

  function validateMulti(c) {
    var err = validateOptions(c);
    if (err) return err;
    if (!Array.isArray(c.correct) || c.correct.length < 2) return "多选至少 2 个正确项";
    for (var i = 0; i < c.correct.length; i++) {
      if (!Number.isInteger(c.correct[i]) || c.correct[i] < 0 || c.correct[i] >= c.options.length) return "正确项下标越界";
    }
    return "";
  }

  function validateKind(c) {
    var k = c.answer_kind;
    if (k === "choice") return validateChoice(c);
    if (k === "multiple_choice") return validateMulti(c);
    if (k === "true_false") return typeof c.correct === "boolean" ? "" : "判断题答案须为布尔";
    if (k === "fill_blank") return Array.isArray(c.answers) && c.answers.length && !c.answers.some(function (a) { return !str(a); }) ? "" : "填空缺答案";
    if (k === "matching") return Array.isArray(c.pairs) && c.pairs.length >= 2 ? "" : "匹配至少 2 组";
    if (k === "ordering") return Array.isArray(c.items) && c.items.length >= 2 ? "" : "排序至少 2 项";
    return "";
  }

  /** 结构校验：返回空串表示合法 */
  function validate(c) {
    if (!c || !str(c.stem)) return "题干为空";
    if (KINDS.indexOf(c.answer_kind) < 0) return "题型非法：" + c.answer_kind;
    if (!str(c.kp)) return "缺少知识点";
    return validateKind(c);
  }

  /** 加入候选题（pending）；返回候选对象；非法返回 null */
  function add(state, q, meta) {
    var c = normalize(q, meta);
    c.id = nextId(state);
    if (validate(c)) return null;
    state.candidates = (state.candidates || []).concat([c]);
    if (state.candidates.length > 200) state.candidates = state.candidates.slice(-200);
    return c;
  }

  function list(state, status) {
    var all = (state && state.candidates) || [];
    return status ? all.filter(function (c) { return c && c.status === status; }) : all.slice();
  }

  function coercePatchKinds(next, patch) {
    if (next.answer_kind === "choice" && patch.options) next.correct_index = Number(patch.correct_index || 0);
    if (next.answer_kind === "multiple_choice" && typeof patch.correct === "string") {
      next.correct = patch.correct.split(/[,，\s]+/).filter(Boolean).map(Number);
    }
    if (next.answer_kind === "fill_blank" && typeof patch.answers === "string") {
      next.answers = patch.answers.split("|").map(str).filter(Boolean);
    }
    if (next.answer_kind === "ordering" && typeof patch.items === "string") {
      next.items = patch.items.split("|").map(str).filter(Boolean);
    }
    if (next.answer_kind === "matching" && typeof patch.pairs === "string") {
      next.pairs = patch.pairs.split("|").map(function (s) {
        var p = s.split("-"); return [str(p[0]), str(p[1] || "")];
      });
    }
  }

  function applyEditPatch(next, patch) {
    Object.keys(patch || {}).forEach(function (k) {
      if (EDITABLE.indexOf(k) >= 0) next[k] = patch[k];
    });
    coercePatchKinds(next, patch);
    next.difficulty = Math.max(1, Math.min(3, Number(next.difficulty) || 2));
  }

  /** 编辑：只接受白名单字段，改完再校验；不合法则回滚返回 false */
  function edit(state, id, patch) {
    var all = (state && state.candidates) || [];
    var idx = -1;
    for (var i = 0; i < all.length; i++) if (all[i].id === id) { idx = i; break; }
    if (idx < 0) return false;
    var next = {};
    Object.keys(all[idx]).forEach(function (k) { next[k] = all[idx][k]; });
    applyEditPatch(next, patch || {});
    if (validate(next)) return false;
    var copy = all.slice();
    copy[idx] = next;
    state.candidates = copy;
    return true;
  }

  function remove(state, id) {
    var all = (state && state.candidates) || [];
    var next = all.filter(function (c) { return c.id !== id; });
    if (next.length === all.length) return false;
    state.candidates = next;
    return true;
  }

  function accept(state, id, now) {
    var all = (state && state.candidates) || [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].id !== id) continue;
      if (validate(all[i])) return null;
      var c = {};
      Object.keys(all[i]).forEach(function (k) { c[k] = all[i][k]; });
      c.status = "accepted";
      c.reviewedAt = now || Date.now();
      var copy = all.slice();
      copy[i] = c;
      state.candidates = copy;
      return c;
    }
    return null;
  }

  /** 一键全收：把所有合法 pending 置为 accepted，返回新接受的候选数组 */
  function acceptAll(state, now) {
    var all = (state && state.candidates) || [];
    var accepted = [];
    var next = all.map(function (c) {
      if (!c || c.status !== "pending" || validate(c)) return c;
      var nc = {};
      Object.keys(c).forEach(function (k) { nc[k] = c[k]; });
      nc.status = "accepted";
      nc.reviewedAt = now || Date.now();
      accepted.push(nc);
      return nc;
    });
    state.candidates = next;
    return accepted;
  }

  /** 候选 → 页面题形态（只有 accepted 才会被调用） */
  function toQuestion(c) {
    var q = {
      id: c.id, kp: c.kp, kp_id: c.kp, stem: c.stem, answer_kind: c.answer_kind,
      difficulty: c.difficulty, why: c.why || "候选题审核入库", source: c.source || "ai",
      layer: "ai", _reviewed: true, status: "accepted", _generated: true
    };
    if (c.answer_kind === "choice") { q.options = c.options; q.opts = c.options; q.correct_index = c.correct_index; q.ci = c.correct_index; }
    else if (c.answer_kind === "multiple_choice") { q.options = c.options; q.opts = c.options; q.correct = c.correct; }
    else if (c.answer_kind === "true_false") { q.correct = c.correct; }
    else if (c.answer_kind === "fill_blank") { q.answers = c.answers; }
    else if (c.answer_kind === "matching") { q.pairs = c.pairs; }
    else if (c.answer_kind === "ordering") { q.items = c.items; }
    if (c.explain) q._aiExplain = c.explain;
    return q;
  }

  function stats(state) {
    var all = (state && state.candidates) || [];
    return {
      pending: all.filter(function (c) { return c.status === "pending"; }).length,
      accepted: all.filter(function (c) { return c.status === "accepted"; }).length,
      total: all.length
    };
  }

  return { KINDS: KINDS, normalize: normalize, validate: validate, add: add, list: list, edit: edit, remove: remove, accept: accept, acceptAll: acceptAll, toQuestion: toQuestion, stats: stats };
});
