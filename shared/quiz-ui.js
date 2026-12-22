/**
 * quiz-ui.js —— 六类题型渲染 + 提交判题 + 即时反馈面板（审计 §5 / §8）
 * ===========================================================
 * 从 index.html 的 paintQuiz 抽出并扩展：支持 choice / multiple_choice /
 * true_false / fill_blank / matching / ordering 六类；判题统一走
 * shared/question-judge.js（确定性），销账轨只认确定性判题；
 * 练习轨（星穹挑战）记录 track=practice，不进销账公式。
 *
 * 第三轮：答错不再直给 why，改走「提示阶梯」（shared/hint-ladder.js）：
 * 1–4 级只给引导、不含答案；第 5 级才揭示答案与 why，并附回述题。
 * 同时给出「错因链」（shared/diagnosis.js）：沿先修边回溯根因并给恢复路径。
 * 两者都只影响「讲什么、练什么」，不改分数与销账。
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
  // 提示阶梯的会话态：按题号记当前级数与停滞计数。
  // 为什么放模块内而不是业务状态：阶梯是「这一轮对话怎么提示」的临时进度，
  // 不该进分片存储（否则每次刷新都要恢复它，反而把学习数据搞脏）。
  var _ladder = {};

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

  function feedbackPanel(ok, q, extra, opts, panelOpts) {
    var panel = $("feedbackPanel");
    if (!panel) return;
    var T = ctx().todayUI;
    panel.innerHTML = T ? T.feedbackHtml(ok, q, extra, panelOpts) : (ok ? "正确" : "错误");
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

  /**
   * 答错时的反馈内容容器。
   * 为什么用宿主元素而不是直接拼内容：阶梯要能就地重绘（点「再给点」只换这段，
   * 不动面板其余部分），所以给它一个固定的宿主，由 bindLadder 负责填与重绑。
   */
  function wrongAnswerHtml(q) {
    return '<div data-ladder-host></div>';
  }

  /** 作答区的答对文案：答对带 AI 解析；答错的引导在反馈面板里（见 showSalePanel）。 */
  function answerBodyHtml(q, ok) {
    if (!ok) return "";
    return q._aiExplain ? '<div class="hint" style="margin-top:6px">AI 解析：' + esc(q._aiExplain) + "</div>" : "";
  }

  /** 销账达成时的庆祝（只在答对且已结清时触发）。 */
  function celebrateCleared(q, sv, ok) {
    var c = ctx();
    if (!ok || !sv || sv.status !== "cleared" || !c.celebrate) return;
    c.celebrate("sale", "「" + (c.title ? c.title(q.kp) : q.kp) + "」已结清，继续保持节奏。");
  }

  /**
   * 销账轨的反馈面板：答错时不重复展示 why（why 只在阶梯最后一级揭示），
   * 并把阶梯按钮接上（面板与作答区两处按钮都要能升级级数）。
   */
  function showSalePanel(q, ok, opts) {
    feedbackPanel(ok, q, ok ? "" : wrongAnswerHtml(q), opts, ok ? null : { hideWhy: true });
    if (!ok) bindLadder($("feedbackPanel"), q);
  }

  /** 作答区状态块：正确/错误 + 销账进度。答错的引导在反馈面板里，不在这里重复。 */
  function paintSaleStatus(fb, q, ok, sv) {
    fb.className = "status " + (ok ? "ok" : "err");
    fb.innerHTML = (ok ? "<b>正确</b>" : "<b>错误</b>") + saleExtra(q, sv, ok) + answerBodyHtml(q, ok);
  }

  /** 作答区状态块 + 错题动作 + 结清庆祝（顺序固定：先画状态再绑动作）。 */
  function paintSaleOutcome(fb, q, ok, sv) {
    paintSaleStatus(fb, q, ok, sv);
    bindWrongActions(fb, q, ok);
    celebrateCleared(q, sv, ok);
  }

  /** 本次作答要记的口径：信心 1–5 + 用到的提示级数。 */
  function answerContext(q) {
    var c = ctx();
    return { conf: +((c.getConf && c.getConf()) || 3), hint: hintLevelUsed(q) };
  }

  function submitSale(q, ok, opts, fb) {
    var c = ctx();
    var ac = answerContext(q);
    var r = c.onSaleAnswer ? c.onSaleAnswer(q, ok, ac.conf, ac.hint) : null;
    // 答错先走提示阶梯：只给第 1 级引导，不直给 why（第三轮 §7.1）
    if (!ok) noteStall(q, "repeat");
    if (fb && r) paintSaleOutcome(fb, q, ok, r.sv);
    showSalePanel(q, ok, opts);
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

  // ── 第三轮：提示阶梯 + 错因链 ──────────────────────────────────────────

  function ladderOf(q) {
    var H = (typeof APHintLadder !== "undefined") ? APHintLadder : null;
    if (!H) return null;
    var kpTitle = "";
    var c0 = ctx();
    if (c0.title && q && q.kp) kpTitle = c0.title(q.kp);
    var levels = H.build(q || {}, { kpTitle: kpTitle });
    var qid = (q && q.id) || "";
    var st = _ladder[qid] || { stall: 0, level: 0 };
    return { H: H, levels: levels, state: st, qid: qid };
  }

  /**
   * 记一次「我不知道 / 空答 / 重复错方向」，并按停滞推进级数。
   * 顺序要紧：先按**当前**停滞数定级，再把这次停滞记进去。
   * 反过来会第一次答错就跳到第 2 级（方案 §7.1 要求：答错默认第 1 级，
   * 连续停滞 1 次才升第 2 级、2 次升第 3 级）。
   */
  function noteStall(q, type) {
    var L = ladderOf(q);
    if (!L) return null;
    var st = L.H.nextLevel(L.state, "wrong");
    st = L.H.stall(st, { type: type });
    _ladder[L.qid] = st;
    return st;
  }

  /**
   * 本题用到的最高提示级数（0 = 直接作答，没要过提示）。
   * 供「首答质量」口径采集：方案 §12 要区分「一次答对」与「看提示后答对」。
   * 只采集，不改分也不改销账。
   */
  function hintLevelUsed(q) {
    var L = ladderOf(q);
    if (!L) return 0;
    return Math.max(0, Math.min(L.state.level || 0, L.levels.length));
  }

  /** 用户主动要下一级提示。 */
  function askHint(q, action) {
    var L = ladderOf(q);
    if (!L) return null;
    var st = L.H.nextLevel(L.state, action || "hint");
    _ladder[L.qid] = st;
    return st;
  }

  /** 错因链：沿先修边回溯根因；诊断失败时静默降级（不挡答题）。 */
  function diagnose(q) {
    var D = (typeof APDiagnosis !== "undefined") ? APDiagnosis : null;
    var c0 = ctx();
    if (!D || !q || !q.kp) return null;
    try {
      var book = c0.activeBook ? c0.activeBook() : null;
      var edges = (book && book.edges) || [];
      var mastery = c0.mastery ? c0.mastery() : {};
      var dg = D.rootCause(q.kp, edges, mastery, {});
      if (!dg) return null;
      var today = c0.todayTaskCount ? c0.todayTaskCount() : 0;
      var plan = D.recoveryPath(dg, { todayCount: today });
      // 叙事里用知识点标题而不是 N01 这样的内部 ID——学习者看不懂编号
      var titleOf = c0.title ? function (id) { return c0.title(id); } : null;
      var narrative = D.narrate(dg, titleOf ? { titleOf: titleOf } : undefined);
      return { diagnosis: dg, plan: plan, narrative: narrative };
    } catch (e) {
      return null;   // 诊断是增强项，出错不该让答题流程断掉
    }
  }

  /** 提示阶梯的提示条：只渲染当前级文本 + 升级按钮。 */
  function ladderHtml(q) {
    var L = ladderOf(q);
    if (!L) return "";
    var lvl = Math.min(L.state.level || 0, L.levels.length);
    if (lvl <= 0) lvl = 1;
    var cur = L.levels[lvl - 1];
    var h = '<div class="hint-ladder" data-ladder="' + esc(L.qid) + '">';
    h += '<div class="hint-ladder-txt">' + esc(cur.text) + "</div>";
    if (lvl < L.levels.length) {
      h += '<div class="row" style="margin-top:6px;gap:6px">';
      h += '<button type="button" class="lnk" data-lad="hint">再给点提示</button>';
      if (lvl < 4) h += '<button type="button" class="lnk" data-lad="more">给个骨架</button>';
      h += '<button type="button" class="lnk" data-lad="giveup">直接看答案</button>';
      h += "</div>";
    } else {
      h += '<div class="hint" style="margin-top:4px">已到最后一级：答案与解析都在上面。</div>';
    }
    h += "</div>";
    return h;
  }

  /** 错因链胶囊：Y ← Z 形式，点击跳到识网节点。 */
  function chainHtml(q) {
    var d = diagnose(q);
    if (!d || !d.diagnosis) return "";
    var c0 = ctx();
    var chain = d.diagnosis.chain || [];
    if (!chain.length) return "";
    var parts = chain.map(function (l) {
      var name = c0.title ? c0.title(l.kpId) : l.kpId;
      return '<button type="button" class="lnk" data-chain-kp="' + esc(l.kpId) + '">' + esc(name) + "</button>";
    });
    var h = '<div class="hint" style="margin-top:6px">错因链：' + parts.join(" ← ") + "</div>";
    if (d.narrative) h += '<div class="hint">' + esc(d.narrative) + "</div>";
    return h;
  }

  /**
   * 填充提示阶梯并绑定按钮。
   * 阶梯只出现在反馈面板里（作答区那行只是状态摘要）：面板是滑上来的浮层，
   * 会盖住作答区，两处都放会出现「点不到按钮」的问题。
   */
  function bindLadder(box, q) {
    if (!box || !q) return;
    var c0 = ctx();
    var host = box.querySelector("[data-ladder-host]");
    if (host) host.innerHTML = ladderHtml(q) + chainHtml(q);
    box.querySelectorAll("[data-lad]").forEach(function (b) {
      b.onclick = function () {
        askHint(q, b.getAttribute("data-lad"));
        bindLadder(box, q);   // 重绘当前级并重新绑定
      };
    });
    box.querySelectorAll("[data-chain-kp]").forEach(function (b) {
      b.onclick = function () {
        if (c0.goHighlightNode) c0.goHighlightNode(b.getAttribute("data-chain-kp"));
      };
    });
  }

  return {
    configure: configure, paint: paint, submit: submit, hideFeedback: hideFeedback,
    kindOf: kindOf, inputsHtml: inputsHtml,
    ladderHtml: ladderHtml, chainHtml: chainHtml, bindLadder: bindLadder,
    diagnose: diagnose, noteStall: noteStall, hintLevelUsed: hintLevelUsed
  };
});
