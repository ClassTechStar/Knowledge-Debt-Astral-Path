/**
 * candidates-ui.js —— 候选题预览编辑页（审计 §7.3）
 * ===========================================================
 * 所有 AI 出题 / 拍照识别 / 分享文本产出的题目先进入 pending 候选题，
 * 在本页逐题编辑、删除、重生成单题，或「一键全收」才写入题库。
 * 页面状态由 APCandidates 管理；本模块负责渲染、编辑回填与生成编排。
 *
 * UMD：浏览器 window.APCandidatesUI；Node 可 require（纯渲染冒烟）。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APCandidatesUI = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var _ctx = null;
  function ctx() { return _ctx || {}; }
  function $(id) { return typeof document !== "undefined" ? document.getElementById(id) : null; }
  function esc(s) {
    var c = ctx();
    if (c.esc) return c.esc(s);
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\x22/g, "&quot;");
  }

  function kindFields(c) {
    var k = c.answer_kind || "choice";
    if (k === "choice") {
      return '<label>选项（每行一个）</label><textarea data-c="options" rows="4">' + esc((c.options || []).join("\n")) + "</textarea>"
        + '<label>正确项下标（0 起）</label><input data-c="correct_index" type="number" min="0" value="' + (c.correct_index != null ? c.correct_index : 0) + '" />';
    }
    if (k === "multiple_choice") {
      return '<label>选项（每行一个）</label><textarea data-c="options" rows="4">' + esc((c.options || []).join("\n")) + "</textarea>"
        + '<label>正确项下标（逗号分隔，至少 2 个）</label><input data-c="correct" value="' + esc((c.correct || []).join(",")) + '" />';
    }
    if (k === "true_false") {
      return '<label>正确答案</label><select data-c="correct"><option value="true"' + (c.correct === true ? " selected" : "") + '>正确</option><option value="false"' + (c.correct === false ? " selected" : "") + ">错误</option></select>";
    }
    if (k === "fill_blank") {
      return '<label>可接受答案（用 | 分隔同义答案）</label><input data-c="answers" value="' + esc((c.answers || []).join("|")) + '" />';
    }
    if (k === "matching") {
      return '<label>匹配组（每行 左-右）</label><textarea data-c="pairs" rows="4">' + esc((c.pairs || []).map(function (p) { return p[0] + "-" + p[1]; }).join("\n")) + "</textarea>";
    }
    return '<label>正确顺序（用 | 分隔）</label><input data-c="items" value="' + esc((c.items || []).join("|")) + '" />';
  }

  function cardHtml(c) {
    return '<div class="card cand-card" data-cid="' + esc(c.id) + '">'
      + '<div class="row" style="justify-content:space-between"><strong>候选题 · ' + esc(c.source || "ai") + (c.model ? " · " + esc(c.model) : "") + '</strong><span class="badge warn">待审核</span></div>'
      + '<div class="field"><label>题干</label><input data-c="stem" value="' + esc(c.stem) + '" /></div>'
      + '<div class="row"><div class="field"><label>知识点</label><input data-c="kp" value="' + esc(c.kp) + '" style="width:100px" /></div>'
      + '<div class="field"><label>题型</label><select data-c="answer_kind">' + ["choice", "multiple_choice", "true_false", "fill_blank", "matching", "ordering"].map(function (k) { return '<option value="' + k + '"' + (k === (c.answer_kind || "choice") ? " selected" : "") + ">" + k + "</option>"; }).join("") + "</select></div>"
      + '<div class="field"><label>难度</label><select data-c="difficulty">' + [1, 2, 3].map(function (d) { return '<option value="' + d + '"' + (d === (c.difficulty || 2) ? " selected" : "") + ">" + d + "</option>"; }).join("") + "</select></div></div>"
      + '<div class="field">' + kindFields(c) + "</div>"
      + '<div class="row"><button type="button" class="btn primary hard" data-cact="save">保存</button><button type="button" class="btn" data-cact="regen">重生成</button><button type="button" class="btn danger" data-cact="del">删除</button></div>'
      + '<div class="hint" data-cmsg></div></div>';
  }

  function listHtml(cands) {
    if (!cands || !cands.length) return '<div class="empty">暂无待审核候选题。AI 出题、拍照识别或分享文本导入的题目会先出现在这里。</div>';
    return cands.map(cardHtml).join("");
  }

  function readCard(card) {
    var patch = {};
    card.querySelectorAll("[data-c]").forEach(function (el) {
      var k = el.getAttribute("data-c"), v = el.value;
      if (k === "options") patch.options = v.split(/\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      else if (k === "correct_index") patch.correct_index = Number(v);
      else if (k === "difficulty") patch.difficulty = Number(v);
      else if (k === "correct" && el.tagName === "SELECT") patch.correct = v === "true";
      else if (k === "correct") patch.correct = v;
      else if (k === "pairs") patch.pairs = v.split(/\n/).map(function (s) { var p = s.split("-"); return [String(p[0] || "").trim(), String(p.slice(1).join("-") || "").trim()]; }).filter(function (p) { return p[0] && p[1]; });
      else patch[k] = v.trim();
    });
    return patch;
  }

  function refresh() {
    var c = ctx(), box = $("candList"), st = c.getState ? c.getState() : null;
    if (!box || !st || !window.APCandidates) return;
    var pending = APCandidates.list(st, "pending");
    box.innerHTML = listHtml(pending);
    var line = $("candLine");
    if (line) line.textContent = "待审核 " + pending.length + " 题（未审核的题不会进入练习/销账；「一键全收」后写入题库）";
    box.querySelectorAll(".cand-card").forEach(function (card) {
      var id = card.getAttribute("data-cid");
      card.querySelectorAll("[data-cact]").forEach(function (btn) {
        btn.onclick = function () {
          var act = btn.getAttribute("data-cact");
          var msg = card.querySelector("[data-cmsg]");
          if (act === "save") {
            var ok = APCandidates.edit(st, id, readCard(card));
            if (msg) { msg.textContent = ok ? "已保存" : "校验未通过：请检查选项/答案/题干"; msg.style.color = ok ? "var(--ok-ink)" : "var(--err-ink)"; }
            if (ok) { if (c.save) c.save(st); refresh(); }
          } else if (act === "del") {
            APCandidates.remove(st, id);
            if (c.save) c.save(st);
            refresh();
          } else if (act === "regen" && c.regenerate) {
            if (msg) msg.textContent = "重生成中…";
            Promise.resolve(c.regenerate(id)).then(function (ok) {
              if (msg) msg.textContent = ok ? "已重生成" : "重生成失败（可手工编辑）";
              refresh();
            });
          }
        };
      });
    });
  }

  function acceptAll() {
    var c = ctx(), st = c.getState ? c.getState() : null;
    if (!st || !window.APCandidates) return 0;
    var acc = APCandidates.acceptAll(st);
    var book = c.activeBook ? c.activeBook() : null;
    if (book && acc.length) {
      book.qs = book.qs || [];
      acc.forEach(function (cd) { book.qs.push(APCandidates.toQuestion(cd)); });
      if (book.qs.length > 300) book.qs = book.qs.slice(-300);
    }
    if (c.save) c.save(st);
    refresh();
    if (c.notify) c.notify("已审核入库 " + acc.length + " 题");
    return acc.length;
  }

  function fromExamPaper(paper, st, meta) {
    if (!paper || !Array.isArray(paper.items)) return 0;
    var n = 0;
    paper.items.forEach(function (it) {
      var opts = (it.options || []).map(function (o) { return String(o).replace(/^[A-Za-z][.、．]\s*/, "").trim(); });
      if (opts.length < 2 || !it.stem) return;
      var ans = String(it.answer || "").trim().toUpperCase();
      var ci = /^[A-D]$/.test(ans) ? ans.charCodeAt(0) - 65 : 0;
      if (ci < 0 || ci >= opts.length) ci = 0;
      var c = APCandidates.add(st, { stem: it.stem, options: opts, correct_index: ci, kp: (it.kps && it.kps[0]) || meta.kp || "", why: "拍照/文件识别导入，请人工核对答案", answer_kind: "choice" }, { source: meta.source || "photo", model: meta.model || "" });
      if (c) n++;
    });
    return n;
  }

  function attach(c) {
    _ctx = c || {};
    var modal = $("candModal");
    if (!modal) return false;
    var close = $("btnCandClose");
    if (close) close.onclick = function () { modal.hidden = true; };
    var all = $("btnCandAcceptAll");
    if (all) all.onclick = acceptAll;
    refresh();
    return true;
  }

  function open() {
    var modal = $("candModal");
    if (modal) { modal.hidden = false; refresh(); }
    return !!modal;
  }

  /** 用严格出题协议请求一道题并加入 pending 候选；失败返回结构化错误 */
  function aiGenerate(kind, node, contextText) {
    var c = ctx(), st = c.getState ? c.getState() : null;
    if (!c.complete || !window.APQuestionGen || !window.APCandidates) return Promise.resolve({ ok: false, error: { code: "gen.unavailable", message: "模型或协议未就绪", hint: "" } });
    var msgs = APQuestionGen.buildMessages(kind, contextText || "", node ? node.title : "");
    return Promise.resolve(c.complete(msgs)).then(function (text) {
      var r = APQuestionGen.parse(text, kind);
      if (!r.ok) return r;
      var cand = APCandidates.add(st, r.question, { kp: node ? node.id : "", source: "ai", model: c.model ? c.model() : "", why: r.question.explain || "AI 出题（待审核）" });
      if (!cand) return { ok: false, error: { code: "gen.invalid_answer", message: "候选题校验未通过", hint: "" } };
      if (c.save) c.save(st);
      refresh();
      return { ok: true, candidate: cand, error: null };
    }).catch(function (e) {
      return { ok: false, error: { code: "gen.request_failed", message: String(e && e.message || e), hint: "检查网络/密钥后重试" } };
    });
  }

  return { listHtml: listHtml, cardHtml: cardHtml, readCard: readCard, refresh: refresh, acceptAll: acceptAll, fromExamPaper: fromExamPaper, attach: attach, open: open, aiGenerate: aiGenerate };
});
