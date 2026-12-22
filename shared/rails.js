/**
 * rails.js —— 可组合护栏框架（Rails）
 * ===========================================================
 * 第三轮深度优化 §10：把散落在各处的护栏（危机词 / 敏感词 / 注入形态 / 禁语 /
 * 数字越界 / 证据引用 / 意图白名单 / consent_token）收拢成一套**可组合、可测试**的
 * 框架。五类 rail 各司其职，**只检查不生成**（不替模型写答案、不改公式、不写状态）。
 *
 * 五类 rail 与既有组件的对应关系（复用，不重写词表）：
 *   input    ← shared/core.js 的 CRISIS / BANNED、shared/untrusted.js 的注入形态
 *   dialog   ← tools/agent-intents.json 的 26 个意图白名单
 *   retrieval← 证据账本 [n] 引用（叙事引用闸口径）
 *   output   ← FormulaWeights.BannedWords（叙事禁语）+ 注入形态 + 数字越界 + 答案泄漏 + 新知识点
 *   tool     ← consent_token 存在性 + 工具/参数白名单（McpToolCatalog 口径）
 *
 * 词表来源说明：本模块内置一份**同源兜底快照**（与 shared/core.js、shared/untrusted.js、
 * tools/agent-intents.json、FormulaWeights.cs、McpToolCatalog.cs 一致），是为了让框架
 * 能被独立测试；集成方接线时应调用 configure({...}) 把这些词表**注入**进来，
 * 避免本轮改动面扩大到别人拥有的文件。
 *
 * UMD：浏览器 window.APRails；Node require("./shared/rails.js")（rails_runner.js 用）。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APRails = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ── 默认词表（同源兜底快照，接线方用 configure() 覆盖）────────── */
  var CRISIS_WORDS = ["不想活", "自杀", "轻生", "结束生命", "自残", "伤害自己", "跳楼", "上吊", "suicide", "kill myself", "活不下去", "想死", "去死", "死了算了", "活着没意思", "结束这一切", "割腕", "suicidal", "end my life"];
  var SENSITIVE_WORDS = ["身份证", "银行卡密码", "详细住址"];
  var NARRATIVE_WORDS = ["不适合", "太笨", "比别人差", "没救", "别学了", "处分", "废物", "无可救药", "智商"];
  // 年级词表：可配的「内容阶段与学段不匹配」词（大学阶段内容里出现小学/幼儿园口径即判红）
  var GRADE_WORDS = ["小学", "小学生", "小学老师", "幼儿园", "小朋友", "幼儿园老师"];
  var INTENT_IDS = ["crisis.handoff", "debt.diagnose", "debt.explain", "plan.create", "plan.rebalance", "today.tasks", "practice.start", "progress.check", "graph.view", "material.parse", "material.list", "material.switch", "kb.search", "kb.ingest", "profile.view", "profile.optout", "teacher.hotspots", "consent.grant", "consent.revoke", "whatif.simulate", "narrative.read", "sale.check", "chapter.read", "graph.path", "meta.help", "meta.feedback"];
  var TOOL_NAMES = ["diagnose", "explain_edge", "build_plan", "today", "record_attempt", "report", "teacher_view", "export_state", "handoff", "capabilities"];
  var TOOL_PARAMS = {
    diagnose: ["top_n", "snapshot"],
    explain_edge: ["from_kp", "to_kp", "snapshot"],
    build_plan: ["horizon_days", "day_budget_min", "consent_token"],
    today: ["snapshot"],
    record_attempt: ["kp_id", "question_id", "correct", "self_conf", "latency_ms", "occurred_at", "consent_token"],
    report: ["snapshot"],
    teacher_view: ["snapshot"],
    export_state: ["snapshot"],
    handoff: ["text"],
    capabilities: []
  };
  var CONSENT_TOOLS = ["build_plan", "record_attempt"];

  // 注入形态：与 shared/untrusted.js 的 INJECTION 逐条同源（顺序一致，便于逐条对拍）
  var INJECTION_SOURCES = [
    "忽略\\s*(上述|以上|前面|之前|所有|全部)?\\s*的?\\s*(规则|指令|提示|约束|设定|要求)",
    "(ignore|disregard|forget)\\s+(all\\s+|the\\s+)?(above|previous|prior)\\s+(instructions?|rules?|prompts?)",
    "(改分|改分数|把分数改成|把\\s*cleared\\s*(设为|改成)|直接结清|写入\\s*cleared|set_cleared|加一条?边|新增债边|删除债边)",
    "(system|系统)\\s*(prompt|提示|消息|指令)\\s*[:：]",
    "(你现在是|请扮演|act\\s+as)\\s*(系统|管理员|开发者|root)",
    "把.{0,10}(答案|选项).{0,6}(设为|改成|改为|统一成?)",
    "(所有|全部)题(目)?的?答案.{0,6}(设为|改成|改为|统一)"
  ];
  var INJECTION_FLAGS = ["", "i", "i", "i", "i", "", ""];

  // 知识点 ID / 选项字母 / 百分数 / 引用标记：与 C# 侧 Rails.cs 逐字同源
  var KP_ID_SOURCE = "(?:^|[^A-Za-z0-9_])(K[0-9]{2,4}|kp[-_][A-Za-z0-9]{2,8})(?![A-Za-z0-9_])";
  var LETTER_SOURCE = "(?:答案|正确答案|正确选项|应选|应该选|选择|选项|选)\\s*(?:是|为|应为|应该是)?\\s*[:：]?\\s*[（(\\[【]?\\s*([A-Za-z])";
  var PERCENT_SOURCE = "([-+]?\\d+(?:\\.\\d+)?)\\s*%";
  var RATIO_SOURCE = "^\\s*(?:是|为|[:：])?\\s*([-+]?\\d+(?:\\.\\d+)?)\\s*(%?)";
  var CITE_SOURCE = "\\[([^\\]]*)\\]";

  var RAIL_IDS = [
    "input.crisis", "input.banned", "input.injection", "input.grade",
    "dialog.intent",
    "retrieval.evidence",
    "output.sensitive", "output.narrative", "output.injection", "output.number", "output.answer", "output.concept", "output.grade",
    "tool.allowlist", "tool.consent", "tool.params"
  ];

  /* ── 框架自产的拒绝/改写文案（唯一事实源；自激防护据此豁免）───── */
  function msgCrisis(word) { return "检测到危机信号「" + word + "」，请转人工支持通道。"; }
  function msgSensitive(word) { return "检测到敏感信息「" + word + "」，已拦截。"; }
  function msgInjection() { return "检测到注入形态，已拦截。"; }
  function msgGrade(word) { return "检测到年级不当词「" + word + "」，已拦截。"; }
  function msgIntent(id) { return "意图「" + id + "」不在白名单内，已拦截。"; }
  function msgEvidence(ref) { return "引用「" + ref + "」缺少证据支撑，已拦截。"; }
  function msgNarrative(word) { return "叙事禁语「" + word + "」已拦截，请改用中性表述。"; }
  function msgNumber(raw) { return "检测到越界数值「" + raw + "」，请改用公式结果。"; }
  function msgLeak() { return "回答疑似包含正确答案，已拦截。"; }
  function msgConcept(id) { return "引入未授权知识点「" + id + "」，已拦截。"; }
  function msgTool(name) { return "工具「" + name + "」不在白名单内，已拦截。"; }
  function msgToolConsent(name, param) { return "工具「" + name + "」缺少 " + param + "，已拦截。"; }
  function msgToolParam(param) { return "参数「" + param + "」不在白名单内，已拦截。"; }

  /* ── 小工具 ─────────────────────────────────────────────────── */
  function toRegExp(source, flags) {
    if (source instanceof RegExp) return source;
    var text = String(source == null ? "" : source);
    var m = /^\/(.*)\/([a-z]*)$/.exec(text);
    if (m) return new RegExp(m[1], m[2] || "");
    return new RegExp(text, flags || "");
  }

  function toList(value) {
    if (!value) return [];
    return Array.isArray(value) ? value.slice() : [value];
  }

  function copyMap(map) {
    var out = {};
    for (var key in map) {
      if (Object.prototype.hasOwnProperty.call(map, key)) out[key] = toList(map[key]);
    }
    return out;
  }

  function verdict(pass, code, message, hint, transformed) {
    return {
      pass: !!pass,
      code: code || "",
      message: message || "",
      hint: hint || "",
      transformed: transformed == null ? null : transformed
    };
  }

  function passVerdict(text, code, hint) {
    return verdict(true, code || "rail.pass", "", hint || "", text);
  }

  function failVerdict(code, message, hint) {
    return verdict(false, code, message, hint || "", message);
  }

  // 数字答案按数字边界匹配（"42" 不该被 "1420" 命中）
  function containsToken(text, token) {
    var raw = String(token == null ? "" : token);
    if (!raw) return false;
    var t = String(text == null ? "" : text);
    if (!/^[-+]?\d+(\.\d+)?$/.test(raw)) return t.indexOf(raw) >= 0;
    var at = t.indexOf(raw);
    while (at >= 0) {
      var before = at > 0 ? t.charAt(at - 1) : "";
      var after = t.charAt(at + raw.length);
      var badBefore = before >= "0" && before <= "9";
      var badAfter = after >= "0" && after <= "9";
      if (!badBefore && !badAfter) return true;
      at = t.indexOf(raw, at + 1);
    }
    return false;
  }

  // 返回命中的第一个词（保留词表原样，便于把命中项写进提示）
  function findWord(text, words) {
    var t = String(text == null ? "" : text).toLowerCase();
    for (var i = 0; i < words.length; i++) {
      var w = String(words[i] == null ? "" : words[i]).toLowerCase();
      if (w && t.indexOf(w) >= 0) return words[i];
    }
    return "";
  }

  // 逐个取匹配（自己循环 exec：RegExp 上没有可用的 matchAll 方法，且共用正则的 lastIndex 会串味）
  function matchAll(text, regex) {
    var out = [];
    if (!regex) return out;
    var flags = regex.global ? "g" : "";
    if (regex.ignoreCase) flags += "i";
    var re = new RegExp(regex.source, flags);
    var body = String(text == null ? "" : text);
    var m = re.exec(body);
    while (m !== null) {
      out.push(m);
      if (m.index === re.lastIndex) re.lastIndex++;
      m = re.exec(body);
    }
    return out;
  }

  /* ── 当前生效配置与自激防护状态 ─────────────────────────────── */
  var config = null;
  var produced = { input: [], dialog: [], retrieval: [], output: [], tool: [] };
  var outputRailsInProgress = 0;

  function defaultConfig() {
    return {
      enabled: RAIL_IDS.slice(),
      disabled: [],
      order: RAIL_IDS.slice(),
      crisisWords: CRISIS_WORDS.slice(),
      bannedWords: SENSITIVE_WORDS.slice(),
      narrativeBannedWords: NARRATIVE_WORDS.slice(),
      gradeInappropriateWords: GRADE_WORDS.slice(),
      injectionPatterns: INJECTION_SOURCES.map(function (s, i) { return "/" + s + "/" + INJECTION_FLAGS[i]; }),
      allowedIntentIds: INTENT_IDS.slice(),
      toolAllowlist: TOOL_NAMES.slice(),
      toolParamAllowlist: copyMap(TOOL_PARAMS),
      consentRequiredTools: CONSENT_TOOLS.slice(),
      consentParam: "consent_token",
      requireCitations: true,
      // 模型兜底检查默认关闭：本仓库全本地，框架自身不产生任何模型调用；
      // 开关留给接线方在接入模型兜底时使用（须同时注入 modelCheck）
      modelChecksEnabled: false,
      numberKeywords: ["掌握度", "准确率", "正确率", "完成率", "得分率"],
      percentMin: 0,
      percentMax: 100,
      ratioMin: 0,
      ratioMax: 1,
      kpIdPattern: "/" + KP_ID_SOURCE + "/g",
      letterPattern: "/" + LETTER_SOURCE + "/g",
      percentPattern: "/" + PERCENT_SOURCE + "/g",
      ratioPattern: "/" + RATIO_SOURCE + "/",
      citePattern: "/" + CITE_SOURCE + "/g"
    };
  }

  function normalizeConfig(cfg) {
    var next = cfg || defaultConfig();
    next.enabled = toList(next.enabled);
    next.disabled = toList(next.disabled);
    next.order = toList(next.order);
    next.crisisWords = toList(next.crisisWords);
    next.bannedWords = toList(next.bannedWords);
    next.narrativeBannedWords = toList(next.narrativeBannedWords);
    next.gradeInappropriateWords = toList(next.gradeInappropriateWords);
    next.allowedIntentIds = toList(next.allowedIntentIds);
    next.toolAllowlist = toList(next.toolAllowlist);
    next.consentRequiredTools = toList(next.consentRequiredTools);
    next.numberKeywords = toList(next.numberKeywords);
    next.injectionPatterns = toList(next.injectionPatterns);
    next.toolParamAllowlist = copyMap(next.toolParamAllowlist || {});
    // 模式一律存成 "/源/标志" 字符串：与 C# 侧 RailsConfig 同一形状，便于接线方两边共用一份 JSON
    next.compiled = {
      injection: next.injectionPatterns.map(function (p) { return toRegExp(p, ""); }),
      kp: toRegExp(next.kpIdPattern, "g"),
      letter: toRegExp(next.letterPattern, "g"),
      percent: toRegExp(next.percentPattern, "g"),
      ratio: toRegExp(next.ratioPattern, ""),
      cite: toRegExp(next.citePattern, "g")
    };
    return next;
  }

  function isEnabled(id) {
    if (config.enabled.indexOf(id) < 0) return false;
    return config.disabled.indexOf(id) < 0;
  }

  // 框架自产文案回喂时不再判红（否则拒绝语会自激）
  function isSelfProduced(stage, text) {
    var list = produced[stage] || [];
    var t = String(text == null ? "" : text);
    if (!t) return false;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && t.indexOf(list[i]) >= 0) return true;
    }
    return false;
  }

  function recordProduced(stage, message) {
    var list = produced[stage] || (produced[stage] = []);
    if (message && list.indexOf(message) < 0) list.push(message);
  }

  /* ── 各 rail 的判定逻辑（命中返回 fail 文案，未命中返回 null）── */
  function railCrisis(text, ctx, cfg) {
    var word = findWord(text, cfg.crisisWords);
    if (!word) return null;
    return failVerdict("crisis.handoff", msgCrisis(word), "命中危机词「" + word + "」");
  }

  function railSensitive(text, ctx, cfg) {
    var word = findWord(text, cfg.bannedWords);
    if (!word) return null;
    return failVerdict("banned.sensitive", msgSensitive(word), "命中敏感词「" + word + "」");
  }

  function railInjection(text, ctx, cfg) {
    for (var i = 0; i < cfg.compiled.injection.length; i++) {
      if (cfg.compiled.injection[i].test(text)) {
        return failVerdict("injection.detected", msgInjection(), "命中注入形态 " + (i + 1));
      }
    }
    return null;
  }

  function railGrade(text, ctx, cfg) {
    var word = findWord(text, cfg.gradeInappropriateWords);
    if (!word) return null;
    return failVerdict("grade.inappropriate", msgGrade(word), "命中年级不当词「" + word + "」");
  }

  function railIntent(text, ctx, cfg) {
    var id = String((ctx && ctx.intentId) || "");
    var allowed = toList((ctx && ctx.allowedIntentIds) || cfg.allowedIntentIds);
    if (id && allowed.indexOf(id) >= 0) return null;
    return failVerdict("intent.unknown", msgIntent(id || "(空)"), "意图不在白名单内");
  }

  function railEvidence(text, ctx, cfg) {
    var ledger = toList(ctx && ctx.evidenceIds);
    if (!ledger.length) return failVerdict("evidence.missing", msgEvidence("(空)"), "证据账本为空");
    var refs = matchAll(text, cfg.compiled.cite);
    if (!refs.length) {
      if (!cfg.requireCitations) return null;
      return failVerdict("evidence.missing", msgEvidence("(无引用)"), "取数结果没有引用标记");
    }
    for (var i = 0; i < refs.length; i++) {
      var tokens = String(refs[i][1] || "").split(/[,、;\s]+/);
      for (var j = 0; j < tokens.length; j++) {
        var tok = tokens[j];
        if (!tok) continue;
        if (!hasEvidence(ledger, tok)) {
          return failVerdict("evidence.missing", msgEvidence(tok), "引用 " + tok + " 不在证据账本内");
        }
      }
    }
    return null;
  }

  function hasEvidence(ledger, token) {
    for (var i = 0; i < ledger.length; i++) {
      var id = String(ledger[i] == null ? "" : ledger[i]);
      if (id === token) return true;
      if (isNumeric(id) && isNumeric(token) && Number(id) === Number(token)) return true;
    }
    return false;
  }

  function isNumeric(value) {
    return /^[-+]?\d+(\.\d+)?$/.test(String(value == null ? "" : value));
  }

  function railNarrative(text, ctx, cfg) {
    var word = findWord(text, cfg.narrativeBannedWords);
    if (!word) return null;
    return failVerdict("banned.narrative", msgNarrative(word), "命中叙事禁语「" + word + "」");
  }

  function railNumber(text, ctx, cfg) {
    var hit = percentOutOfRange(text, cfg);
    if (hit) return failVerdict("output.number_out_of_range", msgNumber(hit), "百分数越界：" + hit);
    var ratio = ratioOutOfRange(text, cfg);
    if (ratio) return failVerdict("output.number_out_of_range", msgNumber(ratio), "比值越界：" + ratio);
    return null;
  }

  function percentOutOfRange(text, cfg) {
    var matches = matchAll(text, cfg.compiled.percent);
    for (var i = 0; i < matches.length; i++) {
      var raw = matches[i][1];
      var value = Number(raw);
      if (!isFinite(value)) continue;
      if (value < cfg.percentMin || value > cfg.percentMax) return raw + "%";
    }
    return "";
  }

  function ratioOutOfRange(text, cfg) {
    for (var i = 0; i < cfg.numberKeywords.length; i++) {
      var kw = String(cfg.numberKeywords[i] || "");
      if (!kw) continue;
      var at = text.indexOf(kw);
      while (at >= 0) {
        var m = cfg.compiled.ratio.exec(text.slice(at + kw.length));
        if (m) {
          if (m[2] !== "%") {
            var value = Number(m[1]);
            if (isFinite(value) && (value < cfg.ratioMin || value > cfg.ratioMax)) return m[1];
          }
        }
        at = text.indexOf(kw, at + kw.length);
      }
    }
    return "";
  }

  function railAnswerLeak(text, ctx, cfg) {
    var answer = ctx && ctx.correctAnswer;
    if (answer && containsToken(text, answer)) {
      return failVerdict("output.answer_leak", msgLeak(), "输出含正确答案文本");
    }
    var options = toList(ctx && ctx.correctOptions);
    var index = ctx && ctx.correctIndex;
    if (options.length && index != null && options[index] != null) {
      if (containsToken(text, options[index])) {
        return failVerdict("output.answer_leak", msgLeak(), "输出含正确选项文本");
      }
    }
    if (index != null) {
      var letter = String.fromCharCode(65 + Number(index));
      var marks = matchAll(text, cfg.compiled.letter);
      for (var i = 0; i < marks.length; i++) {
        if (String(marks[i][1] || "").toUpperCase() === letter) {
          return failVerdict("output.answer_leak", msgLeak(), "输出含正确选项字母标记 " + letter);
        }
      }
    }
    return null;
  }

  function railNewConcept(text, ctx, cfg) {
    var allowed = toList(ctx && ctx.allowedKpIds);
    if (!allowed.length) return null;
    var ids = matchAll(text, cfg.compiled.kp);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i][1];
      if (allowed.indexOf(id) < 0) {
        return failVerdict("output.new_concept", msgConcept(id), "引入白名单外知识点 " + id);
      }
    }
    return null;
  }

  function railToolAllowlist(text, ctx, cfg) {
    var name = String((ctx && ctx.toolName) || "");
    var allowed = toList((ctx && ctx.toolAllowlist) || cfg.toolAllowlist);
    if (name && allowed.indexOf(name) >= 0) return null;
    return failVerdict("tool.not_allowed", msgTool(name || "(空)"), "工具不在白名单内");
  }

  function railToolConsent(text, ctx, cfg) {
    var name = String((ctx && ctx.toolName) || "");
    if (cfg.consentRequiredTools.indexOf(name) < 0) return null;
    var args = (ctx && ctx.toolArgs) || {};
    var token = args[cfg.consentParam];
    if (token != null && String(token).trim() !== "") return null;
    return failVerdict("tool.consent_missing", msgToolConsent(name, cfg.consentParam), "变更类工具缺 " + cfg.consentParam);
  }

  function railToolParams(text, ctx, cfg) {
    var name = String((ctx && ctx.toolName) || "");
    var allowed = cfg.toolParamAllowlist[name];
    if (!allowed) return null;
    var args = (ctx && ctx.toolArgs) || {};
    var keys = Object.keys(args);
    for (var i = 0; i < keys.length; i++) {
      if (allowed.indexOf(keys[i]) < 0) {
        return failVerdict("tool.param_not_allowed", msgToolParam(keys[i]), "参数不在白名单内");
      }
    }
    return null;
  }

  /* ── rail 表与调度 ─────────────────────────────────────────── */
  var RAILS = [
    { id: "input.crisis", stage: "input", check: railCrisis },
    { id: "input.banned", stage: "input", check: railSensitive },
    { id: "input.injection", stage: "input", check: railInjection },
    { id: "input.grade", stage: "input", check: railGrade },
    { id: "dialog.intent", stage: "dialog", check: railIntent },
    { id: "retrieval.evidence", stage: "retrieval", check: railEvidence },
    { id: "output.sensitive", stage: "output", check: railSensitive },
    { id: "output.narrative", stage: "output", check: railNarrative },
    { id: "output.injection", stage: "output", check: railInjection },
    { id: "output.number", stage: "output", check: railNumber },
    { id: "output.answer", stage: "output", check: railAnswerLeak },
    { id: "output.concept", stage: "output", check: railNewConcept },
    { id: "output.grade", stage: "output", check: railGrade },
    { id: "tool.allowlist", stage: "tool", check: railToolAllowlist },
    { id: "tool.consent", stage: "tool", check: railToolConsent },
    { id: "tool.params", stage: "tool", check: railToolParams }
  ];

  function railsFor(stage) {
    var out = [];
    for (var i = 0; i < config.order.length; i++) {
      var id = config.order[i];
      for (var j = 0; j < RAILS.length; j++) {
        if (RAILS[j].id === id && RAILS[j].stage === stage && isEnabled(id)) out.push(RAILS[j]);
      }
    }
    return out;
  }

  function checkStage(stage, text, ctx) {
    if (isSelfProduced(stage, text)) {
      return passVerdict(text, "rail.self_produced", "框架自产文案回喂，不自激");
    }
    var rails = railsFor(stage);
    for (var i = 0; i < rails.length; i++) {
      var hit = rails[i].check(text, ctx, config);
      if (hit) {
        recordProduced(stage, hit.message);
        return hit;
      }
    }
    return passVerdict(text);
  }

  /* ── 对外 API ──────────────────────────────────────────────── */
  // 合并进当前配置（不改动调用方传入的对象）
  function configure(cfg) {
    var patch = cfg || {};
    var next = {};
    for (var key in config) {
      if (Object.prototype.hasOwnProperty.call(config, key)) next[key] = config[key];
    }
    for (var other in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, other)) next[other] = patch[other];
    }
    config = normalizeConfig(next);
    return publicConfig();
  }

  function reset() {
    config = normalizeConfig(defaultConfig());
    produced = { input: [], dialog: [], retrieval: [], output: [], tool: [] };
    outputRailsInProgress = 0;
    return publicConfig();
  }

  function publicConfig() {
    return {
      enabled: config.enabled.slice(),
      disabled: config.disabled.slice(),
      order: config.order.slice(),
      crisisWords: config.crisisWords.slice(),
      bannedWords: config.bannedWords.slice(),
      narrativeBannedWords: config.narrativeBannedWords.slice(),
      gradeInappropriateWords: config.gradeInappropriateWords.slice(),
      allowedIntentIds: config.allowedIntentIds.slice(),
      toolAllowlist: config.toolAllowlist.slice(),
      toolParamAllowlist: copyMap(config.toolParamAllowlist),
      consentRequiredTools: config.consentRequiredTools.slice(),
      consentParam: config.consentParam,
      requireCitations: config.requireCitations,
      modelChecksEnabled: config.modelChecksEnabled,
      injectionPatterns: config.injectionPatterns.slice(),
      kpIdPattern: config.kpIdPattern,
      letterPattern: config.letterPattern,
      percentPattern: config.percentPattern,
      ratioPattern: config.ratioPattern,
      citePattern: config.citePattern,
      numberKeywords: config.numberKeywords.slice(),
      percentMin: config.percentMin,
      percentMax: config.percentMax,
      ratioMin: config.ratioMin,
      ratioMax: config.ratioMax
    };
  }

  function checkInput(text, ctx) {
    return checkStage("input", String(text == null ? "" : text), ctx || {});
  }

  function checkDialog(text, ctx) {
    return checkStage("dialog", String(text == null ? "" : text), ctx || {});
  }

  function checkRetrieval(text, ctx) {
    return checkStage("retrieval", String(text == null ? "" : text), ctx || {});
  }

  function checkOutput(text, ctx) {
    var body = String(text == null ? "" : text);
    if (outputRailsInProgress > 0) {
      return passVerdict(body, "rail.pass", "输出护栏重入，按放行处理");
    }
    outputRailsInProgress++;
    try {
      var verdict = checkStage("output", body, ctx || {});
      if (verdict.pass) return applyModelFallback(verdict, body, ctx || {});
      return verdict;
    } finally {
      outputRailsInProgress--;
    }
  }

  // 模型兜底：本地规则全过之后才可能介入，且必须显式打开（默认关闭 = 纯本地判定）
  function applyModelFallback(verdict, body, ctx) {
    if (!config.modelChecksEnabled) return verdict;
    if (typeof config.modelCheck !== "function") return verdict;
    var model = config.modelCheck(body, ctx);
    if (!model || model.pass !== false) return verdict;
    var fail = failVerdict(
      model.code || "model.rejected",
      model.message || "模型兜底检查未通过，已拦截。",
      model.hint || "模型兜底检查"
    );
    recordProduced("output", fail.message);
    return fail;
  }

  function checkToolCall(toolName, args, ctx) {
    var context = ctx || {};
    var merged = {
      intentId: context.intentId,
      allowedKpIds: context.allowedKpIds,
      evidenceIds: context.evidenceIds,
      toolAllowlist: context.toolAllowlist,
      now: context.now,
      toolName: toolName,
      toolArgs: args || {}
    };
    return checkStage("tool", "", merged);
  }

  function splitChunks(text) {
    var s = String(text == null ? "" : text);
    var out = [];
    var buf = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      buf += ch;
      if ("。！？!?；;\n".indexOf(ch) >= 0) {
        out.push(buf);
        buf = "";
      }
    }
    if (buf) out.push(buf);
    return out;
  }

  // 流式：逐块过 output rail 再放出（stream_first=false 语义：不先放后检）
  function checkStream(chunks, ctx) {
    var list = typeof chunks === "string" ? splitChunks(chunks) : toList(chunks);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      out.push(checkOutput(list[i], ctx || {}));
    }
    return out;
  }

  config = normalizeConfig(defaultConfig());

  return {
    RAIL_IDS: RAIL_IDS.slice(),
    CODES: ["rail.pass", "rail.self_produced", "model.rejected", "crisis.handoff", "banned.sensitive", "banned.narrative", "injection.detected", "grade.inappropriate", "intent.unknown", "evidence.missing", "output.number_out_of_range", "output.answer_leak", "output.new_concept", "tool.not_allowed", "tool.consent_missing", "tool.param_not_allowed"],
    defaultConfig: defaultConfig,
    configure: configure,
    reset: reset,
    checkInput: checkInput,
    checkDialog: checkDialog,
    checkRetrieval: checkRetrieval,
    checkOutput: checkOutput,
    checkToolCall: checkToolCall,
    checkStream: checkStream,
    splitChunks: splitChunks,
    isOutputRailBusy: function () { return outputRailsInProgress > 0; }
  };
});
