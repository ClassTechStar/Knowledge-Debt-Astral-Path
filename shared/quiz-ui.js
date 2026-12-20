/**
 * quiz-ui.js —— 六类题型渲染 + 提交判题 + 即时反馈面板（审计 §5 / §8）
 * ===========================================================
 * 从 index.html 的 paintQuiz 抽出并扩展：支持 choice / multiple_choice /
 * true_false / fill_blank / matching / ordering 六类；判题统一走
 * shared/question-judge.js（确定性），销账轨只认确定性判题；
 * 练习轨（星穹挑战）记录 track=practice，不进销账公式。
 *
 * 页面通过 configure(ctx) 注入状态与回调，本模块不直接依赖页面全局变量。
 * UMD：浏览器 window.APQuizUI；Node 可 require（仅纯渲染函数冒烟）。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APQuizUI = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var _ctx = null;

  function configure(ctx) { _ctx = ctx || null; return true; }
  function ctx() { return _ctx || {}; }
  function esc(s) { var c = ctx(); return c.esc ? c.esc(s) : String(s == null ? "" : s); }
  function $(id) { return typeof document !== "undefined" ? document.getElementById(id) : null; }
  function optsOf(q) { return (q && (q.options || q.opts)) || []; }
  function kindOf(q) { return (q && q.answer_kind) || "choice"; }
  function labelOf(i) { return String.fromCharCode(65 + i); }

  function renderChoice(q) {
    return optsOf(q).map(function (o, i) {
      return '<button type="button" role="radio" aria-checked="false" class="card q-opt" style="display:block;width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer;background:var(--surface);border:1px solid var(--rule);border-radius:var(--r-c);padding:10px 12px;margin:6px 0" data-oi="' + i + '">' + labelOf(i) + ". " + esc(o) + "</button>";
    }).join("");
  }

  function renderMulti(q) {
    return '<div class="hint" style="margin:4px 0">多选题：选出所有正确项后提交</div>' + optsOf(q).map(function (o, i) {
      return '<button type="button" role="checkbox" aria-checked="false" class="card q-opt" style="display:block;width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer;background:var(--surface);border:1px solid var(--rule);border-radius:var(--r-c);padding:10px 12px;margin:6px 0" data-oi="' + i + '">' + labelOf(i) + ". " + esc(o) + "</button>";
    }).join("");
  }

  function renderTrueFalse() {
    return '<div class="row" style="margin:8px 0"><button type="button" role="radio" aria-checked="false" class="card q-opt" style="flex:1;padding:12px;text-align:center;font:inherit;cursor:pointer" data-tf="true">正确</button>'
      + '<button type="button" role="radio" aria-checked="false" class="card q-opt" style="flex:1;padding:12px;text-align:center;font:inherit;cursor:pointer" data-tf="false">错误</button></div>';
  }

  function renderFill() {
    return '<div class="field" style="margin:8px 0"><label>填写答案（忽略大小写与首尾空格）</label><input id="qbFill" class="chatin" placeholder="输入你的答案" autocomplete="off" /></div>';
  }

  function renderMatching(q) {
    var pairs = (q && q.pairs) || [];
    var rights = pairs.map(function (p) { return p[1]; });
    return '<div class="hint" style="margin:4px 0">为左侧每一项选择对应的右侧项</div>' + pairs.map(function (p, i) {
      var opts = rights.map(function (r, j) { return rights[(j + i + 1) % rights.length]; });
      return '<div class="row" style="margin:6px 0;gap:8px;align-items:center"><span style="min-width:96px">' + esc(p[0]) + '</span><select class="chatin" data-mt="' + i + '"><option value="">请选择</option>'
        + opts.map(function (r) { return '<option value="' + esc(r) + '">' + esc(r) + "</option>"; }).join("") + "</select></div>";
    }).join("");
  }

  function renderOrdering(q) {
    var items = (q && q.items) || [];
    return '<div class="hint" style="margin:4px 0">按正确顺序依次点击（再点一次可取消）</div><div class="row" style="margin:6px 0">'
      + items.map(function (it, i) { return '<button type="button" class="btn" data-ord="' + i + '">' + esc(it) + "</button>"; }).join("")
      + '</div><div class="hint" id="qbOrdSel">已选顺序：—</div>';
  }

  function inputsHtml(q) {
    var k = kindOf(q);
    if (k === "multiple_choice") return renderMulti(q);
    if (k === "true_false") return renderTrueFalse();
    if (k === "fill_blank") return renderFill();
    if (k === "matching") return renderMatching(q);
    if (k === "ordering") return renderOrdering(q);
    return renderChoice(q);
  }

  function bindChoice(box) {
    var pick = -1;
    box.querySelectorAll("[data-oi]").forEach(function (el) {
      el.onclick = function () {
        pick = +el.getAttribute("data-oi");
        box.querySelectorAll("[data-oi]").forEach(function (x) { x.style.borderColor = "var(--rule)"; x.setAttribute("aria-checked", "false"); });
        el.style.borderColor = "var(--primary)"; el.setAttribute("aria-checked", "true");
      };
    });
    return function () { return pick < 0 ? null : pick; };
  }

  function bindMulti(box) {
    var set = {};
    box.querySelectorAll("[data-oi]").forEach(function (el) {
      el.onclick = function () {
        var i = +el.getAttribute("data-oi");
        if (set[i]) { delete set[i]; el.style.borderColor = "var(--rule)"; el.setAttribute("aria-checked", "false"); }
        else { set[i] = 1; el.style.borderColor = "var(--primary)"; el.setAttribute("aria-checked", "true"); }
      };
    });
    return function () { var a = Object.keys(set).map(Number); return a.length ? a : null; };
  }

  function bindTrueFalse(box) {
    var val = null;
    box.querySelectorAll("[data-tf]").forEach(function (el) {
      el.onclick = function () {
        val = el.getAttribute("data-tf") === "true";
        box.querySelectorAll("[data-tf]").forEach(function (x) { x.style.borderColor = "var(--rule)"; x.setAttribute("aria-checked", "false"); });
        el.style.borderColor = "var(--primary)"; el.setAttribute("aria-checked", "true");
      };
    });
    return function () { return val; };
  }

  function bindFill(box) {
    var input = box.querySelector("#qbFill");
    return function () { var v = input ? input.value.trim() : ""; return v ? v : null; };
  }

  function bindMatching(box, q) {
    var pairs = (q && q.pairs) || [];
    return function () {
      var map = {};
      for (var i = 0; i < pairs.length; i++) {
        var sel = box.querySelector('[data-mt="' + i + '"]');
        if (!sel || !sel.value) return null;
        map[pairs[i][0]] = sel.value;
      }
      return map;
    };
  }

  function bindOrdering(box, q) {
    var items = (q && q.items) || [];
    var picked = [];
    function paintSel() {
      var el = box.querySelector("#qbOrdSel");
      if (el) el.textContent = "已选顺序：" + (picked.length ? picked.map(function (i) { return items[i]; }).join(" → ") : "—");
    }
    box.querySelectorAll("[data-ord]").forEach(function (el) {
      el.onclick = function () {
        var i = +el.getAttribute("data-ord");
        var at = picked.indexOf(i);
        if (at >= 0) picked.splice(at, 1); else picked.push(i);
        el.classList.toggle("primary", picked.indexOf(i) >= 0);
        paintSel();
      };
    });
    return function () { return picked.length === items.length ? picked.map(function (i) { return items[i]; }) : null; };
  }

  function bindInputs(box, q) {
    var k = kindOf(q);
    if (k === "multiple_choice") return bindMulti(box);
    if (k === "true_false") return bindTrueFalse(box);
    if (k === "fill_blank") return bindFill(box);
    if (k === "matching") return bindMatching(box, q);
    if (k === "ordering") return bindOrdering(box, q);
    return bindChoice(box);
  }

  function badgeHtml(q) {
    if (q.layer === "ai") return '<span class="tag" style="background:var(--primary);margin-left:6px">AI 命题</span>';
    if (q._generated) return '<span class="tag" style="background:var(--warn);margin-left:6px">自动出题</span>';
    if (q._autoNote) return '<span class="tag" style="background:var(--primary);margin-left:6px">先修回溯</span>';
    return "";
  }

  function feedbackPanel(ok, q, extra, opts) {
    var panel = $("feedbackPanel");
    if (!panel) return;
    var T = ctx().todayUI;
    panel.innerHTML = T ? T.feedbackHtml(ok, q, extra) : (ok ? "正确" : "错误");
    panel.hidden = false;
    panel.classList.remove("show"); void panel.offsetWidth; panel.classList.add("show");
    var next = panel.querySelector('[data-fb="next"]');
    if (next) next.onclick = function () { hideFeedback(); if (opts && opts.onNext) opts.onNext(); };
    var kp = panel.querySelector('[data-fb="kp"]');
    if (kp) kp.onclick = function () { hideFeedback(); if (ctx().goHighlightNode) ctx().goHighlightNode(ctx().title ? ctx().title(q.kp) : q.kp); };
    var close = panel.querySelector('[data-fb="close"]');
    if (close) close.onclick = hideFeedback;
  }

  function hideFeedback() {
    var panel = $("feedbackPanel");
    if (panel) { panel.classList.remove("show"); panel.hidden = true; }
  }

  function saleExtra(q, sv, ok) {
    var c = ctx();
    var K = c.K || {};
    var hint = c.saleHint ? c.saleHint(sv, K) : "";
    var html = " · score=" + (c.scoreOf ? c.scoreOf(q.kp).toFixed(6) : "") + " · 销账 streak=" + sv.streak + "/" + K.saleStreak + " att=" + sv.att + (sv.status === "cleared" ? " · <b>已销账</b>" : "");
    html += '<div class="hint" style="margin-top:4px">' + esc(hint) + "</div>";
    if (!ok) html += ' <button type="button" class="lnk" data-act="gmap">图谱定位</button> <button type="button" class="lnk" data-act="pre">先修巩固</button> <button type="button" class="lnk" data-act="ask">问智能体</button>';
    return html;
  }

  function bindWrongActions(box, q, ok) {
    if (ok || !box) return;
    var c = ctx();
    var pre = ((c.activeBook && c.activeBook().edges) || []).filter(function (e) { return e.to === q.kp && e.w >= 0.5; }).sort(function (a, b) { return b.w - a.w; })[0];
    box.querySelectorAll("[data-act]").forEach(function (b) {
      b.onclick = function () {
        var act = b.getAttribute("data-act");
        if (act === "gmap" && c.goHighlightNode) c.goHighlightNode(c.title(q.kp));
        else if (act === "pre" && pre && c.loadQuiz) c.loadQuiz(pre.from);
        else if (act === "ask" && c.askAgent) c.askAgent("什么是「" + c.title(q.kp) + "」？");
      };
    });
  }

  function paintPracticeResult(q, ok, fb, tag) {
    if (!fb) return;
    fb.className = "status " + (ok ? "ok" : "err");
    fb.innerHTML = (ok ? "<b>正确</b>" : "<b>错误</b>") + " · 练习轨（不计入销账）" + (tag ? " · " + tag : "")
      + '<div class="hint" style="margin-top:4px">' + esc(q.why || q.explain || "") + "</div>";
  }

  function finishPractice(q, ok, opts, fb, tag, finalOk) {
    var c = ctx();
    var res = c.onPracticeAnswer ? c.onPracticeAnswer(q, finalOk) : null;
    paintPracticeResult(q, finalOk, fb, tag);
    feedbackPanel(finalOk, q, '<div class="hint">练习轨：保持手感，不影响分数与销账。</div>', opts);
    if (res && res.finished && opts && opts.onFinish) opts.onFinish(res);
  }

  /** 练习轨提交：填空确定性判错时，若用户显式开启 AI 辅助判则二次判定（标注「AI 判定」；销账轨永不进入此分支） */
  function submitPractice(q, answer, ok, opts, fb) {
    var c = ctx();
    if (!ok && q.answer_kind === "fill_blank" && c.aiJudgeFill && c.aiJudgeFillAllowed && c.aiJudgeFillAllowed()) {
      runAiJudgeFill(q, answer, ok, opts, fb);
      return;
    }
    finishPractice(q, ok, opts, fb, "", ok);
  }

  function runAiJudgeFill(q, answer, ok, opts, fb) {
    return Promise.resolve(ctx().aiJudgeFill(q, answer)).then(function (r) {
      var hit = !!(r && r.ok);
      finishPractice(q, ok, opts, fb, hit ? "AI 判定：等价" : "", hit);
    });
  }

  function submitSale(q, ok, opts, fb) {
    var c = ctx();
    var r = c.onSaleAnswer ? c.onSaleAnswer(q, ok, +((c.getConf && c.getConf()) || 3)) : null;
    if (fb && r) {
      fb.className = "status " + (ok ? "ok" : "err");
      fb.innerHTML = (ok ? "<b>正确</b>" : "<b>错误</b>") + saleExtra(q, r.sv, ok);
      if (q._aiExplain) fb.innerHTML += '<div class="hint" style="margin-top:6px">AI 解析：' + esc(q._aiExplain) + "</div>";
      bindWrongActions(fb, q, ok);
      if (ok && r.sv.status === "cleared" && c.celebrate) c.celebrate("sale", "「" + (c.title ? c.title(q.kp) : q.kp) + "」已结清，继续保持节奏。");
    }
    feedbackPanel(ok, q, "", opts);
  }

  function submit(q, read, opts) {
    var c = ctx();
    var answer = read();
    var fb = $("fb");
    if (answer == null) { if (fb) { fb.className = "status warn"; fb.textContent = "请先作答再提交"; } return; }
    var ok = c.judge(q, answer);
    var track = (opts && opts.track) || "sale";
    if (track === "practice") submitPractice(q, answer, ok, opts, fb);
    else submitSale(q, ok, opts, fb);
  }

  function paint(q, opts) {
    var box = $("quizBox");
    if (!box) return;
    hideFeedback(); // 换题/重绘时收起上一题的即时反馈面板，避免遮挡作答区
    if (!q) {
      box.innerHTML = '<div class="empty">该知识点暂无题目。可点「换一题」抽其他知识点，或到藏书阁解析教材补题。</div>';
      hideFeedback();
      return;
    }
    var kpEl = $("quizKp");
    if (kpEl) kpEl.innerHTML = esc(ctx().title ? ctx().title(q.kp) : q.kp) + badgeHtml(q);
    var note = (q._autoNote ? '<div class="hint" style="margin:6px 0">' + esc(q._autoNote) + "</div>" : "")
      + (q._pendingAi ? '<div class="hint" id="aiPendingNote" style="margin:6px 0;color:var(--primary)">⏳ AI 正在命题：可先作答本题，AI 新题生成后会自动替换（若已作答则新题入题池）</div>' : "");
    box.innerHTML = note + "<p><strong>" + esc(q.stem) + "</strong></p>" + inputsHtml(q)
      + '<div class="row"><button class="btn primary hard" id="btnSub">提交</button></div><div class="status" id="fb">作答后提交</div>';
    var read = bindInputs(box, q);
    var btn = $("btnSub");
    if (btn) btn.onclick = function () { submit(q, read, opts); };
  }

  return { configure: configure, paint: paint, submit: submit, hideFeedback: hideFeedback, kindOf: kindOf, inputsHtml: inputsHtml };
});
