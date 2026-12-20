/**
 * scenarios.js —— 场景化适配（审计 §13）
 * ===========================================================
 * 五个场景只做「配置组合」，不改任何公式与销账口径：
 *   exam     考前冲刺：路径视图未完成（未销账）优先；挑战只抽未销账知识点
 *   class    课堂：教师分享题包文本（ACTION_SEND）→ 学生端预览后一键全收
 *   commute  通勤：星穹挑战 10 题离线题库，不调用 AI
 *   guardian 家长只读：月历 + 成就只读展示（画像页本身只读）
 *   lowend   长辈/低配：硬底边按钮放大、动效关闭、挑战 5 题
 * 标准配置 standard 保持原有行为（挑战 10 题、可调用 AI）。
 *
 * UMD：浏览器 window.APScenarios；Node require("./shared/scenarios.js")。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.APScenarios = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var PROFILES = [
    { id: "standard", name: "标准", desc: "默认：计划 + 星穹挑战 10 题", size: 10, unclearedOnly: false, ai: true, motionOff: false, pathPriority: false },
    { id: "exam", name: "考前冲刺", desc: "路径未完成优先；挑战只抽未销账知识点", size: 10, unclearedOnly: true, ai: true, motionOff: false, pathPriority: true },
    { id: "class", name: "课堂", desc: "教师分享题包文本，学生端预览后一键全收", size: 10, unclearedOnly: false, ai: true, motionOff: false, pathPriority: false },
    { id: "commute", name: "通勤", desc: "星穹挑战 10 题离线题库，不调用 AI", size: 10, unclearedOnly: false, ai: false, motionOff: false, pathPriority: false },
    { id: "guardian", name: "家长只读", desc: "月历与成就只读展示", size: 10, unclearedOnly: false, ai: true, motionOff: false, pathPriority: false },
    { id: "lowend", name: "长辈/低配", desc: "硬底边按钮放大、动效关闭、挑战 5 题", size: 5, unclearedOnly: false, ai: true, motionOff: true, pathPriority: false }
  ];

  function byId(id) {
    for (var i = 0; i < PROFILES.length; i++) if (PROFILES[i].id === id) return PROFILES[i];
    return PROFILES[0];
  }

  function current(state) { return byId(state && state.scenario); }

  function optionsHtml(cur) {
    var sel = byId(cur).id;
    return PROFILES.map(function (p) {
      return '<option value="' + p.id + '"' + (p.id === sel ? " selected" : "") + ">" + p.name + " · " + p.desc + "</option>";
    }).join("");
  }

  /** 挑战局内题数：低配/长辈模式 5 题，其余按场景（默认 10） */
  function challengeSize(state) {
    if (state && state.senior) return 5;
    return current(state).size;
  }

  /** 考前冲刺：挑战只抽未销账知识点的题 */
  function filterQuestions(qs, state) {
    var list = qs || [];
    if (!current(state).unclearedOnly) return list;
    var sale = (state && state.sale) || {};
    return list.filter(function (q) {
      var s = sale[q.kp || q.kp_id];
      return !s || s.status !== "cleared";
    });
  }

  /** 考前冲刺：路径节点把未完成（未销账）排在前面，其余保持原顺序 */
  function pathNodes(nodes, state) {
    var list = (nodes || []).slice();
    if (!current(state).pathPriority) return list;
    var open = list.filter(function (n) { return n && n.status !== "done"; });
    var done = list.filter(function (n) { return !n || n.status === "done"; });
    return open.concat(done);
  }

  function canUseAi(state) { return current(state).ai; }

  function motionOff(state) { return current(state).motionOff || !!(state && state.senior); }

  return { PROFILES: PROFILES, byId: byId, current: current, optionsHtml: optionsHtml, challengeSize: challengeSize, filterQuestions: filterQuestions, pathNodes: pathNodes, canUseAi: canUseAi, motionOff: motionOff };
});
